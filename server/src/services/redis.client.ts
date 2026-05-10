import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Redis } from 'ioredis';
import type { ReserveCode } from '../lib/errors.js';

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
  private scriptSha: string | null = null;

  constructor(redisUrl: string, private readonly saleId: string) {
    this.redis = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true
    });
    this.stockKey = `sale:${saleId}:stock`;
    this.usersKey = `sale:${saleId}:users`;
    this.configKey = `sale:${saleId}:config`;
  }

  async loadScript(): Promise<void> {
    const currentDir = dirname(fileURLToPath(import.meta.url));
    const script = await readLuaScript([
      join(currentDir, '..', 'lua', 'reserve.lua'),
      join(process.cwd(), 'src', 'lua', 'reserve.lua')
    ]);
    this.scriptSha = String(await this.redis.script('LOAD', script));
  }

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
      return { ok: true, code, remaining: Number(remaining), reservedAt: Number(reservedAt) };
    }
    return { ok: false, code };
  }

  async getStatus() {
    const [stock, purchasedCount, config, time] = await Promise.all([
      this.redis.get(this.stockKey),
      this.redis.scard(this.usersKey),
      this.redis.hmget(this.configKey, 'startTime', 'endTime'),
      this.redis.time()
    ]);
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
