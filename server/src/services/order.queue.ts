import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

export interface OrderJob {
  userId: string;
  saleId: string;
  reservedAt: number;
}

export interface OrderQueue {
  enqueueOrder(job: OrderJob): Promise<void>;
  close(): Promise<void>;
}

export class BullOrderQueue implements OrderQueue {
  private readonly queue: Queue<OrderJob>;
  private readonly connection: Redis;

  constructor(redisUrl: string) {
    this.connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    this.queue = new Queue<OrderJob>('orders', { connection: this.connection });
  }

  async enqueueOrder(job: OrderJob): Promise<void> {
    await this.queue.add('persist-order', job, {
      jobId: `${job.saleId}:${job.userId}`,
      attempts: 10,
      backoff: { type: 'exponential', delay: 250 },
      removeOnComplete: 10_000,
      removeOnFail: false
    });
  }

  async close(): Promise<void> {
    await this.queue.close();
    this.connection.disconnect();
  }
}
