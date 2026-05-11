import type { FastifyInstance } from 'fastify';

/** Liveness probe used by Docker / load balancers. Intentionally trivial. */
export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/health', async () => ({ ok: true }));
}
