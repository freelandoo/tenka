import { applyExternalCredit, listExternalCredits } from '../finance/externalPayments/credit';
import { undoCreditApplication } from '../finance/externalPayments/undo';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { adminOnly } from '../auth/middleware';
import { getPool, withActor } from '../db/pool';
import { asaas } from '../finance/asaas';
import { hasAsaas } from '../env';
import { PlanError } from '../finance/planAdjustments';
import { ReconcileError, reconcileBody, reconcileContext, reconcileExternalPayment,
  startProjectFromExternalPayment, undoReconciliation } from '../finance/externalPayments';

const idParam = z.object({ id: z.string().min(1).max(100) });
const linkBody = z.object({ clientId: z.string().uuid(), projectId: z.string().uuid().nullable().optional() });
const noteBody = z.object({ note: z.string().trim().min(3).max(500) });

/** Uma assinatura externa é decidida por inteiro; o resto, cobrança a cobrança. */
const GROUP = `select asaas_payment_id from public.asaas_external_payments g
  where g.asaas_payment_id = $1
     or (g.asaas_subscription_id is not null and g.asaas_subscription_id =
         (select asaas_subscription_id from public.asaas_external_payments where asaas_payment_id = $1))`;

interface External {
  asaas_payment_id: string; kind: string; asaas_subscription_id: string | null;
  payer_name: string; payer_document: string; payer_email: string;
  provider_status: string; resolution: string;
}

async function load(id: string) {
  const { rows } = await getPool().query<External>(
    'select * from public.asaas_external_payments where asaas_payment_id = $1', [id]);
  return rows[0] ?? null;
}

/** Define o cliente (e o projeto) sem encerrar a pendência. */
async function assign(userId: string, id: string, clientId: string, projectId?: string | null) {
  await withActor(userId, (db) => db.query(
    `update public.asaas_external_payments
        set client_id = $2, project_id = coalesce($3, project_id), client_match = null, updated_at = now()
      where asaas_payment_id in (${GROUP})`, [id, clientId, projectId ?? null]));
}

async function resolve(userId: string, id: string, resolution: string, note: string | null,
  clientId?: string | null, projectId?: string | null) {
  await withActor(userId, (db) => db.query(
    `update public.asaas_external_payments
        set resolution = $2, resolution_note = $3, resolved_by = $4, resolved_at = now(),
            client_id = coalesce($5, client_id), project_id = coalesce($6, project_id), updated_at = now()
      where asaas_payment_id in (${GROUP})`,
    [id, resolution, note, userId, clientId ?? null, projectId ?? null]));
}

