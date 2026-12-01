import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { adminOnly } from '../auth/middleware';
import { withActor } from '../db/pool';
import { adjustProjectValue, PlanError } from '../finance/planAdjustments';

/** Ajustes no plano de pagamentos que preservam o que já foi pago ou emitido. */
export async function projectPlanAdjustmentRoutes(app: FastifyInstance): Promise<void> {
  app.post('/projects/:id/adjust-value', adminOnly, async (req, reply) => {
    const id = z.string().uuid().safeParse((req.params as { id: string }).id);
    const body = z.object({ valueCents: z.number().int().nonnegative() }).safeParse(req.body);
    if (!id.success || !body.success) return reply.code(400).send({ error: 'dados-invalidos' });
    try {
      return await withActor(req.userId!, (db) => adjustProjectValue(db, id.data, body.data.valueCents, req.userId ?? null));
    } catch (error) {
      if (error instanceof PlanError) return reply.code(409).send({ error: error.message });
      throw error;
    }
  });
}
