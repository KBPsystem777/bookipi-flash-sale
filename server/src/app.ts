import cors from '@fastify/cors';
import Fastify from 'fastify';
import type { AppConfig } from './config.js';
import { healthRoutes } from './routes/health.routes.js';
import { saleRoutes } from './routes/sale.routes.js';
import type { OrderQueue } from './services/order.queue.js';
import type { SaleRedis } from './services/redis.client.js';
import { SaleService } from './services/sale.service.js';

/**
 * Composition root for the Fastify app.
 *
 * Keeping wiring in a separate function (not in index.ts) is what makes the
 * integration tests possible — they call buildApp() with in-memory fakes
 * for Redis and the queue, then drive it via Fastify's `inject()` instead of
 * a real network socket.
 */
export interface AppDependencies {
  redis: SaleRedis;
  queue: OrderQueue;
}

export async function buildApp(config: Pick<AppConfig, 'NODE_ENV' | 'SALE_ID'>, deps: AppDependencies) {
  const app = Fastify({
    // Pino-based structured logging in dev/prod; silent in tests to keep
    // vitest output readable.
    logger: config.NODE_ENV !== 'test'
  });

  await app.register(cors, { origin: true });
  const saleService = new SaleService(config.SALE_ID, deps.redis, deps.queue);
  await healthRoutes(app);
  await saleRoutes(app, saleService);

  // Last-resort handler — anything that escapes the route try/catch lands here
  // as a 500 so we never leak internals (stack traces, DB errors) to clients.
  app.setErrorHandler((error, _request, reply) => {
    app.log.error(error);
    reply.code(500).send({ code: 'INTERNAL_ERROR', message: 'Internal server error' });
  });

  return app;
}
