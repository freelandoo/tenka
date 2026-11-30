import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { adminOnly } from '../auth/middleware';
import { getPool } from '../db/pool';
import { reminderSections } from './contracts';
import { collectReminderSnapshot, localDate, renderReminderPreview } from './preview';

const previewSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  timeZone: z.string().max(100).refine((value) => {
    try { new Intl.DateTimeFormat('pt-BR', { timeZone: value }); return true; }
    catch { return false; }
  }).default('America/Sao_Paulo'),
  sectionKeys: z.array(z.enum(reminderSections)).min(1)
    .refine((keys) => new Set(keys).size === keys.length),
});

export async function reminderRoutes(app: FastifyInstance): Promise<void> {
  app.post('/internal-reminders/preview', adminOnly, async (req, reply) => {
    const parsed = previewSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const { timeZone, sectionKeys } = parsed.data;
    const date = parsed.data.date ?? localDate(new Date(), timeZone);
    const parsedDate = new Date(`${date}T00:00:00Z`);
    if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
      return reply.code(400).send({ error: 'invalid-date' });
    }
    try {
      const snapshot = await collectReminderSnapshot(getPool(), date, timeZone, sectionKeys);
      return reply.send({ snapshot, text: renderReminderPreview(snapshot) });
    } catch (err) {
      req.log.error({ err }, 'lembretes.preview.falha');
      return reply.code(503).send({ error: 'preview-unavailable' });
    }
  });
}
