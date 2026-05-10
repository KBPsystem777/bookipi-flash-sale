import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { AtomicSaleFake, MemoryOrderQueue } from './fakes.js';

describe('purchase flow', () => {
  const redis = new AtomicSaleFake();
  const queue = new MemoryOrderQueue();

  beforeEach(async () => {
    queue.orders.clear();
    await redis.resetSale({
      stock: 2,
      startTime: Date.now() - 1000,
      endTime: Date.now() + 60_000
    });
  });

  it('reserves stock, exposes user status, and rejects duplicate purchases', async () => {
    const app = await buildApp({ NODE_ENV: 'test', SALE_ID: 'flash1' }, { redis, queue });

    const purchase = await app.inject({
      method: 'POST',
      url: '/api/sale/purchase',
      payload: { userId: 'user_1' }
    });
    expect(purchase.statusCode).toBe(200);
    expect(purchase.json()).toMatchObject({ code: 'RESERVED', remaining: 1 });

    const userStatus = await app.inject('/api/sale/me/user_1');
    expect(userStatus.json()).toMatchObject({ purchased: true });

    const duplicate = await app.inject({
      method: 'POST',
      url: '/api/sale/purchase',
      payload: { userId: 'user_1' }
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toMatchObject({ code: 'ALREADY_PURCHASED' });

    await app.close();
  });
});
