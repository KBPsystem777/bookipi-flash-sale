import type { FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';
import { purchaseBodySchema, userParamsSchema } from '../schemas/sale.schema.js';
import type { SaleService } from '../services/sale.service.js';

/**
 * HTTP surface for the sale.
 *
 * Routes are deliberately thin — they parse input with Zod, delegate to the
 * service, and translate domain errors into HTTP status codes. All concurrency,
 * persistence, and business rules live deeper down (service → redis → lua).
 *
 *   GET  /api/sale/status        Snapshot for the UI poller.
 *   POST /api/sale/purchase      Atomic reservation; 200 on success, 4xx/503 otherwise.
 *   GET  /api/sale/me/:userId    Has this user already purchased?
 */
export async function saleRoutes(app: FastifyInstance, service: SaleService): Promise<void> {
  app.get('/api/sale/status', async () => service.getStatus());

  app.post('/api/sale/purchase', async (request, reply) => {
    try {
      const body = purchaseBodySchema.parse(request.body);
      const response = await service.purchase(body.userId);
      return reply.code(200).send(response);
    } catch (error) {
      // Zod validation failure → 400 with the first issue message.
      if (error instanceof ZodError) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: error.issues[0]?.message ?? 'Invalid input' });
      }
      // Domain rejection (sold out, duplicate, sale closed, …) → status from lib/errors.ts.
      if (error instanceof AppError) {
        return reply.code(error.statusCode).send({ code: error.code, message: error.message });
      }
      // Anything else is an unexpected bug; let the global error handler log and 500.
      throw error;
    }
  });

  app.get('/api/sale/me/:userId', async (request, reply) => {
    try {
      const params = userParamsSchema.parse(request.params);
      return service.getUserStatus(params.userId);
    } catch (error) {
      if (error instanceof ZodError) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: error.issues[0]?.message ?? 'Invalid input' });
      }
      throw error;
    }
  });
}
