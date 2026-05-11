import type { OrderQueue } from '../../src/services/order.queue.js';
import type { ReserveFailure, ReserveResult, SaleRedis } from '../../src/services/redis.client.js';

/**
 * In-memory stand-in for the Redis sale client.
 *
 * The real implementation gets its atomicity from Redis's single command loop
 * and a Lua script. To keep tests hermetic (no Redis required) we recreate
 * that property here with a tiny promise-chain mutex around reserve() — every
 * reservation runs to completion before the next one starts.
 *
 * If this fake didn't serialize reservations, the concurrency tests would be
 * meaningless: they'd just measure JavaScript's single-threaded event loop
 * instead of proving that the *protocol* (gate → check → decrement → record)
 * is correct.
 */
export class AtomicSaleFake implements SaleRedis {
  private stock = 0;
  private users = new Set<string>();
  private startTime = 0;
  private endTime = 0;
  private mutex: Promise<void> = Promise.resolve();

  async reserve(userId: string): Promise<ReserveResult> {
    return this.lock(async () => {
      const now = Date.now();
      const failure = this.validate(userId, now);
      if (failure) {
        return failure;
      }
      this.stock -= 1;
      this.users.add(userId);
      return { ok: true, code: 'RESERVED', remaining: this.stock, reservedAt: now };
    });
  }

  async getStatus() {
    const now = Date.now();
    return {
      saleId: 'flash1',
      stock: this.stock,
      purchasedCount: this.users.size,
      startTime: this.startTime,
      endTime: this.endTime,
      now,
      active: now >= this.startTime && now <= this.endTime
    };
  }

  async hasPurchased(userId: string): Promise<boolean> {
    return this.users.has(userId);
  }

  async resetSale(input: { stock: number; startTime: number; endTime: number }): Promise<void> {
    this.stock = input.stock;
    this.users.clear();
    this.startTime = input.startTime;
    this.endTime = input.endTime;
  }

  async close(): Promise<void> {}

  /** Mirrors the reject-order of the real Lua script. Keep in sync with reserve.lua. */
  private validate(userId: string, now: number): ReserveFailure | null {
    if (!this.startTime || !this.endTime) return { ok: false, code: 'NOT_CONFIGURED' };
    if (now < this.startTime) return { ok: false, code: 'NOT_STARTED' };
    if (now > this.endTime) return { ok: false, code: 'ENDED' };
    if (this.users.has(userId)) return { ok: false, code: 'ALREADY_PURCHASED' };
    if (this.stock <= 0) return { ok: false, code: 'SOLD_OUT' };
    return null;
  }

  /** Promise-chain mutex: each call awaits the previous one before running. */
  private async lock<T>(fn: () => T): Promise<T> {
    const previous = this.mutex;
    let release: () => void = () => {};
    this.mutex = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return fn();
    } finally {
      release();
    }
  }
}

/**
 * In-memory stand-in for the BullMQ order queue. Records every enqueued job so
 * tests can assert that exactly one job was created per successful reservation.
 */
export class MemoryOrderQueue implements OrderQueue {
  public orders = new Map<string, unknown>();

  async enqueueOrder(job: { userId: string; saleId: string }): Promise<void> {
    this.orders.set(`${job.saleId}:${job.userId}`, job);
  }

  async close(): Promise<void> {}
}
