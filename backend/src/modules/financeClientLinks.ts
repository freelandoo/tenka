import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { adminOnly } from '../auth/middleware';
import { getPool, withActor } from '../db/pool';
import { hasAsaas } from '../env';
import { contactInput } from '../finance/clientContact';
import {
  chooseClientLinkMethod, ClientLinkError, createClientLink, createClientLinkCheckout, createLinkBody,
  listCandidates, publicClientLink, refreshClientLink, revokeClientLink,
} from '../finance/clientLinks';
import { financeWorker } from '../finance/worker';
import { mpConfig } from '../payments/mercadopago';
import { SITE_URL } from '../store/checkout';

const uuid = z.string().uuid();
const token = z.string().regex(/^[0-9a-f]{48}$/);

/** Link de cobrança do cliente: rotas da equipe (montar e acompanhar) e do cliente (pagar). */
export async function financeClientLinkRoutes(app: FastifyInstance): Promise<void> {
  const fail = (reply: { code(n: number): { send(b: unknown): unknown } }, error: unknown) => {
    if (error instanceof ClientLinkError) return reply.code(409).send({ error: error.message });
    throw error;
  };

  app.get('/admin/finance/client-links/candidates', adminOnly, async (req, reply) => {
    const clientId = uuid.safeParse((req.query as { clientId?: string }).clientId);
    if (!clientId.success) return reply.code(400).send({ error: 'dados-invalidos' });
    return { items: await listCandidates(getPool(), clientId.data) };
  });

  app.post('/admin/finance/client-links', adminOnly, async (req, reply) => {
    const body = createLinkBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'dados-invalidos' });
    try {
      const link = await withActor(req.userId!, (db) => createClientLink(db, body.data.clientId, body.data.items, req.userId ?? null));
      return reply.code(201).send({ id: link.id, url: `${SITE_URL}/pagar/${link.token}` });
    } catch (error) { return fail(reply, error); }
  });

  app.get('/admin/finance/client-links', adminOnly, async () => {
    const open = await getPool().query<{ id: string }>(`select id from public.finance_client_links where status = 'open'`);
    for (const link of open.rows) await refreshClientLink(getPool(), link.id);
    const { rows } = await getPool().query(
      `select l.id, l.token, l.status, l.method, l.checkout_state, l.total_cents, l.created_at, l.chosen_at, l.paid_at,
              l.revoked_at, c.name as client_name,
              coalesce((select json_agg(json_build_object('description', i.description, 'amountCents', i.amount_cents)
                 order by i.description) from public.finance_client_link_items i where i.link_id = l.id), '[]') as items,
              coalesce((select json_agg(json_build_object('kind', e.kind, 'detail', e.detail, 'at', e.created_at)
                 order by e.created_at) from public.finance_client_link_events e where e.link_id = l.id), '[]') as events
         from public.finance_client_links l join public.clients c on c.id = l.client_id
        order by l.created_at desc limit 200`);
    return { links: rows.map((row) => ({ ...row, url: `${SITE_URL}/pagar/${row.token}` })) };
  });

  app.post('/admin/finance/client-links/:id/revoke', adminOnly, async (req, reply) => {
    const id = uuid.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(400).send({ error: 'dados-invalidos' });
    try {
      await withActor(req.userId!, (db) => revokeClientLink(db, id.data, req.userId ?? null));
      return { revoked: true };
    } catch (error) { return fail(reply, error); }
  });

  // --- Página do cliente (pública: o token é o acesso). ---
  app.get('/finance/client-links/:token', async (req, reply) => {
    const parsed = token.safeParse((req.params as { token: string }).token);
    if (!parsed.success) return reply.code(404).send({ error: 'link-invalido' });
    const link = await withActor(null, (db) => publicClientLink(db, parsed.data, true));
    if (!link) return reply.code(404).send({ error: 'link-invalido' });
    reply.header('Cache-Control', 'no-store');
    return link;
  });

  app.post('/finance/client-links/:token/choose', async (req, reply) => {
    const parsed = token.safeParse((req.params as { token: string }).token);
    const body = z.object({ method: z.enum(['pix', 'card']) }).merge(contactInput).safeParse(req.body);
    if (!parsed.success) return reply.code(404).send({ error: 'link-invalido' });
    if (!body.success) return reply.code(400).send({ error: 'metodo-invalido' });
    if (body.data.method === 'pix' && !hasAsaas) return reply.code(503).send({ error: 'pix-indisponivel' });
    if (body.data.method === 'card' && !mpConfig()) return reply.code(503).send({ error: 'cartao-indisponivel' });
    try {
      const { method, ...contact } = body.data;
      const chosen = await withActor(null, (db) => chooseClientLinkMethod(db, parsed.data, method, contact));
      if (method === 'pix') financeWorker.kick();
      if (chosen.createCheckout) await createClientLinkCheckout(chosen.linkId);
      return await withActor(null, (db) => publicClientLink(db, parsed.data, false));
    } catch (error) { return fail(reply, error); }
  });
}
