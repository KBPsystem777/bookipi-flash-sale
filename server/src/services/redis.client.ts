import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Redis } from 'ioredis';
import type { ReserveCode } from '../lib/errors.js';

/**
 * Redis-backed sale state.
 *
 * This module owns three keys per sale:
 *   sale:{saleId}:stock   — INTEGER counter, decremented on each successful reserve
 *   sale:{saleId}:users   — SET of userIds that have already purchased
 *   sale:{saleId}:config  — HASH with startTime / endTime (ms epoch)
 *
 * All reservation logic lives in a Lua script (see ../lua/reserve.lua). Redis
 * runs scripts atomically on its single command loop, which is what gives us
 * the no-oversell and one-per-user guarantees without any application-level
 * locking. The SaleRedis interface is the seam tests use to swap in an
 * in-memory fake (see tests/integration/fakes.ts).
 */

export interface ReserveSuccess {
  ok: true;
  code: 'RESERVED';
  remaining: number;
  reservedAt: number;
}

export interface ReserveFailure {
  ok: false;
  code: Exclude<ReserveCode, 'RESERVED'>;
}

export type ReserveResult = ReserveSuccess | ReserveFailure;

export interface SaleRedis {
  reserve(userId: string): Promise<ReserveResult>;
  getStatus(): Promise<{
    saleId: string;
    stock: number;
    purchasedCount: number;
    startTime: number | null;
    endTime: number | null;
    now: number;
    active: boolean;
  }>;
  hasPurchased(userId: string): Promise<boolean>;
  resetSale(input: { stock: number; startTime: number; endTime: number }): Promise<void>;
  close(): Promise<void>;
}

export class RedisSaleClient implements SaleRedis {
  private readonly redis: Redis;
  private readonly stockKey: string;
  private readonly usersKey: string;
  private readonly configKey: string;
  /** SHA returned by SCRIPT LOAD, cached so reserve() can use the cheaper EVALSHA. */
  private scriptSha: string | null = null;

  constructor(
    redisUrl: string,
    private readonly saleId: string
  ) {
    this.redis = new Redis(redisUrl, {
      // BullMQ-style connection: disable per-request retry caps so long-lived
      // blocking commands and scripts behave predictably under load.
      maxRetriesPerRequest: null,
      enableReadyCheck: true
    });
    this.stockKey = `sale:${saleId}:stock`;
    this.usersKey = `sale:${saleId}:users`;
    this.configKey = `sale:${saleId}:config`;
  }

  /**
   * Uploads reserve.lua to Redis and caches its SHA. We load the script once
   * per process so each subsequent reservation is a single EVALSHA round trip
   * instead of shipping the whole script body every time.
   */
  async loadScript(): Promise<void> {
    const currentDir = dirname(fileURLToPath(import.meta.url));
    // Try both the compiled (dist/) and source (src/) locations so the same
    // code path works under `tsx` dev runs and `node dist/` production runs.
    const script = await readLuaScript([
      join(currentDir, '..', 'lua', 'reserve.lua'),
      join(process.cwd(), 'src', 'lua', 'reserve.lua')
    ]);
    this.scriptSha = String(await this.redis.script('LOAD', script));
  }

  /**
   * Hot path. Calls the atomic Lua script; one network round trip per attempt.
   * The script either reserves and decrements stock, or returns a typed
   * failure code that the service layer maps to an HTTP status.
   */
  async reserve(userId: string): Promise<ReserveResult> {
    if (!this.scriptSha) {
      await this.loadScript();
    }

    const raw = (await this.redis.evalsha(
      this.scriptSha as string,
      3,
      this.stockKey,
      this.usersKey,
      this.configKey,
      userId
    )) as [number, ReserveCode, number | undefined, number | undefined];

    const [, code, remaining, reservedAt] = raw;
    if (code === 'RESERVED') {
      return {
        ok: true,
        code,
        remaining: Number(remaining),
        reservedAt: Number(reservedAt)
      };
    }
    return { ok: false, code };
  }

  /** Snapshot of the sale for the status endpoint / dashboard polling. */
  async getStatus() {
    const [stock, purchasedCount, config, time] = await Promise.all([
      this.redis.get(this.stockKey),
      this.redis.scard(this.usersKey),
      this.redis.hmget(this.configKey, 'startTime', 'endTime'),
      this.redis.time()
    ]);
    // Use Redis's own clock so the UI agrees with the reservation script on
    // whether the sale is open right now.
    const now = Number(time[0]) * 1000 + Math.floor(Number(time[1]) / 1000);
    const startTime = config[0] ? Number(config[0]) : null;
    const endTime = config[1] ? Number(config[1]) : null;

    return {
      saleId: this.saleId,
      stock: stock ? Number(stock) : 0,
      purchasedCount,
      startTime,
      endTime,
      now,
      active: startTime !== null && endTime !== null && now >= startTime && now <= endTime
    };
  }

  async hasPurchased(userId: string): Promise<boolean> {
    return (await this.redis.sismember(this.usersKey, userId)) === 1;
  }

  /**
   * Rewrites the sale to a known starting state. Called once at server boot
   * (see index.ts). In production this would only run from an admin tool;
   * here it keeps the demo trivially restartable.
   */
  async resetSale(input: { stock: number; startTime: number; endTime: number }): Promise<void> {
    await this.redis
      .multi()
      .set(this.stockKey, input.stock)
      .del(this.usersKey)
      .hset(this.configKey, {
        startTime: input.startTime,
        endTime: input.endTime
      })
      .exec();
  }

  async close(): Promise<void> {
    this.redis.disconnect();
  }
}

/** Returns the first existing reserve.lua from a list of candidate paths. */
async function readLuaScript(paths: string[]): Promise<string> {
  for (const path of paths) {
    try {
      return await readFile(path, 'utf8');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') throw error;
    }
  }
  throw new Error(`reserve.lua not found in: ${paths.join(', ')}`);
}
