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

/** PDF de até 5 MB vira ~6,7 MB em base64. */
const INVOICE_MAX_BYTES = 5 * 1024 * 1024;
const INVOICE_BODY_LIMIT = 8 * 1024 * 1024;

const sentBody = z.object({
  clientId: z.string().uuid(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  stage: z.string().regex(/^(early|d7|d1|d0|late\d+)$/),
});

/** Atendimento → Cobranças: lista da régua, marcar enviado e gerar link. */
export async function collectionRoutes(app: FastifyInstance): Promise<void> {
  app.get('/admin/collections', adminOnly, async () => ({ items: await listCollections(getPool(), await today()) }));

  /**
   * Nota fiscal enviada junto da cobrança: só PDF, até 5 MB, em base64 no JSON
   * (mesmo padrão das miniaturas da loja). Fica no histórico do cliente.
   */
  app.post('/admin/collections/invoices', { ...adminOnly, bodyLimit: INVOICE_BODY_LIMIT }, async (req, reply) => {
    const body = sentBody.extend({
      number: z.string().trim().max(60).default(''),
      fileName: z.string().trim().min(1).max(200),
      contentBase64: z.string().min(1),
    }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'dados-invalidos' });
    const content = Buffer.from(body.data.contentBase64, 'base64');
    if (!content.length || content.length > INVOICE_MAX_BYTES) return reply.code(413).send({ error: 'arquivo-grande' });
    if (content.subarray(0, 5).toString('latin1') !== '%PDF-') return reply.code(400).send({ error: 'nao-e-pdf' });
    const { rows } = await getPool().query<{ id: string }>(
      `insert into public.billing_invoices (client_id, due_date, stage, number, file_name, size_bytes, content, created_by)
       select $1, $2, $3, $4, $5, $6, $7, $8 where exists (select 1 from public.clients where id = $1)
       returning id`,
      [body.data.clientId, body.data.dueDate, body.data.stage, body.data.number, body.data.fileName,
        content.length, content, req.userId ?? null]);
    if (!rows[0]) return reply.code(404).send({ error: 'cliente-inexistente' });
    return { id: rows[0].id };
  });

  app.get('/admin/collections/invoices/:id', adminOnly, async (req, reply) => {
    const id = z.string().uuid().safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(400).send({ error: 'dados-invalidos' });
    const { rows } = await getPool().query<{ file_name: string; content: Buffer }>(
      'select file_name, content from public.billing_invoices where id = $1', [id.data]);
    if (!rows[0]) return reply.code(404).send({ error: 'nota-inexistente' });
    return { fileName: rows[0].file_name, contentBase64: Buffer.from(rows[0].content).toString('base64') };
  });

  /** "Este cliente exige nota fiscal": destaca a nota nas cobranças dele. */
  app.put('/admin/collections/:clientId/requires-invoice', adminOnly, async (req, reply) => {
    const clientId = z.string().uuid().safeParse((req.params as { clientId: string }).clientId);
    const body = z.object({ requires: z.boolean() }).safeParse(req.body);
    if (!clientId.success || !body.success) return reply.code(400).send({ error: 'dados-invalidos' });
    await getPool().query('update public.clients set requires_invoice = $2 where id = $1', [clientId.data, body.data.requires]);
    return { requires: body.data.requires };
  });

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
    // `via: 'email'`: a equipe copiou assunto e corpo e mandou pelo próprio e-mail.
    const body = sentBody.extend({ via: z.enum(['manual', 'email']).default('manual') }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'dados-invalidos' });
    await getPool().query(
      `insert into public.collection_contacts (client_id, due_date, stage, sent_by, sent_at, sent_via)
       values ($1, $2, $3, $4, now(), $5)
       on conflict (client_id, due_date, stage) do update set sent_at = now(), sent_via = excluded.sent_via, sent_by = excluded.sent_by`,
      [body.data.clientId, body.data.dueDate, body.data.stage, req.userId ?? null, body.data.via]);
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
    // Mesma janela da lista: próximos 7 dias ou o mês corrente inteiro.
    const now = await today();
    const week = new Date(Date.parse(now) + 7 * 86_400_000).toISOString().slice(0, 10);
    const [year, month] = now.split('-').map(Number);
    const monthEnd = new Date(Date.UTC(year!, month!, 0)).toISOString().slice(0, 10);
    const limit = week > monthEnd ? week : monthEnd;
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
