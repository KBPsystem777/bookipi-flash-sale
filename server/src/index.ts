import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { PgDatabase } from './services/db.client.js';
import { BullOrderQueue } from './services/order.queue.js';
import { RedisSaleClient } from './services/redis.client.js';

const config = loadConfig();
const redis = new RedisSaleClient(config.REDIS_URL, config.SALE_ID);
const queue = new BullOrderQueue(config.REDIS_URL);
const db = new PgDatabase(config.DATABASE_URL);

const now = Date.now();
await Promise.all([
  db.migrate(),
  redis.resetSale({
    stock: config.SALE_INITIAL_STOCK,
    startTime: now + config.SALE_START_OFFSET_SECONDS * 1000,
    endTime: now + (config.SALE_START_OFFSET_SECONDS + config.SALE_DURATION_SECONDS) * 1000
  })
]);

const app = await buildApp(config, { redis, queue });

const shutdown = async () => {
  await app.close();
  await Promise.all([redis.close(), queue.close(), db.close()]);
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port: config.PORT, host: config.HOST });
