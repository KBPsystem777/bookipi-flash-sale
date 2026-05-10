import { AppError, statusForReserveCode } from '../lib/errors.js';
import type { OrderQueue } from './order.queue.js';
import type { SaleRedis } from './redis.client.js';

export class SaleService {
  constructor(
    private readonly saleId: string,
    private readonly redis: SaleRedis,
    private readonly queue: OrderQueue
  ) {}

  async getStatus() {
    return this.redis.getStatus();
  }

  async purchase(userId: string) {
    const result = await this.redis.reserve(userId);
    if (!result.ok) {
      throw new AppError(result.code, this.messageForCode(result.code), statusForReserveCode(result.code));
    }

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
