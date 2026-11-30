import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getPool, withActor } from '../db/pool';
import { staffOnly, adminOnly } from '../auth/middleware';
import { buildPatch } from './patch';
import { sendDbError } from './dbError';
import {
  CHANNEL_TARGETS,
  sendNote,
  type DeliveryReport,
  type ProjectForSend,
} from '../whatsapp/outbound';
import { contactStatusForProject } from '../whatsapp/repo';
import { hasAsaas } from '../env';
import { financeWorker } from '../finance/worker';
import { firstHostingDueDate } from '../finance/dueDate';
import { centralDueOnOrAfter } from '../finance/clientRecurringBilling';
import { hostingCheckoutReference } from '../finance/hostingCheckout';
import { blocksClientChange, clientChangeMessage } from '../finance/clientChange';
import { projectValueChangeError } from '../finance/projectValueChange';
import {
  queueProjectPaymentOperation,
  queueHostingCheckoutOperation,
  queueSubscriptionOperation,
  queueSubscriptionPaymentOperation,
} from '../finance/queue';
import { tryFinalizePendingArchive } from '../finance/archiveCleanup';

/**
 * Observação = registro de mensagem. `channel` diz por onde ela saiu; `registro`
 * fica só no painel. Não existe rota de edição: o histórico é append-only e o
 * banco recusa UPDATE em `body`/`channel` (migration 0012).
 */
const noteSchema = z.object({
  body: z.string().trim().min(1),
  channel: z.enum(['registro', 'interna', 'aprovacao', 'reuniao']).default('registro'),
  /** Instante da reunião em ISO com fuso; só usado no canal `reuniao`. */
  meetingAt: z.string().datetime({ offset: true }).optional(),
  meetingLink: z.string().trim().max(500).optional(),
});

const PROJECT_PATCH_COLS = [
  'name',
  'description',
  'value_cents',
  'client_name',
  'client_phone',
  'client_email',
  'company',
  'due_date',
  'color_key',
  'client_id',
  'monthly_fee_cents',
  'due_day',
] as const;

const createSchema = z.object({
  name: z.string().min(1),
  description: z.string().default(''),
  valueCents: z.number().int().nonnegative(),
  monthlyFeeCents: z.number().int().nonnegative().default(0),
  monthlyDescription: z.string().trim().max(120).default(''),
  subscriptionActive: z.boolean().optional(),
  clientName: z.string().default(''),
  clientPhone: z.string().default(''),
  clientEmail: z.string().default(''),
  clientCpfCnpj: z.string().trim().max(20).optional(),
  company: z.enum(['tenka', 'pjcodeworks']).default('tenka'),
  clientId: z.string().uuid().nullable().default(null),
  dueDay: z.number().int().min(1).max(31).nullable().default(null),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  colorKey: z.string(),
  assigneeIds: z.array(z.string().uuid()).default([]),
}).refine((value) => value.monthlyFeeCents === 0 || value.monthlyDescription.length > 0, {
  path: ['monthlyDescription'], message: 'descricao-mensalidade-obrigatoria',
});

const moveSchema = z.object({
  status: z.enum(['inicio', 'em_andamento', 'finalizado']),
  index: z.number().int().nonnegative(),
});

const competenceSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const externalPaymentSchema = z.object({
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
const manualSubscriptionPaymentSchema = externalPaymentSchema.extend({
  competence: competenceSchema,
  notes: z.string().trim().min(3).max(500),
});
const monthlyChargeCancelSchema = z.object({ reason: z.string().trim().min(3).max(500) });

const projectLifecycleSchema = z.object({
  subscriptionAction: z.enum(['keep', 'pause', 'cancel']).optional(),
  reason: z.string().trim().min(3).max(500).optional(),
});

function isAdmin(req: FastifyRequest): boolean {
  return req.profile?.role === 'admin';
}

async function createHostingCheckoutSession(
  client: PoolClient,
  projectId: string,
  subscriptionId: string,
  amountCents: number,
  firstDueDate: string,
  actorId: string,
): Promise<{ id: string; queued: boolean }> {
  const sessionId = randomUUID();
  const inserted = await client.query<{ id: string }>(
    `insert into public.asaas_checkout_sessions
       (id, project_id, subscription_id, amount_cents, first_due_date,
        external_reference, created_by)
     values ($1,$2,$3,$4,$5::date,$6,$7)
     on conflict (project_id, purpose)
       where status in ('queued','active','uncertain') do nothing
     returning id`,
    [sessionId, projectId, subscriptionId, amountCents, firstDueDate,
      hostingCheckoutReference(projectId, sessionId), actorId],
  );
  const checkoutId = inserted.rows[0]?.id ?? (await client.query<{ id: string }>(
    `select id from public.asaas_checkout_sessions
      where project_id = $1 and purpose = 'hosting'
        and status in ('queued','active','uncertain')
      order by created_at desc limit 1`,
    [projectId],
  )).rows[0]?.id;
  if (!checkoutId) throw new Error('Falha ao preparar o Checkout da hospedagem.');
  const queued = inserted.rows[0]
    ? await queueHostingCheckoutOperation(
      client, projectId, checkoutId, 'Checkout recorrente após a entrega do projeto',
    )
    : false;
  return { id: checkoutId, queued };
}

/** Garante que o usuário enxerga o projeto (admin ou atribuído). */
async function canAccess(userId: string, admin: boolean, projectId: string): Promise<boolean> {
  if (admin) return true;
  const { rows } = await getPool().query(
    'select 1 from public.project_assignees where project_id = $1 and user_id = $2',
    [projectId, userId],
  );
  return rows.length > 0;
}

export async function projectRoutes(app: FastifyInstance): Promise<void> {
  // ---- Board: projetos visíveis + responsáveis, montados -------------------
  app.get('/projects/board', staffOnly, async (req, reply) => {
    const userId = req.userId!;
    const admin = isAdmin(req);
    const pool = getPool();
    const [projectsRes, assigneesRes] = await Promise.all([
      pool.query(
        `select p.*, ps.first_due_date as subscription_first_due_date from public.projects p
          left join public.project_subscriptions ps on ps.project_id = p.id
          where p.archived_at is null
            and ($2 or exists (select 1 from public.project_assignees a
                                where a.project_id = p.id and a.user_id = $1))
          order by p.status, p.position`,
        [userId, admin],
      ),
      pool.query(
        `select pa.* from public.project_assignees pa
          where $2 or pa.user_id = $1
             or exists (select 1 from public.project_assignees a2
                         where a2.project_id = pa.project_id and a2.user_id = $1)`,
        [userId, admin],
      ),
    ]);

    const byProject = new Map<string, unknown[]>();
    for (const row of assigneesRes.rows as Array<{ project_id: string }>) {
      const list = byProject.get(row.project_id) ?? [];
      list.push(row);
      byProject.set(row.project_id, list);
    }
    const projects = (projectsRes.rows as Array<{ id: string }>).map((p) => ({
      ...p,
      assignees: byProject.get(p.id) ?? [],
    }));
    return reply.send({ projects });
  });

  app.get('/projects/archived', staffOnly, async (req, reply) => {
    const userId = req.userId!;
    const admin = isAdmin(req);
    const pool = getPool();
    const [projectsRes, assigneesRes] = await Promise.all([
      pool.query(
        `select p.* from public.projects p
          where p.archived_at is not null
            and ($2 or exists (select 1 from public.project_assignees a
                                where a.project_id = p.id and a.user_id = $1))
          order by p.archived_at desc, p.updated_at desc`,
        [userId, admin],
      ),
      pool.query(
        `select pa.* from public.project_assignees pa
          join public.projects p on p.id = pa.project_id
          where p.archived_at is not null
            and ($2 or pa.user_id = $1
              or exists (select 1 from public.project_assignees a2
                          where a2.project_id = pa.project_id and a2.user_id = $1))`,
        [userId, admin],
      ),
    ]);

    const byProject = new Map<string, unknown[]>();
    for (const row of assigneesRes.rows as Array<{ project_id: string }>) {
      const list = byProject.get(row.project_id) ?? [];
      list.push(row);
      byProject.set(row.project_id, list);
    }
    const projects = (projectsRes.rows as Array<{ id: string }>).map((p) => ({
      ...p,
      assignees: byProject.get(p.id) ?? [],
    }));
    return reply.send({ projects });
  });

  // ---- Cobranças mensais ---------------------------------------------------
  // O Asaas é a fonte de verdade: a listagem expõe o estado e os links que
  // chegaram pelo webhook, sem criar uma segunda baixa financeira na Tenka.
  app.get('/subscription-payments', staffOnly, async (req, reply) => {
    const parsed = competenceSchema.safeParse(
      (req.query as { competence?: string }).competence,
    );
    if (!parsed.success) return reply.code(400).send({ error: 'competencia-invalida' });

    const { rows } = await getPool().query<{ project_id: string; status: string }>(
      `select sp.*
         from public.subscription_payments sp
         join public.projects p on p.id = sp.project_id
        where sp.competence = ($1 || '-01')::date
          and p.archived_at is null
          and ($3 or exists (select 1 from public.project_assignees a
                              where a.project_id = p.id and a.user_id = $2))
        order by sp.project_id, sp.provider_event_at desc nulls last,
                 sp.updated_at desc, sp.id desc`,
      // Duplicidades históricas continuam visíveis; a cobrança mais recente
      // vem primeiro, mas nenhuma é sobrescrita por um Map no frontend.
      [parsed.data, req.userId, isAdmin(req)],
    );
    return reply.send({
      payments: rows,
      // Mantido durante a transição para clientes antigos, mas é somente leitura.
      paidProjectIds: rows
        .filter((row) => ['confirmed', 'received', 'legacy_paid'].includes(row.status))
        .map((row) => row.project_id),
    });
  });

  // Compatibilidade segura: clientes antigos não podem mais criar nem apagar
  // baixas locais. Uma mensalidade integrada só muda após o webhook do Asaas.
  app.put(
    '/projects/:id/subscription-payment',
    adminOnly,
    async (_req, reply) => reply.code(409).send({
      error: 'pagamento-mensal-deve-ser-registrado-no-asaas',
    }),
  );

  app.post(
    '/subscription-payments/:paymentId/receive-in-cash',
    adminOnly,
    async (req, reply) => {
      if (!hasAsaas) return reply.code(503).send({ error: 'asaas-nao-configurado' });
      const { paymentId } = req.params as { paymentId: string };
      const parsed = externalPaymentSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
      const claim = await withActor(req.userId!, async (client) => {
        const { rows } = await client.query<{
          id: string; project_id: string; competence: string;
          asaas_payment_id: string | null;
          amount_cents: number;
          status: string;
          source: string;
          archive_requested_at: string | null;
        }>(
          `select sp.id, sp.project_id, sp.competence, sp.asaas_payment_id,
                  sp.amount_cents, sp.status, sp.source, p.archive_requested_at
             from public.subscription_payments sp
             join public.projects p on p.id = sp.project_id
            where sp.id = $1 for update of sp`,
          [paymentId],
        );
        const payment = rows[0];
        if (!payment) return 'missing' as const;
        if (payment.archive_requested_at) return 'archiving' as const;
        if (payment.source !== 'asaas' || !payment.asaas_payment_id) return 'not-linked' as const;
        if (!['pending', 'overdue', 'failed'].includes(payment.status)) return 'not-open' as const;
        const active = await client.query(
          `select 1 from public.payment_receipt_intents
            where subscription_payment_id = $1
              and status in ('pending','submitted','uncertain')
           union all
           select 1 from public.asaas_operations
            where subscription_payment_id = $1 and kind = 'cancel_subscription_payment'
              and (status in ('pending','processing','uncertain')
                or (status = 'failed' and attempts < 5))`,
          [payment.id],
        );
        if (active.rows[0]) return 'in-progress' as const;
        const intent = await client.query<{ id: string }>(
          `insert into public.payment_receipt_intents
             (project_id, subscription_payment_id, asaas_payment_id, actor_id,
              payment_date, amount_cents, notify_customer)
           values ($1,$2,$3,$4,$5::date,$6,true) returning id`,
          [payment.project_id, payment.id, payment.asaas_payment_id, req.userId,
            parsed.data.paymentDate, payment.amount_cents],
        );
        const intentId = intent.rows[0]?.id;
        if (!intentId) throw new Error('Falha ao registrar a intenção da baixa manual.');
        const queued = await queueSubscriptionPaymentOperation(
          client, payment.project_id, payment.id, 'receive_subscription_payment_in_cash',
          { intentId }, 'Pagamento recebido por fora da Tenka',
        );
        if (!queued) {
          await client.query('delete from public.payment_receipt_intents where id = $1', [intentId]);
          return 'in-progress' as const;
        }
        await client.query(
          `update public.subscription_payments
              set external_receipt_pending_at = now() where id = $1`,
          [payment.id],
        );
        await client.query(
          `insert into public.project_activity (project_id, actor_id, action, metadata)
           values ($1,$2,'pagamento_baixa_manual',$3::jsonb)`,
          [payment.project_id, req.userId, JSON.stringify({
            scope: 'mensalidade', competence: payment.competence,
            amountCents: Number(payment.amount_cents), paymentDate: parsed.data.paymentDate,
            asaasPaymentId: payment.asaas_payment_id, receiptIntentId: intentId,
            status: 'queued',
          })],
        );
        return { intentId };
      });
      if (claim === 'missing') return reply.code(404).send({ error: 'cobranca-mensal-nao-encontrada' });
      if (claim === 'not-linked') {
        return reply.code(409).send({ error: 'cobranca-mensal-nao-vinculada-ao-asaas' });
      }
      if (claim === 'not-open') {
        return reply.code(409).send({ error: 'cobranca-mensal-nao-esta-em-aberto' });
      }
      if (claim === 'archiving') return reply.code(409).send({ error: 'projeto-em-arquivamento' });
      if (claim === 'in-progress') return reply.code(409).send({ error: 'baixa-manual-em-andamento' });
      financeWorker.kick();
      return reply.code(202).send({ queued: true, intentId: claim.intentId, awaitingWebhook: true });
    },
  );

  app.post(
    '/projects/:id/subscription-payment/receive-in-cash',
    adminOnly,
    async (_req, reply) => reply.code(409).send({ error: 'cobranca-mensal-exige-id' }),
  );

  app.post('/projects/:id/subscription-payment/manual', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = manualSubscriptionPaymentSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const result = await withActor(req.userId!, async (client) => {
      const project = await client.query<{
        project_id: string; project_name: string; monthly_fee_cents: number; due_day: number | null;
        due_date: string; archive_requested_at: string | null; subscription_id: string | null;
        subscription_amount_cents: number | null;
      }>(
        `select p.id as project_id, p.name as project_name, p.monthly_fee_cents,
                p.due_day, p.due_date, p.archive_requested_at,
                ps.id as subscription_id, ps.amount_cents as subscription_amount_cents
           from public.projects p
           left join public.project_subscriptions ps on ps.project_id = p.id
          where p.id = $1 and p.archived_at is null
          for update of p`,
        [id],
      );
      const row = project.rows[0];
      if (!row) return 'missing' as const;
      if (row.archive_requested_at) return 'archiving' as const;
      const amountCents = Number(row.subscription_amount_cents ?? row.monthly_fee_cents);
      if (!Number.isInteger(amountCents) || amountCents <= 0) return 'no-subscription' as const;

      const competenceDate = `${parsed.data.competence}-01`;
      const existing = await client.query<{
        id: string; status: string; source: string; asaas_payment_id: string | null;
      }>(
        `select id, status, source, asaas_payment_id
           from public.subscription_payments
          where project_id = $1 and competence = $2::date
          order by provider_event_at desc nulls last, updated_at desc, id desc
          for update`,
        [id, competenceDate],
      );
      if (existing.rows.some((payment) =>
        ['confirmed', 'received', 'legacy_paid'].includes(payment.status),
      )) return 'already-paid' as const;
      if (existing.rows.some((payment) =>
        payment.source === 'asaas'
        && payment.asaas_payment_id
        && ['pending', 'overdue', 'failed'].includes(payment.status),
      )) return 'asaas-open' as const;
      const activeBatch = await client.query(
        `select 1 from public.client_billing_batch_items bi
           join public.client_billing_batches b on b.id = bi.batch_id
           join public.subscription_payments sp on sp.id = bi.subscription_payment_id
          where sp.project_id = $1 and sp.competence = $2::date
            and bi.status = 'active' and b.status in ('queued','synced','overdue','failed')
          limit 1`,
        [id, competenceDate],
      );
      if (activeBatch.rows[0]) return 'asaas-open' as const;
      const existingManualPayment = existing.rows.find((payment) =>
        payment.source === 'manual' && ['pending', 'overdue', 'failed'].includes(payment.status),
      );
      if (!existingManualPayment && existing.rows.some((payment) => payment.source === 'manual')) {
        return 'already-paid' as const;
      }

      const activeReceipt = await client.query(
        `select 1
           from public.payment_receipt_intents pri
           join public.subscription_payments sp on sp.id = pri.subscription_payment_id
          where pri.project_id = $1
            and sp.competence = $2::date
            and pri.status in ('pending','submitted','uncertain')
          limit 1`,
        [id, competenceDate],
      );
      if (activeReceipt.rows[0]) return 'receipt-in-progress' as const;

      const manual = existingManualPayment
        ? await client.query<{ id: string }>(
          `update public.subscription_payments
              set subscription_id = $2,
                  amount_cents = $3,
                  due_date = (
                    date_trunc('month', competence)
                    + (
                      least(
                        coalesce($4::int, extract(day from $5::date)::int, 1),
                        extract(day from (date_trunc('month', competence) + interval '1 month - 1 day'))::int
                      ) - 1
                    ) * interval '1 day'
                  )::date,
                  status = 'legacy_paid',
                  paid_at = $6::date::timestamptz,
                  paid_by = $7,
                  received_at = $6::date::timestamptz,
                  payment_date = $6::date,
                  client_payment_date = $6::date,
                  source = 'manual',
                  updated_at = now()
            where id = $1
            returning id`,
          [
            existingManualPayment.id,
            row.subscription_id,
            amountCents,
            row.due_day,
            row.due_date,
            parsed.data.paymentDate,
            req.userId,
          ],
        )
        : await client.query<{ id: string }>(
          `insert into public.subscription_payments
             (project_id, subscription_id, competence, amount_cents, due_date,
              status, paid_at, paid_by, received_at, source, payment_date,
              client_payment_date)
           values (
             $1, $2, $3::date, $4,
             (
               date_trunc('month', $3::date)
               + (
                 least(
                   coalesce($5::int, extract(day from $6::date)::int, 1),
                   extract(day from (date_trunc('month', $3::date) + interval '1 month - 1 day'))::int
                 ) - 1
               ) * interval '1 day'
             )::date,
             'legacy_paid', $7::date::timestamptz, $8, $7::date::timestamptz,
             'manual', $7::date, $7::date
           )
           returning id`,
          [
            id,
            row.subscription_id,
            competenceDate,
            amountCents,
            row.due_day,
            row.due_date,
            parsed.data.paymentDate,
            req.userId,
          ],
        );
      const paymentId = manual.rows[0]?.id;
      if (!paymentId) throw new Error('Falha ao registrar o pagamento manual.');
      await client.query(
        `insert into public.project_activity (project_id, actor_id, action, metadata)
         values ($1,$2,'pagamento_baixa_local',$3::jsonb)`,
        [id, req.userId, JSON.stringify({
          scope: 'mensalidade',
          source: 'tenka-local',
          notes: parsed.data.notes,
          paymentName: 'Mensalidade',
          projectName: row.project_name,
          competence: competenceDate,
          amountCents,
          paymentDate: parsed.data.paymentDate,
          status: 'paid',
        })],
      );
      return { paymentId };
    });
    if (result === 'missing') return reply.code(404).send({ error: 'projeto-inexistente' });
    if (result === 'archiving') return reply.code(409).send({ error: 'projeto-em-arquivamento' });
    if (result === 'no-subscription') return reply.code(409).send({ error: 'mensalidade-nao-configurada' });
    if (result === 'already-paid') return reply.code(409).send({ error: 'mensalidade-ja-paga' });
    if (result === 'asaas-open') return reply.code(409).send({
      error: 'cobranca-mensal-sincronizada-deve-ser-registrada-no-asaas',
      message: 'Use a ação da cobrança emitida para registrar o recebimento por fora no Asaas.',
    });
    if (result === 'receipt-in-progress') return reply.code(409).send({ error: 'baixa-manual-em-andamento' });
    return reply.code(201).send({ paymentId: result.paymentId });
  });

  app.post('/subscription-payments/:paymentId/cancel', adminOnly, async (req, reply) => {
    if (!hasAsaas) return reply.code(503).send({ error: 'asaas-nao-configurado' });
    const { paymentId } = req.params as { paymentId: string };
    const parsed = monthlyChargeCancelSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'motivo-obrigatorio' });
    const result = await withActor(req.userId!, async (client) => {
      const payment = await client.query<{
        project_id: string; source: string; status: string; asaas_payment_id: string | null;
      }>(
        `select project_id, source, status, asaas_payment_id
           from public.subscription_payments where id = $1 for update`,
        [paymentId],
      );
      const row = payment.rows[0];
      if (!row) return 'missing' as const;
      if (row.source !== 'asaas' || !row.asaas_payment_id) return 'not-linked' as const;
      if (!['pending', 'overdue', 'failed'].includes(row.status)) return 'not-open' as const;
      const receipt = await client.query(
        `select 1 from public.payment_receipt_intents
          where subscription_payment_id = $1
            and status in ('pending','submitted','uncertain')`,
        [paymentId],
      );
      if (receipt.rows[0]) return 'receipt-in-progress' as const;
      const queued = await queueSubscriptionPaymentOperation(
        client, row.project_id, paymentId, 'cancel_subscription_payment', {}, parsed.data.reason,
      );
      return queued ? 'queued' as const : 'duplicate' as const;
    });
    if (result === 'missing') return reply.code(404).send({ error: 'cobranca-mensal-nao-encontrada' });
    if (result === 'not-linked') return reply.code(409).send({ error: 'cobranca-mensal-nao-vinculada-ao-asaas' });
    if (result === 'not-open') return reply.code(409).send({ error: 'cobranca-mensal-nao-esta-em-aberto' });
    if (result === 'receipt-in-progress') return reply.code(409).send({ error: 'baixa-manual-em-andamento' });
    if (result === 'duplicate') return reply.code(409).send({ error: 'cancelamento-ja-em-processamento' });
    financeWorker.kick();
    return reply.code(202).send({ queued: true });
  });

  // ---- Criação (admin) via RPC + update dos campos extras ------------------
  app.post('/projects', adminOnly, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const i = parsed.data;
    let clientCpfCnpj = i.clientCpfCnpj;
    if (i.clientId && clientCpfCnpj === undefined) {
      const existingClient = await getPool().query<{ cpf_cnpj: string }>(
        'select cpf_cnpj from public.clients where id = $1 and archived_at is null',
        [i.clientId],
      );
      clientCpfCnpj = existingClient.rows[0]?.cpf_cnpj ?? '';
    }
    try {
      const id = await withActor(req.userId!, async (client) => {
        let clientId = i.clientId;
        if (!clientId) {
          const createdClient = await client.query<{ id: string }>(
            `insert into public.clients
               (name, phone, email, cpf_cnpj, created_by)
             values ($1,$2,$3,$4,$5)
             returning id`,
            [i.clientName.trim(), i.clientPhone.trim(), i.clientEmail.trim(),
              clientCpfCnpj ?? '', req.userId],
          );
          clientId = createdClient.rows[0]?.id ?? null;
          if (!clientId) throw new Error('Falha ao criar o cliente do projeto.');
        }
        // Se um cliente existente foi selecionado, telefone/e-mail editados no
        // formulário são atualizados na mesma transação da criação. Assim o
        // projeto não nasce com um contato diferente do cadastro central.
        if (i.clientId) {
          const updated = await client.query(
            `update public.clients
                set name = $2, phone = $3, email = $4, cpf_cnpj = $5
              where id = $1 and archived_at is null`,
            [i.clientId, i.clientName.trim(), i.clientPhone.trim(), i.clientEmail.trim(), clientCpfCnpj ?? ''],
          );
          if (updated.rowCount === 0) throw new Error('Cliente inexistente ou arquivado.');
        }
        const { rows } = await client.query(
          'select public.create_project($1,$2,$3,$4,$5,$6::uuid[]) as id',
          [i.name, i.description, i.valueCents, i.dueDate, i.colorKey, i.assigneeIds],
        );
        const newId = (rows[0] as { id: string }).id;
        await client.query(
          `update public.projects
              set monthly_fee_cents = $2, subscription_active = $3,
                  client_name = $4, client_phone = $5, client_email = $6, company = $7,
                  client_id = $8, due_day = $9
            where id = $1`,
          [
            newId,
            i.monthlyFeeCents,
            false,
            i.clientName,
            i.clientPhone,
            i.clientEmail,
            i.company,
            clientId,
            i.dueDay ?? Number(i.dueDate.slice(8, 10)),
          ],
        );
        if (i.monthlyFeeCents > 0) {
          const nextDueDate = firstHostingDueDate(i.dueDate);
          const dueDay = Number(i.dueDate.slice(8, 10));
          // A referência é enviada como parâmetro próprio: reutilizar o UUID
          // como texto na mesma query faz o Postgres inferir dois tipos para $1.
          const subscriptionResult = await client.query<{ id: string }>(
            `insert into public.project_subscriptions
               (project_id, amount_cents, billing_type, due_day, next_due_date, status,
                external_reference, created_by, app_managed, first_due_date, started_at,
                hosting_status, contracted_at, service_name)
             values ($1::uuid,$2,'CREDIT_CARD',$3,$4,'inactive',$5,$6,false,
                     null,null,'pending_delivery',now(),$7)
             returning id`,
            [newId, i.monthlyFeeCents, dueDay, nextDueDate,
              `project-subscription:${newId}`, req.userId, i.monthlyDescription],
          );
          const subscription = subscriptionResult.rows[0];
          if (!subscription) throw new Error('Falha ao criar a assinatura do projeto.');
          await client.query(
            `insert into public.project_activity (project_id, actor_id, action, metadata)
             values ($1,$2,'hospedagem_contratada',$3::jsonb)`,
            [newId, req.userId, JSON.stringify({
              initial: true,
              amountCents: i.monthlyFeeCents,
              plannedDeliveryDate: i.dueDate,
              plannedFirstDueDate: nextDueDate,
              activation: 'on_delivery_checkout',
            })],
          );
        }
        return newId;
      });
      return reply.code(201).send({ id });
    } catch (err) {
      return sendDbError(err, reply);
    }
  });

  // ---- Movimentação (admin ou atribuído) via RPC --------------------------
  app.post('/projects/:id/move', staffOnly, async (req, reply) => {
    const parsed = moveSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const { id } = req.params as { id: string };
    try {
      await withActor(req.userId!, async (client) => {
        await client.query('select public.move_project($1,$2,$3)', [
          id,
          parsed.data.status,
          parsed.data.index,
        ]);
      });
      return reply.send({ ok: true });
    } catch (err) {
      return sendDbError(err, reply);
    }
  });

  // ---- Edição de campos (admin) -------------------------------------------
  app.patch('/projects/:id', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as Record<string, unknown>;
    const description = body.monthly_description === undefined
      ? null : z.string().trim().max(120).safeParse(body.monthly_description);
    if (description && !description.success) return reply.code(400).send({ error: 'descricao-mensalidade-invalida' });
    const patch = buildPatch(PROJECT_PATCH_COLS, body);
    if (!patch && !description) return reply.code(400).send({ error: 'nada-a-atualizar' });
    try {
      const blocked = await withActor(req.userId!, async (client) => {
        if (body.monthly_fee_cents !== undefined || body.due_day !== undefined) {
          const monthlyFeeCents = Number(body.monthly_fee_cents);
          const dueDay = Number(body.due_day);
          if (!Number.isInteger(monthlyFeeCents) || monthlyFeeCents < 0
              || (monthlyFeeCents > 0 && (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31))) {
            return 'invalid-subscription' as const;
          }
          const subscription = await client.query<{
            id: string; hosting_status: string; delivery_triggered_at: string | null;
          }>(
            `select id, hosting_status, delivery_triggered_at
               from public.project_subscriptions where project_id = $1 for update`,
            [id],
          );
          const current = subscription.rows[0];
          if (!current || current.hosting_status === 'legacy') {
            return 'subscription-separate-update-required' as const;
          }
          if (current.delivery_triggered_at) return 'hosting-delivery-locked' as const;
          if (monthlyFeeCents === 0) {
            await client.query('delete from public.project_subscriptions where id = $1', [current.id]);
          } else {
            await client.query(
              `update public.project_subscriptions
                  set amount_cents = $2, due_day = $3, status = 'inactive',
                      hosting_status = 'pending_delivery', cancelled_at = null,
                      sync_error = null
                where id = $1`,
              [current.id, monthlyFeeCents, dueDay],
            );
          }
        }
        if (body.value_cents !== undefined) {
          const nextTotal = Number(body.value_cents);
          if (!Number.isInteger(nextTotal) || nextTotal < 0) return 'invalid-value' as const;
          const totals = await client.query<{
            distributed_cents: string; paid_cents: string; current_value_cents: number;
          }>(
            `select p.value_cents as current_value_cents,
                    (select coalesce(sum(pp.amount_cents), 0)::text
                       from public.project_payments pp
                      where pp.project_id = p.id and pp.status <> 'cancelled') as distributed_cents,
                    (select coalesce(sum(pp.amount_cents), 0)::text
                       from public.project_payments pp
                      where pp.project_id = p.id and pp.status = 'paid') as paid_cents
               from public.projects p
              where p.id = $1
              for update of p`,
            [id],
          );
          const financial = totals.rows[0];
          if (!financial) return 'missing' as const;
          const distributed = Number(financial.distributed_cents);
          const paid = Number(financial.paid_cents);
          const valueError = projectValueChangeError(nextTotal, distributed, paid);
          if (valueError) return valueError;

          // Se o contrato passa a ter saldo livre, abre uma versao editavel do
          // plano sem tocar na versao ativa nem nas cobrancas existentes.
          if (nextTotal !== financial.current_value_cents && distributed > 0 && nextTotal !== distributed) {
            await client.query(
              `insert into public.project_payment_plan_drafts (project_id, payments, updated_by)
               select $1,
                      coalesce(jsonb_agg(jsonb_build_object(
                        'id', pp.id, 'name', pp.name, 'description', pp.description,
                        'amountCents', pp.amount_cents, 'dueDate', pp.due_date,
                        'kind', pp.kind, 'installmentGroupId', pp.installment_group_id,
                        'installmentNumber', pp.installment_number,
                        'installmentCount', pp.installment_count, 'groupLabel', pp.group_label
                      ) order by pp.position) filter (where pp.id is not null), '[]'::jsonb),
                      $2
                 from public.project_payments pp
                where pp.project_id = $1
               on conflict (project_id) do nothing`,
              [id, req.userId],
            );
          }
        }
        // Trocar o cliente de um projeto que já cobra pelo Asaas quebraria o
        // vínculo: lá a cobrança continua no cliente antigo e não há como
        // migrá-la. A edição inteira é recusada para o painel não gravar
        // metade da mudança.
        if (body.client_id !== undefined) {
          const current = await client.query<{ client_id: string | null }>(
            'select client_id from public.projects where id = $1 for update', [id]);
          const before = current.rows[0]?.client_id ?? null;
          const after = (body.client_id as string | null) ?? null;
          if (current.rows[0] && before !== after) {
            const [subscription, charges, checkout] = await Promise.all([
              client.query<{ status: string; asaas_subscription_id: string | null }>(
                `select status, asaas_subscription_id
                   from public.project_subscriptions where project_id = $1`, [id]),
              client.query<{ open: string }>(
                `select count(*)::text as open from public.project_payments pp
                  where pp.project_id = $1 and pp.status = 'pending'
                    and (pp.asaas_payment_id is not null or exists (
                      select 1 from public.project_payment_checkout_sessions cs
                       where cs.project_payment_id = pp.id
                         and cs.status in ('queued','active','uncertain')
                    ))`,
                [id]),
              client.query(
                `select 1 from public.asaas_checkout_sessions cs
                  join public.project_subscriptions ps on ps.id = cs.subscription_id
                 where cs.project_id = $1
                   and (cs.status in ('queued','active','uncertain')
                     or (cs.status = 'paid' and ps.asaas_subscription_id is null))
                 limit 1`,
                [id],
              ),
            ]);
            if (checkout.rows[0]) return 'hosting-checkout' as const;
            const block = blocksClientChange({
              subscriptionStatus: subscription.rows[0]?.status ?? null,
              asaasSubscriptionId: subscription.rows[0]?.asaas_subscription_id ?? null,
              openSyncedCharges: Number(charges.rows[0]?.open ?? 0),
            });
            if (block) return block;
          }
        }
        if (description) {
          const currentDescription = await client.query<{ service_name: string }>(
            `select service_name from public.project_subscriptions where project_id = $1 for update`, [id]);
          if (!currentDescription.rows[0]) return 'subscription-missing' as const;
          if (!description.data && currentDescription.rows[0].service_name.trim()) {
            return 'description-required' as const;
          }
          const updated = await client.query(
            `update public.project_subscriptions set service_name = $2 where project_id = $1`,
            [id, description.data],
          );
          if (updated.rowCount === 0) return 'subscription-missing' as const;
        }
        if (patch) await client.query(
          `update public.projects set ${patch.set} where id = $1`, [id, ...patch.values]);
        return null;
      });
      if (blocked) {
        if (blocked === 'invalid-value') {
          return reply.code(400).send({ error: 'valor-total-invalido' });
        }
        if (blocked === 'invalid-subscription') {
          return reply.code(400).send({ error: 'mensalidade-invalida' });
        }
        if (blocked === 'hosting-delivery-locked') {
          return reply.code(409).send({ error: 'hospedagem-ja-entregue' });
        }
        if (blocked === 'subscription-separate-update-required') {
          return reply.code(409).send({ error: 'mensalidade-exige-fluxo-financeiro' });
        }
        if (blocked === 'missing') {
          return reply.code(404).send({ error: 'projeto-inexistente' });
        }
        if (blocked === 'subscription-missing') {
          return reply.code(409).send({ error: 'mensalidade-inexistente' });
        }
        if (blocked === 'description-required') {
          return reply.code(409).send({ error: 'descricao-mensalidade-obrigatoria' });
        }
        if (blocked === 'abaixo-do-pago') {
          return reply.code(409).send({
            error: 'valor-total-abaixo-do-pago',
            message: 'O valor total não pode ficar abaixo do que já foi pago.',
          });
        }
        if (blocked === 'abaixo-do-distribuido') {
          return reply.code(409).send({
            error: 'valor-total-abaixo-do-distribuido',
            message: 'Ajuste primeiro as etapas ou parcelas: o novo total é menor que o valor distribuído.',
          });
        }
        if (blocked === 'hosting-checkout') {
          return reply.code(409).send({
            error: 'cliente-vinculado-ao-checkout-da-hospedagem',
            message: 'O Checkout da hospedagem já está vinculado ao cliente atual.',
          });
        }
        return reply.code(409).send({
          error: 'cliente-vinculado-a-cobrancas',
          message: clientChangeMessage(blocked),
        });
      }
      return reply.send({ ok: true });
    } catch (err) {
      return sendDbError(err, reply);
    }
  });

  // ---- Arquivar / finalizar / reabrir (admin) -----------------------------
  app.post('/projects/:id/archive', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = projectLifecycleSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const result = await withActor(req.userId!, async (client) => {
      const project = await client.query<{
        subscription_id: string | null; subscription_status: string | null;
        asaas_subscription_id: string | null; archive_requested_at: string | null;
        app_managed: boolean | null; hosting_status: string | null;
      }>(
        `select ps.id as subscription_id, ps.status as subscription_status,
                ps.asaas_subscription_id, ps.app_managed, ps.hosting_status,
                p.archive_requested_at
           from public.projects p
           left join public.project_subscriptions ps on ps.project_id = p.id
          where p.id = $1 and p.archived_at is null for update of p`,
        [id],
      );
      const row = project.rows[0];
      if (!row) return 'missing' as const;
      if (row.archive_requested_at) return 'in-progress' as const;
      const openCheckout = await client.query(
        `select 1
           from public.asaas_checkout_sessions cs
           join public.project_subscriptions ps on ps.id = cs.subscription_id
          where cs.project_id = $1
            and (cs.status in ('queued','active','uncertain')
              or (cs.status = 'paid' and ps.asaas_subscription_id is null))
          union all
         select 1
           from public.project_payment_checkout_sessions pcs
           join public.project_payments pp on pp.id = pcs.project_payment_id
          where pp.project_id = $1 and pcs.status in ('queued','active','uncertain')
          limit 1`,
        [id],
      );
      if (openCheckout.rows[0]) return 'checkout-open' as const;
      const hasLiveSubscription = Boolean(
        row.subscription_id && (row.asaas_subscription_id || row.app_managed)
        && !['inactive', 'cancelled'].includes(row.subscription_status ?? ''),
      );
      const action = parsed.data.subscriptionAction;
      if (hasLiveSubscription && !action) return 'action-required' as const;
      if (hasLiveSubscription && action === 'keep') return 'keep-not-allowed' as const;
      if (hasLiveSubscription && action !== 'keep' && !hasAsaas) return 'asaas' as const;
      const batch = await client.query(
        `select 1 from public.client_billing_batch_items bi
         join public.client_billing_batches b on b.id = bi.batch_id
         where bi.project_id = $1 and bi.status = 'active'
           and b.status not in ('cancelled','paid') limit 1`, [id]);
      if (batch.rows[0]) return 'batch-open' as const;
      const activeReceipt = await client.query(
        `select 1 from public.payment_receipt_intents
          where project_id = $1 and status in ('pending','submitted','uncertain') limit 1`,
        [id],
      );
      if (activeReceipt.rows[0]) return 'receipt-in-progress' as const;

      const openCharges = await client.query<{ id: string }>(
        `select id from public.project_payments
          where project_id = $1 and status = 'pending'
            and asaas_payment_id is not null and sync_status <> 'local'
          order by position for update`,
        [id],
      );
      if (openCharges.rows.length > 0 && !hasAsaas) return 'asaas' as const;
      const openMonthlyCharges = await client.query<{ id: string }>(
        `select id from public.subscription_payments
          where project_id = $1 and asaas_payment_id is not null
            and status in ('pending','overdue','failed')
          order by due_date, id for update`,
        [id],
      );
      if (openMonthlyCharges.rows.length > 0 && !hasAsaas) return 'asaas' as const;
      await client.query(
        `update public.projects
            set archive_requested_at = now(), archive_requested_by = $2,
                archive_reason = $3, archive_subscription_action = $4,
                financial_cleanup_status = 'pending', financial_cleanup_error = null
          where id = $1`,
        [id, req.userId, parsed.data.reason ?? null, action ?? null],
      );

      let queuedCharges = 0;
      for (const charge of openCharges.rows) {
        const queued = await queueProjectPaymentOperation(
          client, id, charge.id, 'cancel_project_charge', {},
          parsed.data.reason ?? 'Arquivamento do projeto',
        );
        if (!queued) continue;
        queuedCharges += 1;
        await client.query(
          `update public.project_payments
              set sync_status = 'queued', sync_error = null where id = $1`,
          [charge.id],
        );
      }
      const localOpen = await client.query(
        `update public.project_payments set status = 'cancelled'
          where project_id = $1 and status = 'pending' and asaas_payment_id is null`,
        [id],
      );
      const cancelledLocally = localOpen.rowCount ?? 0;
      let queuedMonthlyCharges = 0;
      // Cancelar a assinatura já encerra as cobranças abertas no mesmo worker.
      // Ao pausar (ou ao arquivar uma assinatura já inativa), cada cobrança
      // emitida precisa de seu próprio cancelamento exato.
      if (action !== 'cancel') for (const charge of openMonthlyCharges.rows) {
        const queued = await queueSubscriptionPaymentOperation(
          client, id, charge.id, 'cancel_subscription_payment', {},
          parsed.data.reason ?? 'Arquivamento do projeto',
        );
        if (queued) queuedMonthlyCharges += 1;
      }
      let subscriptionQueued = false;
      if (hasLiveSubscription && action !== 'keep') {
        if (row.app_managed) {
          await client.query(
            `update public.project_subscriptions set status = $2,
                    paused_at = case when $2 = 'inactive' then now() else paused_at end,
                    cancelled_at = case when $2 = 'cancelled' then now() else cancelled_at end
              where id = $1`, [row.subscription_id, action === 'pause' ? 'inactive' : 'cancelled']);
          await client.query('update public.projects set subscription_active = false where id = $1', [id]);
        } else subscriptionQueued = await queueSubscriptionOperation(
          client, id, row.subscription_id!,
          action === 'pause' ? 'pause_subscription' : 'cancel_subscription', {},
          parsed.data.reason ?? 'Arquivamento do projeto',
        );
      }
      if (row.subscription_id && row.hosting_status && row.hosting_status !== 'legacy'
          && !row.asaas_subscription_id) {
        await client.query(
          `update public.project_subscriptions
              set status = 'cancelled', hosting_status = 'cancelled', cancelled_at = now()
            where id = $1`,
          [row.subscription_id],
        );
      }
      await client.query(
        `insert into public.project_activity (project_id, actor_id, action, metadata)
         values ($1,$2,'cobrancas_encerradas_por_arquivamento',$3::jsonb)`,
        [id, req.userId, JSON.stringify({
          requestedAtProvider: queuedCharges, cancelledLocally,
          requestedMonthlyAtProvider: action === 'cancel'
            ? openMonthlyCharges.rows.length : queuedMonthlyCharges,
          subscriptionAction: action ?? null, reason: parsed.data.reason ?? null,
          status: 'pending',
        })],
      );
      return {
        queued: queuedCharges > 0 || queuedMonthlyCharges > 0 || subscriptionQueued,
        queuedCharges, queuedMonthlyCharges, cancelledLocally,
      };
    });
    if (result === 'missing') return reply.code(404).send({ error: 'projeto-inexistente' });
    if (result === 'in-progress') return reply.code(409).send({ error: 'arquivamento-em-andamento' });
    if (result === 'action-required') return reply.code(409).send({
      error: 'acao-da-assinatura-obrigatoria',
      message: 'Escolha se a assinatura deve continuar, ser pausada ou ser cancelada.',
    });
    if (result === 'keep-not-allowed') return reply.code(409).send({
      error: 'assinatura-ativa-impede-arquivamento',
      message: 'Finalize o projeto para manter a mensalidade ativa. Para arquivar, pause ou cancele a assinatura.',
    });
    if (result === 'receipt-in-progress') return reply.code(409).send({
      error: 'baixa-manual-em-andamento',
      message: 'Aguarde a confirmação ou revisão da baixa manual antes de arquivar.',
    });
    if (result === 'batch-open') return reply.code(409).send({
      error: 'cobranca-consolidada-em-aberto',
      message: 'Resolva a cobrança consolidada em aberto antes de arquivar o projeto.',
    });
    if (result === 'checkout-open') return reply.code(409).send({
      error: 'checkout-em-aberto',
      message: 'Cancele ou aguarde expirar o Checkout em aberto antes de arquivar.',
    });
    if (result === 'asaas') return reply.code(503).send({ error: 'asaas-nao-configurado' });
    const archived = await tryFinalizePendingArchive(id);
    if (result.queued) financeWorker.kick();
    return reply.send({
      ok: true, archived, cleanupPending: !archived,
      queuedCharges: result.queuedCharges, cancelledLocally: result.cancelledLocally,
      queuedMonthlyCharges: result.queuedMonthlyCharges,
    });
  });

  app.post('/projects/:id/finalize', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = projectLifecycleSchema.safeParse(req.body ?? {});
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const result = await withActor(req.userId!, async (client) => {
      const found = await client.query<{
        subscription_id: string | null; subscription_status: string | null;
        asaas_subscription_id: string | null;
        app_managed: boolean | null;
        hosting_status: string | null; amount_cents: number | null;
        service_name: string | null;
        finalized_at: string | null; client_id: string | null; cpf_cnpj: string | null;
      }>(
        `select ps.id as subscription_id, ps.status as subscription_status,
                ps.asaas_subscription_id, ps.app_managed, ps.hosting_status,
                ps.amount_cents, ps.service_name, p.finalized_at, p.client_id, c.cpf_cnpj
           from public.projects p
           left join public.project_subscriptions ps on ps.project_id = p.id
           left join public.clients c on c.id = p.client_id and c.archived_at is null
          where p.id = $1 for update of p`,
        [id],
      );
      const row = found.rows[0];
      if (!row) return 'missing' as const;
      if (row.finalized_at) {
        return { queued: false, alreadyFinalized: true, checkoutIssue: null as string | null };
      }
      const deliveryFlow = Boolean(row.subscription_id
        && ['pending_delivery', 'checkout_expired', 'checkout_cancelled', 'error']
          .includes(row.hosting_status ?? ''));
      const live = Boolean(!deliveryFlow && row.subscription_id
        && (row.asaas_subscription_id || row.app_managed)
        && !['inactive', 'cancelled'].includes(row.subscription_status ?? ''));
      if (live && !parsed.data.subscriptionAction) return 'action-required' as const;
      let queued = false;
      if (live && parsed.data.subscriptionAction !== 'keep') {
        if (!hasAsaas) return 'asaas' as const;
        if (row.app_managed) {
          await client.query(
            `update public.project_subscriptions set status = $2,
                    paused_at = case when $2 = 'inactive' then now() else paused_at end,
                    cancelled_at = case when $2 = 'cancelled' then now() else cancelled_at end
              where id = $1`, [row.subscription_id,
              parsed.data.subscriptionAction === 'pause' ? 'inactive' : 'cancelled']);
          await client.query('update public.projects set subscription_active = false where id = $1', [id]);
        } else queued = await queueSubscriptionOperation(
          client, id, row.subscription_id!,
          parsed.data.subscriptionAction === 'pause' ? 'pause_subscription' : 'cancel_subscription',
          {}, parsed.data.reason ?? 'Finalização do projeto',
        );
      }
      const delivered = await client.query<{ delivery_date: string }>(
        `update public.projects set finalized_at = now() where id = $1
         returning timezone('America/Sao_Paulo', finalized_at)::date::text as delivery_date`,
        [id],
      );
      const deliveryDate = delivered.rows[0]!.delivery_date;
      let checkoutIssue: string | null = null;
      let checkoutSessionId: string | null = null;
      if (deliveryFlow && row.subscription_id && row.amount_cents) {
        const deliveryEligibilityDate = firstHostingDueDate(deliveryDate);
        const recurringConfig = row.client_id ? await client.query<{ due_day: number }>(
          `select due_day from public.client_recurring_billing_settings
            where client_id = $1 and billing_type = 'CREDIT_CARD'`, [row.client_id],
        ) : { rows: [] as Array<{ due_day: number }> };
        const centralDueDay = recurringConfig.rows[0]?.due_day ?? null;
        const firstDueDate = centralDueDay
          ? centralDueOnOrAfter(centralDueDay, deliveryEligibilityDate)
          : deliveryEligibilityDate;
        await client.query(
          `update public.project_subscriptions
              set due_day = $4,
                  next_due_date = $2::date, first_due_date = $2::date,
                  delivery_triggered_at = now(), hosting_status = 'pending_delivery',
                  status = 'inactive', app_managed = false,
                  billing_type = 'CREDIT_CARD', sync_error = null
            where id = $1`,
          [row.subscription_id, firstDueDate, deliveryDate, centralDueDay ?? Number(deliveryEligibilityDate.slice(-2))],
        );
        await client.query(
          `update public.projects
              set due_day = extract(day from $2::date)::int,
                  subscription_active = false
            where id = $1`,
          [id, deliveryDate],
        );
        if (centralDueDay) {
          // Serviços cadastrados antes da entrega tornam-se elegíveis agora;
          // nunca altera itens já materializados ou cobranças históricas.
          await client.query(
            `update public.client_services
                set status = 'active', started_at = coalesce(started_at, now()),
                    due_day = $2, billing_type = 'CREDIT_CARD', next_due_date = $3::date
              where project_id = $1 and status = 'draft'
                and not exists (
                  select 1 from public.subscription_payments sp
                   where sp.client_service_id = public.client_services.id
                )`,
            [id, centralDueDay, firstDueDate],
          );
        }
        if (!row.service_name?.trim()) checkoutIssue = 'descricao-mensalidade-obrigatoria';
        else if (!hasAsaas) checkoutIssue = 'asaas-nao-configurado';
        else if (!row.client_id) checkoutIssue = 'cliente-obrigatorio';
        else if (!(row.cpf_cnpj ?? '').replace(/\D/g, '')) checkoutIssue = 'cpf-cnpj-obrigatorio';
        else {
          const checkout = await createHostingCheckoutSession(
            client, id, row.subscription_id, Number(row.amount_cents), firstDueDate, req.userId!,
          );
          checkoutSessionId = checkout.id;
          queued = checkout.queued;
        }
        await client.query(
          `insert into public.project_activity (project_id, actor_id, action, metadata)
           values ($1,$2,'projeto_entregue',$3::jsonb)`,
          [id, req.userId, JSON.stringify({
            deliveryDate, firstHostingDueDate: firstDueDate,
            checkoutSessionId, checkoutIssue,
          })],
        );
      }
      return { queued, alreadyFinalized: false, checkoutIssue, checkoutSessionId };
    });
    if (result === 'missing') return reply.code(404).send({ error: 'projeto-inexistente' });
    if (result === 'action-required') return reply.code(409).send({ error: 'acao-da-assinatura-obrigatoria' });
    if (result === 'asaas') return reply.code(503).send({ error: 'asaas-nao-configurado' });
    if (result.queued) financeWorker.kick();
    return reply.send({ ok: true, ...result });
  });

  app.post('/projects/:id/hosting-checkout', adminOnly, async (req, reply) => {
    if (!hasAsaas) return reply.code(503).send({ error: 'asaas-nao-configurado' });
    const { id } = req.params as { id: string };
    const result = await withActor(req.userId!, async (client) => {
      const found = await client.query<{
        subscription_id: string | null; amount_cents: number | null;
        first_due_date: string | null; hosting_status: string | null;
        service_name: string | null;
        finalized_at: string | null; client_id: string | null; cpf_cnpj: string | null;
        today: string;
      }>(
        `select ps.id as subscription_id, ps.amount_cents, ps.first_due_date,
                ps.hosting_status, ps.service_name, p.finalized_at, p.client_id, c.cpf_cnpj,
                timezone('America/Sao_Paulo', now())::date::text as today
           from public.projects p
           left join public.project_subscriptions ps on ps.project_id = p.id
           left join public.clients c on c.id = p.client_id and c.archived_at is null
          where p.id = $1 for update of p`,
        [id],
      );
      const row = found.rows[0];
      if (!row) return 'missing' as const;
      if (!row.finalized_at) return 'not-finalized' as const;
      if (!row.subscription_id || !row.amount_cents || !row.first_due_date
          || row.hosting_status === 'legacy') return 'not-contracted' as const;
      if (!row.service_name?.trim()) return 'description-required' as const;
      if (!row.client_id) return 'client' as const;
      if (!(row.cpf_cnpj ?? '').replace(/\D/g, '')) return 'document' as const;
      if (['checkout_pending', 'checkout_uncertain', 'authorized', 'active']
        .includes(row.hosting_status ?? '')) {
        return 'already-open' as const;
      }
      const firstDueDate = row.hosting_status === 'cancelled' || row.first_due_date < row.today
        ? firstHostingDueDate(row.today)
        : row.first_due_date;
      const checkout = await createHostingCheckoutSession(
        client, id, row.subscription_id, Number(row.amount_cents),
        firstDueDate, req.userId!,
      );
      await client.query(
        `update public.project_subscriptions
            set hosting_status = 'pending_delivery', status = 'inactive',
                asaas_subscription_id = null, app_managed = false,
                first_due_date = $2::date, next_due_date = $2::date,
                due_day = extract(day from $2::date)::int,
                cancelled_at = null, contracted_at = case
                  when hosting_status = 'cancelled' then now() else contracted_at end,
                sync_error = null
          where id = $1`,
        [row.subscription_id, firstDueDate],
      );
      return checkout;
    });
    const errors: Record<string, [number, string]> = {
      missing: [404, 'projeto-inexistente'],
      'not-finalized': [409, 'projeto-ainda-nao-entregue'],
      'not-contracted': [409, 'hospedagem-nao-contratada'],
      'description-required': [409, 'descricao-mensalidade-obrigatoria'],
      client: [409, 'cliente-obrigatorio'],
      document: [409, 'cpf-cnpj-obrigatorio'],
      'already-open': [409, 'checkout-ou-hospedagem-ja-ativo'],
    };
    if (typeof result === 'string') {
      const [status, error] = errors[result] ?? [409, 'checkout-nao-pode-ser-gerado'];
      return reply.code(status).send({ error });
    }
    if (result.queued) financeWorker.kick();
    return reply.code(202).send({ queued: result.queued, checkoutSessionId: result.id });
  });

  app.post('/projects/:id/reopen', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const result = await withActor(req.userId!, async (client) => {
      const reopened = await client.query(
        `update public.projects p set finalized_at = null
          where p.id = $1
            and not exists (
              select 1 from public.project_subscriptions ps
               where ps.project_id = p.id
                 and ps.hosting_status in (
                   'checkout_pending','checkout_uncertain','authorized','active'
                 )
            )
            and not exists (
              select 1
                from public.asaas_checkout_sessions cs
                join public.project_subscriptions ps on ps.id = cs.subscription_id
               where cs.project_id = p.id
                 and (cs.status in ('queued','active','uncertain')
                   or (cs.status = 'paid' and ps.asaas_subscription_id is null))
            )
          returning id`, [id],
      );
      if (!reopened.rows[0]) return reopened;
      await client.query(
        `update public.project_subscriptions
            set hosting_status = 'pending_delivery', delivery_triggered_at = null,
                first_due_date = null, status = 'inactive', sync_error = null
          where project_id = $1
            and hosting_status in ('checkout_expired','checkout_cancelled','error')`,
        [id],
      );
      return reopened;
    });
    if (!result.rows[0]) {
      const exists = await getPool().query('select 1 from public.projects where id = $1', [id]);
      return exists.rows[0]
        ? reply.code(409).send({ error: 'checkout-de-hospedagem-impede-reabertura' })
        : reply.code(404).send({ error: 'projeto-inexistente' });
    }
    return reply.send({ ok: true });
  });

  app.post('/projects/:id/restore', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const result = await withActor(req.userId!, (client) => client.query(
      `update public.projects
          set archived_at = null,
              archive_requested_at = null,
              archive_requested_by = null,
              archive_reason = null,
              archive_subscription_action = null,
              financial_cleanup_status = 'none',
              financial_cleanup_error = null
        where id = $1 and archived_at is not null
        returning id`,
      [id],
    ));
    if (!result.rows[0]) return reply.code(404).send({ error: 'projeto-inexistente' });
    return reply.send({ ok: true });
  });

  // ---- Responsáveis (admin) -----------------------------------------------
  app.post('/projects/:id/assignees', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z.object({ userId: z.string().uuid() }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid-body' });
    try {
      await withActor(req.userId!, (client) =>
        client.query(
          `insert into public.project_assignees (project_id, user_id, assigned_by)
           values ($1, $2, $3) on conflict do nothing`,
          [id, body.data.userId, req.userId],
        ),
      );
      return reply.code(201).send({ ok: true });
    } catch (err) {
      return sendDbError(err, reply);
    }
  });

  app.delete(
    '/projects/:id/assignees/:userId',
    adminOnly,
    async (req, reply) => {
      const { id, userId } = req.params as { id: string; userId: string };
      await withActor(req.userId!, (client) =>
        client.query('delete from public.project_assignees where project_id = $1 and user_id = $2', [
          id,
          userId,
        ]),
      );
      return reply.send({ ok: true });
    },
  );

  // ---- Observações ---------------------------------------------------------
  app.get('/projects/:id/notes', staffOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await canAccess(req.userId!, isAdmin(req), id)))
      return reply.code(403).send({ error: 'sem-acesso' });
    const { rows } = await getPool().query(
      `select * from public.project_notes
        where project_id = $1 and deleted_at is null order by created_at desc`,
      [id],
    );
    return reply.send({ notes: rows });
  });

  /**
   * Cria a observação e, conforme o canal, despacha no WhatsApp.
   *
   * Duas transações de propósito: a observação é gravada e COMMITADA antes de
   * qualquer chamada de rede. Se a Evolution cair (ou o processo morrer) no meio
   * do envio, o texto que a pessoa escreveu não se perde — ela volta e vê a
   * observação registrada com a entrega marcada como falha.
   */
  app.post('/projects/:id/notes', staffOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = noteSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    if (!(await canAccess(req.userId!, isAdmin(req), id)))
      return reply.code(403).send({ error: 'sem-acesso' });

    const { body, channel, meetingAt, meetingLink } = parsed.data;
    if (channel === 'reuniao' && !meetingAt) {
      return reply.code(400).send({ error: 'reuniao-sem-horario' });
    }

    const note = await withActor(req.userId!, async (client) => {
      const { rows } = await client.query(
        `insert into public.project_notes
           (project_id, author_id, body, channel, meeting_at, meeting_link)
         values ($1, $2, $3, $4, $5, $6) returning *`,
        [id, req.userId, body, channel, meetingAt ?? null, meetingLink ?? ''],
      );
      return rows[0] as { id: string; delivery: Record<string, unknown> };
    });

    if (CHANNEL_TARGETS[channel].length === 0) return reply.code(201).send({ note });

    const { rows: projectRows } = await getPool().query<ProjectForSend>(
      'select id, name, client_name, client_phone from public.projects where id = $1',
      [id],
    );
    const project = projectRows[0];
    if (!project) return reply.code(404).send({ error: 'projeto-inexistente' });

    let delivery: DeliveryReport;
    try {
      delivery = await withActor(req.userId!, (client) =>
        sendNote(client, {
          project,
          channel,
          body,
          userId: req.userId!,
          noteId: note.id,
          authorName: req.profile?.name ?? 'TENKA',
          meeting: meetingAt ? { startsAt: new Date(meetingAt), link: meetingLink ?? '' } : null,
        }),
      );
    } catch (e) {
      // WhatsApp indisponível/desconfigurado: a observação já está salva; marca
      // TODOS os destinos do canal como não entregues.
      const error = e instanceof Error ? e.message : 'Falha ao enviar.';
      delivery = Object.fromEntries(
        CHANNEL_TARGETS[channel].map((target) => [target, { ok: false, error }]),
      );
    }

    // `delivery` é a única coluna mutável da observação — ver o trigger
    // `project_notes_no_edit` na migration 0012.
    const { rows } = await getPool().query(
      'update public.project_notes set delivery = $2::jsonb where id = $1 returning *',
      [note.id, JSON.stringify(delivery)],
    );
    return reply.code(201).send({ note: rows[0] });
  });

  /**
   * O cliente deste projeto já nos escreveu no WhatsApp?
   *
   * Serve ao aviso de contato frio nos botões de envio da observação. Devolve
   * `hasInbound:false` também quando o WhatsApp está desligado ou o projeto não
   * tem telefone — o aviso some sozinho porque, nesses casos, os botões que ele
   * qualifica já estão indisponíveis.
   */
  app.get('/projects/:id/contact-status', staffOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await canAccess(req.userId!, isAdmin(req), id)))
      return reply.code(403).send({ error: 'sem-acesso' });

    const { rows } = await getPool().query<{ client_phone: string }>(
      'select client_phone from public.projects where id = $1',
      [id],
    );
    const phone = rows[0]?.client_phone ?? '';
    if (!phone.trim()) {
      return reply.send({ hasConversation: false, hasInbound: false, conversationId: null });
    }
    return reply.send(await contactStatusForProject(id, phone));
  });

  // ---- Trilha de atividade -------------------------------------------------
  app.get('/projects/:id/activity', staffOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!(await canAccess(req.userId!, isAdmin(req), id)))
      return reply.code(403).send({ error: 'sem-acesso' });
    const limit = Math.min(Number((req.query as { limit?: string }).limit ?? 40) || 40, 200);
    const { rows } = await getPool().query(
      `select * from public.project_activity
        where project_id = $1 order by created_at desc limit $2`,
      [id, limit],
    );
    return reply.send({ activity: rows });
  });
}
