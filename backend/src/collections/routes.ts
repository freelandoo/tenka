import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { adminOnly } from '../auth/middleware';
import { getPool, withActor } from '../db/pool';
import { createClientLink, listCandidates } from '../finance/clientLinks';
import { SITE_URL } from '../store/checkout';
import { listCollections } from './list';
import { collectionHistory } from './history';

const today = async () =>
  (await getPool().query<{ today: string }>("select timezone('America/Sao_Paulo', now())::date::text as today")).rows[0]!.today;

const sentBody = z.object({
  clientId: z.string().uuid(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  stage: z.string().regex(/^(d7|d1|d0|late\d+)$/),
});

/** Atendimento → Cobranças: lista da régua, marcar enviado e gerar link. */
export async function collectionRoutes(app: FastifyInstance): Promise<void> {
  app.get('/admin/collections', adminOnly, async () => ({ items: await listCollections(getPool(), await today()) }));

  /** Histórico de cobranças do cliente (clique no nome). */
  app.get('/admin/collections/:clientId/history', adminOnly, async (req, reply) => {
    const clientId = z.string().uuid().safeParse((req.params as { clientId: string }).clientId);
    if (!clientId.success) return reply.code(400).send({ error: 'dados-invalidos' });
    const history = await collectionHistory(getPool(), clientId.data);
    if (!history) return reply.code(404).send({ error: 'cliente-inexistente' });
    return history;
  });

  /** Confirmação da equipe: enviou (sem confirmação do Evolution). */
  app.post('/admin/collections/sent', adminOnly, async (req, reply) => {
    const body = sentBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'dados-invalidos' });
    await getPool().query(
      `insert into public.collection_contacts (client_id, due_date, stage, sent_by, sent_at, sent_via)
       values ($1, $2, $3, $4, now(), 'manual')
       on conflict (client_id, due_date, stage) do update set sent_at = now(), sent_via = 'manual', sent_by = excluded.sent_by`,
      [body.data.clientId, body.data.dueDate, body.data.stage, req.userId ?? null]);
    return { sent: true };
  });

  /**
   * "Abrir no WhatsApp": guarda o clique para confirmar o envio pelo Evolution.
   * `open: false` ("Não enviei") desfaz e a linha volta ao normal.
   */
  app.post('/admin/collections/opened', adminOnly, async (req, reply) => {
    const body = sentBody.extend({ open: z.boolean().default(true) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'dados-invalidos' });
    await getPool().query(
      `insert into public.collection_contacts (client_id, due_date, stage, sent_by, opened_at)
       values ($1, $2, $3, $4, case when $5::boolean then now() end)
       on conflict (client_id, due_date, stage) do update set opened_at = excluded.opened_at
       where collection_contacts.sent_at is null`,
      [body.data.clientId, body.data.dueDate, body.data.stage, req.userId ?? null, body.data.open]);
    return { opened: body.data.open };
  });

  /** Itens sem link de pagamento: gera um link do cliente com eles. */
  app.post('/admin/collections/:clientId/link', adminOnly, async (req, reply) => {
    const clientId = z.string().uuid().safeParse((req.params as { clientId: string }).clientId);
    if (!clientId.success) return reply.code(400).send({ error: 'dados-invalidos' });
    const limit = new Date(Date.parse(await today()) + 7 * 86_400_000).toISOString().slice(0, 10);
    const link = await withActor(req.userId!, async (db) => {
      const due = (await listCandidates(db, clientId.data)).filter((c) => c.dueDate && c.dueDate <= limit);
      if (!due.length) return null;
      return createClientLink(db, clientId.data, due.map((c) => c.key), req.userId ?? null,
        due.some((c) => c.kind === 'stage') ? 6 : 1);
    });
    if (!link) return reply.code(409).send({ error: 'nada-sem-link' });
    return { url: `${SITE_URL}/pagar/${link.token}` };
  });
}
