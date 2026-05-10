import { describe, expect, it } from 'vitest';
import type { OrderQueue } from '../../src/services/order.queue.js';
import type { ReserveResult, SaleRedis } from '../../src/services/redis.client.js';
import { SaleService } from '../../src/services/sale.service.js';

class StubRedis implements SaleRedis {
  public purchased = false;

  constructor(private readonly result: ReserveResult) {}

  async reserve(): Promise<ReserveResult> {
    return this.result;
  }

  async getStatus() {
    return {
      saleId: 'flash1',
      stock: 10,
      purchasedCount: 0,
      startTime: Date.now() - 1000,
      endTime: Date.now() + 1000,
      now: Date.now(),
      active: true
    };
  }

  async hasPurchased(): Promise<boolean> {
    return this.purchased;
  }

  async resetSale(): Promise<void> {}

  async close(): Promise<void> {}
}

class StubQueue implements OrderQueue {
  public jobs: unknown[] = [];

  async enqueueOrder(job: unknown): Promise<void> {
    this.jobs.push(job);
  }

  async close(): Promise<void> {}
}

describe('SaleService', () => {
  it('enqueues a durable order after a successful reservation', async () => {
    const queue = new StubQueue();
    const service = new SaleService(
      'flash1',
      new StubRedis({ ok: true, code: 'RESERVED', remaining: 9, reservedAt: 1_700_000_000_000 }),
      queue
    );

    const result = await service.purchase('user_1');

    expect(result).toMatchObject({ code: 'RESERVED', userId: 'user_1', remaining: 9 });
    expect(queue.jobs).toEqual([{ userId: 'user_1', saleId: 'flash1', reservedAt: 1_700_000_000_000 }]);
  });

  it.each([
    ['NOT_CONFIGURED', 503],
    ['NOT_STARTED', 409],
    ['ENDED', 409],
    ['ALREADY_PURCHASED', 409],
    ['SOLD_OUT', 409]
  ] as const)('throws %s without enqueueing an order', async (code, statusCode) => {
    const queue = new StubQueue();
    const service = new SaleService('flash1', new StubRedis({ ok: false, code }), queue);

    await expect(service.purchase('user_1')).rejects.toMatchObject({ code, statusCode });
    expect(queue.jobs).toHaveLength(0);
  });
});
