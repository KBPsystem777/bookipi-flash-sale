import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { PgDatabase } from './services/db.client.js';
import { BullOrderQueue } from './services/order.queue.js';
import { RedisSaleClient } from './services/redis.client.js';

/**
 * Process entrypoint for the API server.
 *
 * Responsibilities:
 *   1. Load and validate environment config.
 *   2. Construct the real Redis / queue / DB clients.
 *   3. Run migrations and reset the sale into a known starting state in Redis.
 *      (The reset is convenient for the demo; in production it would only run
 *      from an admin tool, not on every boot.)
 *   4. Build the Fastify app, register signal handlers, and start listening.
 */

const config = loadConfig();
const redis = new RedisSaleClient(config.REDIS_URL, config.SALE_ID);
const queue = new BullOrderQueue(config.REDIS_URL);
const db = new PgDatabase(config.DATABASE_URL);

// Migrations and the sale reset don't depend on each other, so run them in
// parallel to shave a round trip off boot.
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

// Graceful shutdown: drain in-flight requests, then close every external
// connection so the process exits cleanly under `docker stop` / Ctrl+C.
const shutdown = async () => {
  await app.close();
  await Promise.all([redis.close(), queue.close(), db.close()]);
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port: config.PORT, host: config.HOST });
