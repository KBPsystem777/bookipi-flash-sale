import cors from '@fastify/cors';
import Fastify from 'fastify';
import type { AppConfig } from './config.js';
import { healthRoutes } from './routes/health.routes.js';
import { saleRoutes } from './routes/sale.routes.js';
import type { OrderQueue } from './services/order.queue.js';
import type { SaleRedis } from './services/redis.client.js';
import { SaleService } from './services/sale.service.js';

export interface AppDependencies {
  redis: SaleRedis;
  queue: OrderQueue;
}

export async function buildApp(config: Pick<AppConfig, 'NODE_ENV' | 'SALE_ID'>, deps: AppDependencies) {
  const app = Fastify({
    logger: config.NODE_ENV !== 'test'
  });

  await app.register(cors, { origin: true });
  const saleService = new SaleService(config.SALE_ID, deps.redis, deps.queue);
  await healthRoutes(app);
  await saleRoutes(app, saleService);

  app.setErrorHandler((error, _request, reply) => {
    app.log.error(error);
    reply.code(500).send({ code: 'INTERNAL_ERROR', message: 'Internal server error' });
  });

  return app;
}
