import { AppError, statusForReserveCode } from '../lib/errors.js';
import type { OrderQueue } from './order.queue.js';
import type { SaleRedis } from './redis.client.js';

/**
 * Orchestrates a purchase across the hot path (Redis) and the cold path (queue → DB).
 *
 * Flow:
 *   1. Ask Redis to atomically reserve a unit for the user.
 *      → If Redis rejects (sold out, duplicate, sale closed, …) we throw an
 *        AppError carrying the typed code; routes turn it into a 4xx/503.
 *   2. On success, enqueue an idempotent order job. The worker handles the
 *      PostgreSQL write asynchronously so the user-facing response never
 *      waits on the database.
 *   3. Return a serializable response with the remaining stock and an ISO
 *      reservedAt timestamp.
 *
 * The service is intentionally thin: all the concurrency-critical logic
 * lives inside the Redis Lua script, and the persistence retry/backoff lives
 * inside BullMQ. This file is just glue, which makes it easy to unit-test
 * with stub Redis / queue implementations.
 */
export class SaleService {
  constructor(
    private readonly saleId: string,
    private readonly redis: SaleRedis,
    private readonly queue: OrderQueue
  ) {}

  /** Read-only sale snapshot for the status endpoint and the UI poller. */
  async getStatus() {
    return this.redis.getStatus();
  }

  /**
   * Attempt to reserve one unit for `userId`.
   * Throws AppError on any rejection; routes catch it and convert to an HTTP error.
   */
  async purchase(userId: string) {
    const result = await this.redis.reserve(userId);
    if (!result.ok) {
      throw new AppError(result.code, this.messageForCode(result.code), statusForReserveCode(result.code));
    }

    // Stock is already decremented atomically in Redis. We enqueue the order
    // AFTER that succeeds so the DB never sees writes for failed reservations.
    // The job id is deterministic (saleId:userId), so a queue redelivery cannot
    // create duplicate orders — combined with `on conflict do nothing` in the
    // insert, persistence is idempotent end-to-end.
    await this.queue.enqueueOrder({
      userId,
      saleId: this.saleId,
      reservedAt: result.reservedAt
    });

    return {
      code: result.code,
      saleId: this.saleId,
      userId,
      remaining: result.remaining,
      reservedAt: new Date(result.reservedAt).toISOString()
    };
  }

  /** Lets the UI tell the user whether they've already won an item. */
  async getUserStatus(userId: string) {
    return {
      saleId: this.saleId,
      userId,
      purchased: await this.redis.hasPurchased(userId)
    };
  }

  private messageForCode(code: string): string {
    switch (code) {
      case 'NOT_CONFIGURED':
        return 'Sale is not configured.';
      case 'NOT_STARTED':
        return 'Sale has not started.';
      case 'ENDED':
        return 'Sale has ended.';
      case 'ALREADY_PURCHASED':
        return 'User already purchased this item.';
      case 'SOLD_OUT':
        return 'Sale is sold out.';
      default:
        return 'Purchase failed.';
    }
  }
}
