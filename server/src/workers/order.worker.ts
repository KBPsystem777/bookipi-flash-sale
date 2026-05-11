import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { loadConfig } from '../config.js';
import { PgDatabase } from '../services/db.client.js';
import type { OrderJob } from '../services/order.queue.js';

/**
 * Order worker — the cold path consumer.
 *
 * Run as a separate process (`pnpm --filter server worker`). Drains the
 * BullMQ "orders" queue and persists each reservation to PostgreSQL.
 *
 * Why a dedicated worker process:
 *   - Crashing the worker does not affect the user-facing API.
 *   - Persistence can scale independently — run more workers if the queue
 *     backs up, leave the API count alone.
 *   - The insert is idempotent (see PgDatabase.insertOrder), so BullMQ's
 *     at-least-once delivery is safe.
 *
 * Concurrency 50 is a reasonable default for a small Postgres instance; tune
 * based on connection pool size and DB CPU under load.
 */

const config = loadConfig();
const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
const db = new PgDatabase(config.DATABASE_URL);
await db.migrate();

const worker = new Worker<OrderJob>(
  'orders',
  async (job) => {
    await db.insertOrder({
      userId: job.data.userId,
      saleId: job.data.saleId,
      reservedAt: new Date(job.data.reservedAt),
      status: 'reserved'
    });
  },
  { connection, concurrency: 50 }
);

// Failures are kept on the queue (removeOnFail: false in the producer) so an
// operator can inspect and replay them after fixing the underlying problem.
worker.on('failed', (job, error) => {
  console.error({ jobId: job?.id, error }, 'order persistence failed');
});

const shutdown = async () => {
  await worker.close();
  await db.close();
  connection.disconnect();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
