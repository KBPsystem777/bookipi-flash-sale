import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { AtomicSaleFake, MemoryOrderQueue } from './fakes.js';

describe('concurrency: oversell prevention', () => {
  const redis = new AtomicSaleFake();
  const queue = new MemoryOrderQueue();

  beforeEach(async () => {
    queue.orders.clear();
    await redis.resetSale({
      stock: 100,
      startTime: Date.now() - 1000,
      endTime: Date.now() + 60_000
    });
  });

  it('processes 1000 concurrent purchases and never oversells', async () => {
    const app = await buildApp({ NODE_ENV: 'test', SALE_ID: 'flash1' }, { redis, queue });
    const requests = Array.from({ length: 1000 }, (_, i) =>
      app.inject({
        method: 'POST',
        url: '/api/sale/purchase',
        payload: { userId: `user_${i}` }
      })
    );

    const responses = await Promise.all(requests);
    const successes = responses.filter((response) => response.statusCode === 200);
    const soldOut = responses.filter((response) => response.json().code === 'SOLD_OUT');

    expect(successes).toHaveLength(100);
    expect(soldOut).toHaveLength(900);
    expect(queue.orders.size).toBe(100);

    await app.close();
  });

  it('enforces one item per user across 1000 concurrent attempts by the same user', async () => {
    const app = await buildApp({ NODE_ENV: 'test', SALE_ID: 'flash1' }, { redis, queue });
    const requests = Array.from({ length: 1000 }, () =>
      app.inject({
        method: 'POST',
        url: '/api/sale/purchase',
        payload: { userId: 'same_user' }
      })
    );

    const responses = await Promise.all(requests);
    const successes = responses.filter((response) => response.statusCode === 200);
    const duplicates = responses.filter((response) => response.json().code === 'ALREADY_PURCHASED');

    expect(successes).toHaveLength(1);
    expect(duplicates).toHaveLength(999);

    await app.close();
  });
});
