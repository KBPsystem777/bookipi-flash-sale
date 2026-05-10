import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { loadConfig } from '../config.js';
import { PgDatabase } from '../services/db.client.js';
import type { OrderJob } from '../services/order.queue.js';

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
