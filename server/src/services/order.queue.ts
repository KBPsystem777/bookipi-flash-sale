import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

/**
 * Order queue — decouples persistence from the request hot path.
 *
 * After the Redis Lua script commits a reservation, the API enqueues a job
 * here and returns to the client immediately. A separate worker process
 * (see ../workers/order.worker.ts) drains the queue and writes to PostgreSQL.
 *
 * Why a queue instead of a synchronous insert:
 *   - The user-facing latency stops depending on PostgreSQL throughput.
 *   - If PostgreSQL is slow or briefly unavailable, the spike does not surface
 *     to users — the queue absorbs the backlog and BullMQ retries.
 *   - Horizontal scaling: more API pods don't need more DB connections, and
 *     more workers can drain faster without touching the hot path.
 */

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
    // BullMQ requires `maxRetriesPerRequest: null` on its ioredis connection so
    // its blocking BRPOPLPUSH-style commands don't get aborted mid-poll.
    this.connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    this.queue = new Queue<OrderJob>('orders', { connection: this.connection });
  }

  async enqueueOrder(job: OrderJob): Promise<void> {
    await this.queue.add('persist-order', job, {
      // Deterministic job id ⇒ BullMQ deduplicates redelivery and a crash
      // between enqueue and ack cannot produce two orders for the same user.
      jobId: `${job.saleId}:${job.userId}`,
      // Retry generously: transient DB hiccups should not lose orders.
      attempts: 10,
      backoff: { type: 'exponential', delay: 250 },
      // Trim completed jobs aggressively (only keep a small recent buffer);
      // keep failures forever so an operator can replay them after a fix.
      removeOnComplete: 10_000,
      removeOnFail: false
    });
  }

  async close(): Promise<void> {
    await this.queue.close();
    this.connection.disconnect();
  }
}
