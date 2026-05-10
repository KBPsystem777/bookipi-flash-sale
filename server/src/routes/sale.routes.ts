import type { FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';
import { purchaseBodySchema, userParamsSchema } from '../schemas/sale.schema.js';
import type { SaleService } from '../services/sale.service.js';

export async function saleRoutes(app: FastifyInstance, service: SaleService): Promise<void> {
  app.get('/api/sale/status', async () => service.getStatus());

  app.post('/api/sale/purchase', async (request, reply) => {
    try {
      const body = purchaseBodySchema.parse(request.body);
      const response = await service.purchase(body.userId);
      return reply.code(200).send(response);
    } catch (error) {
      if (error instanceof ZodError) {
        return reply.code(400).send({ code: 'VALIDATION_ERROR', message: error.issues[0]?.message ?? 'Invalid input' });
      }
      if (error instanceof AppError) {
        return reply.code(error.statusCode).send({ code: error.code, message: error.message });
      }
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