export async function financeExternalPaymentRoutes(app: FastifyInstance): Promise<void> {
  app.get('/finance/external-payments', adminOnly, async (req) => {
    const pending = (req.query as { all?: string }).all !== '1';
    const { rows } = await getPool().query(
      `select e.*, e.due_date::text as due_date, e.payment_date::text as payment_date,
              c.name as client_name, p.name as project_name
         from public.asaas_external_payments e
         left join public.clients c on c.id = e.client_id
         left join public.projects p on p.id = e.project_id
        where ($1::boolean is false or e.resolution = 'pending')
        order by coalesce(e.payment_date, e.due_date) desc nulls last limit 300`, [pending]);
    return { items: rows };
  });

  app.get('/finance/credits', adminOnly, async (req, reply) => {
    return listExternalCredits(getPool());
  });

  app.post('/finance/credits/:id/apply', adminOnly, async (req, reply) => {
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
    const body = z.object({ projectPaymentId: z.string().uuid().optional(),
      subscriptionPaymentId: z.string().uuid().optional(), amountCents: z.number().int().positive() }).safeParse(req.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: 'dados-invalidos' });
    try {
      await withActor(req.userId!, (db) => applyExternalCredit(db, params.data.id, req.userId ?? null, body.data));
    } catch (error) {
      if (error instanceof ReconcileError || error instanceof PlanError)
        return reply.code(409).send({ error: error.message });
      if ((error as { code?: string }).code === '23505')
        return reply.code(409).send({ error: 'cobranca-ja-comprovada' });
      throw error;
    }
    return { applied: true };
  });

  app.post('/finance/credits/applications/:id/undo', adminOnly, async (req, reply) => {
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: 'dados-invalidos' });
    try {
      await withActor(req.userId!, (db) => undoCreditApplication(db, params.data.id, req.userId ?? null));
    } catch (error) {
      if (error instanceof ReconcileError || error instanceof PlanError)
        return reply.code(409).send({ error: error.message });
      throw error;
    }
    return { undone: true };
  });
  app.post('/finance/external-payments/:id/link', adminOnly, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    const body = linkBody.safeParse(req.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: 'dados-invalidos' });
    const item = await load(params.data.id);
    if (!item) return reply.code(404).send({ error: 'registro-inexistente' });
    const { clientId, projectId } = body.data;
    if (projectId) {
      const project = await getPool().query('select 1 from public.projects where id = $1 and client_id = $2',
        [projectId, clientId]);
      if (!project.rows[0]) return reply.code(409).send({ error: 'projeto-de-outro-cliente' });
    }
    // Decisão da equipe: o documento do pagador completa o cadastro vazio.
    if (item.payer_document.length >= 11) await withActor(req.userId!, (db) => db.query(
      `update public.clients set cpf_cnpj = $2
        where id = $1 and regexp_replace(cpf_cnpj, '\\D', '', 'g') = ''`, [clientId, item.payer_document]));
    // Pix recebido só sai das pendências pela conciliação; assinatura e cobrança
    // manual saem quando ganham um projeto.
    if (item.kind === 'pix_direct' || !projectId) {
      await assign(req.userId!, item.asaas_payment_id, clientId, projectId);
      return { linked: false };
    }
    await resolve(req.userId!, item.asaas_payment_id, 'linked', null, clientId, projectId);
    return { linked: true };
  });

  app.post('/finance/external-payments/:id/create-client', adminOnly, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: 'dados-invalidos' });
    const item = await load(params.data.id);
    if (!item) return reply.code(404).send({ error: 'registro-inexistente' });
    if (!item.payer_name.trim()) return reply.code(409).send({ error: 'pagador-sem-nome' });
    const client = await withActor(req.userId!, async (db) => {
      const emailUsed = item.payer_email && (await db.query(
        'select 1 from public.clients where lower(email) = lower($1) limit 1', [item.payer_email])).rows[0];
      const { rows } = await db.query<{ id: string }>(
        `insert into public.clients (name, email, cpf_cnpj, notes, created_by)
         values ($1, $2, $3, 'Criado a partir de pagamento recebido no Asaas.', $4) returning id`,
        [item.payer_name.trim(), emailUsed ? '' : item.payer_email, item.payer_document, req.userId]);
      return rows[0]!;
    });
    // O próximo passo é criar o projeto do cliente; a pendência continua aberta.
    await assign(req.userId!, item.asaas_payment_id, client.id);
    return reply.code(201).send({ clientId: client.id });
  });

  app.get('/finance/external-payments/:id/context', adminOnly, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    const clientId = z.string().uuid().safeParse((req.query as { clientId?: string }).clientId);
    if (!params.success || !clientId.success) return reply.code(400).send({ error: 'dados-invalidos' });
    return reconcileContext(getPool(), params.data.id, clientId.data);
  });

  app.post('/finance/external-payments/:id/reconcile', adminOnly, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    const body = reconcileBody.safeParse(req.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: 'dados-invalidos' });
    try {
      await withActor(req.userId!, (db) => reconcileExternalPayment(db, params.data.id, req.userId ?? null, body.data));
    } catch (error) {
      if (error instanceof ReconcileError || error instanceof PlanError) return reply.code(409).send({ error: error.message });
      if ((error as { code?: string }).code === '23505') return reply.code(409).send({ error: 'cobranca-ja-comprovada' });
      throw error;
    }
    return { reconciled: true };
  });

  app.post('/finance/external-payments/:id/start-project', adminOnly, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    const body = z.object({ projectId: z.string().uuid(), surplusDecision: z.enum(['credit', 'ignored']).optional() }).safeParse(req.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: 'dados-invalidos' });
    try {
      return await withActor(req.userId!, (db) =>
        startProjectFromExternalPayment(db, params.data.id, body.data.projectId, req.userId ?? null, body.data.surplusDecision));
    } catch (error) {
      if (error instanceof ReconcileError || error instanceof PlanError) return reply.code(409).send({ error: error.message });
      throw error;
    }
  });

  app.post('/finance/external-payments/:id/undo', adminOnly, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return reply.code(400).send({ error: 'dados-invalidos' });
    try {
      await withActor(req.userId!, (db) => undoReconciliation(db, params.data.id, req.userId ?? null));
    } catch (error) {
      if (error instanceof ReconcileError || error instanceof PlanError) return reply.code(409).send({ error: error.message });
      throw error;
    }
    return { undone: true };
  });

  app.post('/finance/external-payments/:id/archive', adminOnly, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    const body = noteBody.safeParse(req.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: 'dados-invalidos' });
    if (!await load(params.data.id)) return reply.code(404).send({ error: 'registro-inexistente' });
    await resolve(req.userId!, params.data.id, 'archived', body.data.note);
    return { archived: true };
  });

  /** Cancela no Asaas antes de registrar: só marca cancelado o que o provedor aceitou. */
  app.post('/finance/external-payments/:id/cancel', adminOnly, async (req, reply) => {
    const params = idParam.safeParse(req.params);
    const body = noteBody.safeParse(req.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: 'dados-invalidos' });
    if (!hasAsaas) return reply.code(503).send({ error: 'asaas-nao-configurado' });
    const item = await load(params.data.id);
    if (!item) return reply.code(404).send({ error: 'registro-inexistente' });
    try {
      if (item.kind === 'external_subscription' && item.asaas_subscription_id) {
        // Cobranças já emitidas da assinatura e ainda abertas também são retiradas.
        const open = await getPool().query<{ asaas_payment_id: string }>(
          `select asaas_payment_id from public.asaas_external_payments
            where asaas_subscription_id = $1 and provider_status in ('PENDING','OVERDUE')`,
          [item.asaas_subscription_id]);
        for (const row of open.rows) {
          const payment = await asaas.getPayment(row.asaas_payment_id);
          if (!['PENDING', 'OVERDUE'].includes(payment.status)) return reply.code(409).send({ error: 'cobranca-nao-esta-em-aberto' });
        }
        await asaas.deleteSubscription(item.asaas_subscription_id);
        for (const row of open.rows) await asaas.deletePayment(row.asaas_payment_id);
      } else if (item.kind === 'manual_charge' && ['PENDING', 'OVERDUE'].includes(item.provider_status)) {
        const payment = await asaas.getPayment(item.asaas_payment_id);
        if (!['PENDING', 'OVERDUE'].includes(payment.status)) return reply.code(409).send({ error: 'cobranca-nao-esta-em-aberto' });
        await asaas.deletePayment(item.asaas_payment_id);
      } else {
        return reply.code(409).send({ error: 'nada-para-cancelar' });
      }
    } catch (error) {
      return reply.code(502).send({ error: 'asaas-recusou',
        message: error instanceof Error ? error.message : 'O Asaas não confirmou o cancelamento.' });
    }
    await resolve(req.userId!, item.asaas_payment_id, 'cancelled', body.data.note);
    return { cancelled: true };
  });
}
