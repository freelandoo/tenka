import type { FastifyInstance } from 'fastify';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { adminOnly } from '../auth/middleware';
import { getPool, pingDb, withActor } from '../db/pool';
import { env, hasAsaas, hasDatabase } from '../env';
import { financeWorker } from '../finance/worker';
import { sendDbError } from './dbError';
import { firstHostingDueDate, followingMonthlyDueDate, nextMonthlyDueDate } from '../finance/dueDate';
import { projectPlanTotalError } from '../finance/projectPlan';
import { integratedPlanUpdates, planDiff } from '../finance/planDiff';
import {
  MAX_ASAAS_INSTALLMENTS,
  validateInstallmentGroups,
  validateNativeInstallmentSchedule,
} from '../finance/installments';
import { asaas, AsaasError } from '../finance/asaas';
import {
  blocksDirectIntegratedPaymentChange,
  blocksDirectPaidPaymentChange,
} from '../finance/projectPaymentPolicy';
import { runReconciliation } from '../finance/reconciliationRun';
import { SITE_URL } from '../store/checkout';
import { cancelPreapproval } from '../payments/mercadopago';
import {
  queueClientBillingBatchOperation,
  queueProjectCheckoutOperation,
  queueProjectPaymentOperation,
  queueSubscriptionOperation as queueOperation,
} from '../finance/queue';
import { queueAlert } from '../finance/queueHealth';
import { subscriptionChangePreview } from '../finance/subscriptionPreview';
import { asaasEventDate } from '../finance/asaasDate';
import { financeReadiness } from '../finance/readiness';
import { canTransitionClientService, type ClientServiceStatus } from '../finance/clientServiceStatus';
import {
  centralDueOnOrAfter,
  followingCentralDueDate,
  isScheduledStartWithinMonths,
  resolveRecurringBilling,
  serviceStartDueDate,
} from '../finance/clientRecurringBilling';

const subscriptionSchema = z.object({
  amountCents: z.number().int().positive(),
  dueDay: z.number().int().min(1).max(31),
  nextDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  billingType: z.enum(['UNDEFINED', 'BOLETO', 'CREDIT_CARD', 'PIX']).optional(),
  frequency: z.enum(['once', 'monthly', 'quarterly', 'semiannual', 'annual']).optional(),
  serviceName: z.string().trim().max(120).optional(),
  activate: z.boolean().default(false),
  confirmPaidCompetence: z.boolean().default(false),
  applyToCurrentPayment: z.boolean().default(false),
});

const subscriptionPreviewSchema = subscriptionSchema.pick({
  amountCents: true, dueDay: true, applyToCurrentPayment: true,
});

const serviceFrequencyEnum = z.enum(['once', 'monthly', 'quarterly', 'semiannual', 'annual']);

const clientServiceCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).default(''),
  amountCents: z.number().int().positive(),
  frequency: serviceFrequencyEnum,
  startMode: z.enum(['next', 'current', 'scheduled']).default('next'),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  activate: z.boolean().default(true),
}).superRefine((value, ctx) => {
  if (value.startMode === 'scheduled' && !value.startDate) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['startDate'], message: 'Informe a data de início.' });
  }
});

const clientServiceUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(1000).optional(),
  amountCents: z.number().int().positive().optional(),
  frequency: serviceFrequencyEnum.optional(),
  reason: z.string().trim().max(500).optional(),
});

const clientRecurringBillingSchema = z.object({
  dueDay: z.number().int().min(1).max(31),
  billingType: z.literal('CREDIT_CARD'),
});

const clientServiceTransitionSchema = z.object({
  action: z.enum(['pause', 'reactivate', 'end', 'archive']),
  reason: z.string().trim().max(500).optional(),
});

const planSchema = z.object({
  status: z.literal('active'),
  payments: z.array(z.object({
    // Ausente numa linha nova. Presente, identifica a linha a atualizar — e é
    // o que impede o salvamento de recriar a cobrança já enviada ao Asaas.
    id: z.string().uuid().optional(),
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(1000).default(''),
    amountCents: z.number().int().positive(),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
    kind: z.enum(['stage', 'installment']).default('stage'),
    installmentGroupId: z.string().uuid().nullable().default(null),
    installmentNumber: z.number().int().min(1).max(MAX_ASAAS_INSTALLMENTS).nullable().default(null),
    installmentCount: z.number().int().min(1).max(MAX_ASAAS_INSTALLMENTS).nullable().default(null),
    groupLabel: z.string().trim().max(120).default(''),
    paid: z.boolean().default(false),
  })).max(60),
});

// Rascunho aceita campos incompletos de proposito. Ele nao representa divida,
// nao alimenta o worker e so passa pelas regras financeiras ao ser publicado.
const paymentPlanDraftSchema = z.object({
  payments: z.array(z.object({
    id: z.string().uuid().optional(),
    name: z.string().max(120),
    description: z.string().max(1000).default(''),
    amountCents: z.number().int().nonnegative().nullable(),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
    kind: z.enum(['stage', 'installment']).default('stage'),
    installmentGroupId: z.string().uuid().nullable().default(null),
    installmentNumber: z.number().int().min(1).max(MAX_ASAAS_INSTALLMENTS).nullable().default(null),
    installmentCount: z.number().int().min(1).max(MAX_ASAAS_INSTALLMENTS).nullable().default(null),
    groupLabel: z.string().max(120).default(''),
    paid: z.boolean().default(false),
  })).max(60),
});

const paymentPatchSchema = z.object({
  status: z.enum(['draft', 'pending', 'paid', 'cancelled']).optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  notes: z.string().trim().max(2000).optional(),
  receiptUrl: z.string().trim().max(1000).optional(),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
}).refine((value) => Object.values(value).some((item) => item !== undefined), {
  message: 'nothing-to-update',
});

const defaultPaymentSchema = z.object({
  paid: z.boolean(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  generateCharge: z.boolean().default(false),
});

const projectExternalPaymentSchema = z.object({
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const consolidatedChargeSchema = z.object({
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  items: z.array(z.object({
    kind: z.enum(['subscription', 'project_payment']),
    id: z.string().uuid(),
  })).min(1).max(80),
});

const subscriptionCancelSchema = z.object({ confirmation: z.string().trim().min(1).max(200) });

const cancelChargeSchema = z.object({
  reason: z.string().trim().min(3).max(500),
  prepareCorrection: z.boolean().default(false),
});

const cancelledPaymentActionSchema = z.object({
  reason: z.string().trim().min(3).max(500),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const reconciliationSchema = z.object({
  dueDateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dueDateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).refine((value) => value.dueDateFrom <= value.dueDateTo, {
  message: 'invalid-range',
});

// Encerrar um item da fila é decisão, não limpeza: a justificativa é obrigatória.
const discardSchema = z.object({ notes: z.string().trim().min(3).max(2000) });

const historicalReviewSchema = z.object({
  classification: z.enum([
    'paid_confirmed', 'pending_confirmed', 'overdue_confirmed',
    'needs_review', 'future', 'ignore',
  ]),
  notes: z.string().trim().max(2000).optional(),
});

/**
 * Comparação do token do webhook sem vazar o ponto da divergência no tempo de
 * resposta. O tamanho ainda é observável — é o preço de `timingSafeEqual`, que
 * exige buffers do mesmo tamanho — e não ajuda quem não tem o segredo.
 */
function sameWebhookToken(received: unknown, expected: string): boolean {
  if (typeof received !== 'string' || expected === '') return false;
  const a = Buffer.from(received, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

type CurrentMonthlyPayment = {
  id: string;
  asaas_payment_id: string | null;
  status: string;
  amount_cents: number;
  due_date: string;
};

async function currentMonthlyPayment(
  client: { query: <T>(sql: string, values?: unknown[]) => Promise<{ rows: T[] }> },
  projectId: string,
): Promise<CurrentMonthlyPayment | null> {
  const result = await client.query<CurrentMonthlyPayment>(
    `select id, asaas_payment_id, status, amount_cents, due_date
       from public.subscription_payments
      where project_id = $1
        and competence = date_trunc('month', current_date)::date
      order by provider_event_at desc nulls last, updated_at desc, id desc
      limit 1`,
    [projectId],
  );
  return result.rows[0] ?? null;
}

/**
 * Saúde da fila do Asaas.
 *
 * Fica separada do overview porque tem dois consumidores com pesos diferentes:
 * o painel completo, que já carrega tudo, e o alerta no topo do Financeiro, que
 * precisa aparecer sem arrastar junto trezentas linhas de cobrança.
 */
async function financeQueueHealth() {
  const { rows } = await getPool().query<{
    stalled_operations: string; exhausted_operations: string;
    uncertain_operations: string; needs_review_events: string; stalled_events: string;
    oldest_pending_at: string | null; last_webhook_at: string | null;
  }>(
    `select
       (select count(*) from public.asaas_operations
         where status in ('pending', 'processing')
           and created_at < now() - interval '15 minutes')::text as stalled_operations,
       (select count(*) from public.asaas_operations
         where status = 'failed' and attempts >= 5)::text as exhausted_operations,
       (select count(*) from public.asaas_operations
         where status = 'uncertain')::text as uncertain_operations,
       (select count(*) from public.asaas_webhook_events
         where status = 'needs_review')::text as needs_review_events,
       (select count(*) from public.asaas_webhook_events
         where status in ('pending', 'failed')
           and received_at < now() - interval '15 minutes')::text as stalled_events,
       (select min(created_at) from public.asaas_operations
         where status in ('pending', 'processing'))::text as oldest_pending_at,
       (select max(received_at) from public.asaas_webhook_events)::text as last_webhook_at`,
  );
  const counts = {
    stalledOperations: Number(rows[0]?.stalled_operations ?? 0),
    exhaustedOperations: Number(rows[0]?.exhausted_operations ?? 0),
    uncertainOperations: Number(rows[0]?.uncertain_operations ?? 0),
    needsReviewEvents: Number(rows[0]?.needs_review_events ?? 0),
    stalledEvents: Number(rows[0]?.stalled_events ?? 0),
  };
  return {
    ...counts,
    ...queueAlert(counts),
    oldestPendingAt: rows[0]?.oldest_pending_at ?? null,
    lastWebhookAt: rows[0]?.last_webhook_at ?? null,
  };
}

type ConsolidatedChargeKind = 'subscription' | 'project_payment';

interface ConsolidatedChargeItem {
  kind: ConsolidatedChargeKind;
  id: string;
  project_id: string;
  project_name: string;
  client_name: string;
  label: string;
  amount_cents: number;
  due_date: string;
  status: string;
  source: string;
  asaas_payment_id: string | null;
  payment_url: string;
  billing_type: string;
  already_in_batch: boolean;
  is_target: boolean;
}

async function consolidatedChargeCandidates(paymentId: string, dueDate: string) {
  const target = await getPool().query<{
    id: string; project_id: string; project_name: string; client_id: string | null;
    client_name: string; cpf_cnpj: string | null; amount_cents: number;
    due_date: string | null; status: string; sync_status: string;
    asaas_payment_id: string | null; payment_url: string; billing_type: string;
    kind: 'stage' | 'installment';
    archive_requested_at: string | null; archived_at: string | null;
  }>(
    `select pp.id, pp.project_id, p.name as project_name, p.client_id,
            coalesce(c.name, p.client_name) as client_name, c.cpf_cnpj,
            pp.amount_cents, pp.due_date, pp.status, pp.sync_status,
            pp.asaas_payment_id, pp.payment_url, pp.billing_type, pp.kind,
            p.archive_requested_at, p.archived_at
       from public.project_payments pp
       join public.projects p on p.id = pp.project_id
       left join public.clients c on c.id = p.client_id and c.archived_at is null
      where pp.id = $1`,
    [paymentId],
  );
  const clicked = target.rows[0];
  if (!clicked) return 'missing' as const;
  if (clicked.archived_at || clicked.archive_requested_at) return 'archiving' as const;
  if (!clicked.client_id) return 'client' as const;
  if (clicked.kind === 'installment') return 'installment' as const;
  const items = await getPool().query<ConsolidatedChargeItem>(
    `with target_client as (
       select $1::uuid as payment_id, $2::date as due_date, $3::uuid as client_id
     ),
     subscription_items as (
       select 'subscription'::text as kind, sp.id, sp.project_id, p.name as project_name,
              coalesce(c.name, p.client_name) as client_name,
              p.name || ' - mensalidade ' || to_char(sp.competence, 'MM/YYYY') as label,
              sp.amount_cents, sp.due_date, sp.status, sp.source,
              sp.asaas_payment_id, coalesce(sp.payment_url, '') as payment_url,
              coalesce(sp.billing_type, 'UNDEFINED') as billing_type,
              -- Em cobrança consolidada ou em link do cliente aberto: não entra de novo.
              (exists (
                select 1 from public.client_billing_batch_items bi
                 where bi.subscription_payment_id = sp.id and bi.status = 'active'
              ) or exists (select 1 from public.finance_client_link_items li join public.finance_client_links cl on cl.id = li.link_id
                 where li.subscription_payment_id = sp.id and cl.status = 'open')) as already_in_batch,
              false as is_target
         from public.subscription_payments sp
         join public.projects p on p.id = sp.project_id
         join public.clients c on c.id = p.client_id and c.archived_at is null
         join target_client tc on tc.client_id = c.id
        where p.archived_at is null
          and sp.amount_cents > 0
          and sp.due_date is not null
          and sp.due_date <= tc.due_date
          and sp.status in ('pending','overdue','failed')
          and not exists (select 1 from public.finance_subscription_links l
            where l.subscription_id = sp.subscription_id and l.revoked_at is null)
     ),
     project_items as (
       select 'project_payment'::text as kind, pp.id, pp.project_id, p.name as project_name,
              coalesce(c.name, p.client_name) as client_name,
              p.name || ' - ' || pp.name as label,
              pp.amount_cents,
              coalesce(pp.due_date, tc.due_date) as due_date,
              pp.status, pp.sync_status as source, pp.asaas_payment_id,
              pp.payment_url, pp.billing_type,
              (exists (
                select 1 from public.client_billing_batch_items bi
                 where bi.project_payment_id = pp.id and bi.status = 'active'
              ) or exists (select 1 from public.finance_client_link_items li join public.finance_client_links cl on cl.id = li.link_id
                 where li.project_payment_id = pp.id and cl.status = 'open')) as already_in_batch,
              pp.id = tc.payment_id as is_target
         from public.project_payments pp
         join public.projects p on p.id = pp.project_id
         join public.clients c on c.id = p.client_id and c.archived_at is null
         join target_client tc on tc.client_id = c.id
        where p.archived_at is null
          and p.archive_requested_at is null
           and pp.kind = 'stage'
          and pp.amount_cents > 0
          and pp.status = 'pending'
          and (pp.id = tc.payment_id or pp.due_date <= tc.due_date)
     )
     select * from subscription_items
     union all
     select * from project_items
     order by is_target desc, due_date, label`,
    [paymentId, dueDate, clicked.client_id],
  );
  return { target: clicked, items: items.rows };
}

export async function financeRoutes(app: FastifyInstance): Promise<void> {
  app.get('/admin/finance/readiness', adminOnly, async (_req, reply) => reply.send(
    financeReadiness({
      databaseConfigured: hasDatabase,
      databaseReachable: await pingDb(),
      databaseTlsVerified: env.databaseSslRejectUnauthorized,
      nodeEnv: env.nodeEnv,
      asaasConfigured: hasAsaas,
      asaasEnvironment: env.asaasEnvironment,
      webhookTokenConfigured: env.asaasWebhookToken.length > 0,
      publicApiUrl: env.publicApiUrl,
      panelUrl: env.panelUrl,
      timeoutMs: env.asaasTimeoutMs,
    }),
  ));
  app.get('/admin/finance/overview', adminOnly, async (_req, reply) => {
    const [subscriptions, payments, plans, queue] = await Promise.all([
      getPool().query(
        `select ps.*, p.name as project_name, p.archived_at, p.finalized_at,
                c.id as client_id, coalesce(c.name, p.client_name) as client_name,
                c.cpf_cnpj,
                op.status as operation_status, op.last_error as operation_error
           from public.project_subscriptions ps
           join public.projects p on p.id = ps.project_id
           left join public.clients c on c.id = p.client_id
           left join lateral (
             select status, last_error from public.asaas_operations ao
              where ao.subscription_id = ps.id order by ao.created_at desc limit 1
           ) op on true
          order by (ps.status = 'error') desc, ps.next_due_date, lower(p.name)`,
      ),
      getPool().query(
        `select sp.*, p.name as project_name, coalesce(c.name, p.client_name) as client_name
           from public.subscription_payments sp
           join public.projects p on p.id = sp.project_id
           left join public.clients c on c.id = p.client_id
          order by coalesce(sp.due_date, sp.competence) desc limit 300`,
      ),
      getPool().query(
        `with listed as (
           select pp.id::text as id, pp.project_id, pp.name, pp.description,
                  pp.amount_cents, pp.due_date, pp.paid_at, pp.status::text as status,
                  pp.position, pp.notes, pp.receipt_url, p.name as project_name,
                  coalesce(c.name, p.client_name) as client_name,
                  p.value_cents as project_value_cents, false as virtual, pp.created_at,
                  pp.kind, pp.installment_group_id, pp.installment_number,
                  pp.installment_count, pp.group_label, pp.asaas_payment_id,
                  pp.external_reference, pp.payment_url, pp.bank_slip_url,
                  pp.pix_payload, pp.billing_type, pp.provider_status,
                  pp.sync_status, pp.sync_error, pp.payment_date, pp.provider_event_at,
                  exists (select 1 from public.finance_project_payment_links l
                           where l.project_payment_id = pp.id and l.revoked_at is null) as has_tenka_link,
                  exists (select 1 from public.project_payment_plan_drafts d
                           where d.project_id = p.id) as has_payment_plan_draft
             from public.project_payments pp
             join public.projects p on p.id = pp.project_id
             left join public.clients c on c.id = p.client_id
            where p.archived_at is null
           union all
           select 'virtual:' || p.id::text, p.id, 'Pagamento do projeto', '',
                  p.value_cents, null::date, null::timestamptz, 'pending',
                  0, '', '', p.name, coalesce(c.name, p.client_name),
                  p.value_cents, true, p.created_at,
                  'stage', null::uuid, null::integer, null::integer, '', null::text,
                  null::text, '', '', '', 'UNDEFINED', null::text, 'local', null::text,
                  null::date, null::timestamptz, false,
                  exists (select 1 from public.project_payment_plan_drafts d
                           where d.project_id = p.id)
             from public.projects p
             left join public.clients c on c.id = p.client_id
            where p.archived_at is null and p.value_cents > 0
              and not exists (select 1 from public.project_payments pp where pp.project_id = p.id)
         )
         select id, project_id, name, description, amount_cents, due_date, paid_at,
                status, position, notes, receipt_url, project_name, client_name,
                project_value_cents, virtual, kind, installment_group_id,
                installment_number, installment_count, group_label, asaas_payment_id,
                external_reference, payment_url, bank_slip_url, pix_payload,
                billing_type, provider_status, sync_status, sync_error,
                payment_date, provider_event_at, has_tenka_link, has_payment_plan_draft
           from listed
          order by case status when 'pending' then 0 when 'draft' then 1 when 'paid' then 2 else 3 end,
                   coalesce(due_date, created_at::date), lower(project_name)
          limit 300`,
      ),
      financeQueueHealth(),
    ]);
    return reply.send({
      configured: hasAsaas,
      environment: env.asaasEnvironment,
      subscriptions: subscriptions.rows,
      subscriptionPayments: payments.rows,
      projectPayments: plans.rows,
      queue,
    });
  });

  app.get('/admin/finance/subscription-history', adminOnly, async (req, reply) => {
    const parsed = z.object({
      competence: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
      client: z.string().trim().max(80).optional(),
      status: z.enum(['pending', 'confirmed', 'received', 'overdue', 'cancelled',
        'refunded', 'chargeback', 'failed', 'legacy_paid', 'refund_requested',
        'dunning', 'awaiting_risk_analysis']).optional(),
      page: z.coerce.number().int().min(1).max(100000).default(1),
    }).safeParse(req.query);
    if (!parsed.success) return reply.code(400).send({ error: 'filtros-invalidos' });
    const { competence, client, status, page } = parsed.data;
    const values = [competence ? `${competence}-01` : null, client || null, status || null];
    const fromWhere = `from public.subscription_payments sp
      join public.projects p on p.id = sp.project_id
      left join public.clients c on c.id = p.client_id
      where ($1::date is null or sp.competence = $1::date)
        and ($2::text is null or coalesce(c.name, p.client_name) ilike '%' || $2 || '%')
        and ($3::text is null or sp.status = $3)`;
    const [total, payments] = await Promise.all([
      getPool().query<{ total: number }>(`select count(*)::int as total ${fromWhere}`, values),
      getPool().query(`select sp.*, p.name as project_name,
        coalesce(c.name, p.client_name) as client_name, p.archived_at
        ${fromWhere}
        order by sp.competence desc, sp.provider_event_at desc nulls last,
          sp.updated_at desc, sp.id desc
        limit 50 offset $4`, [...values, (page - 1) * 50]),
    ]);
    return reply.send({ payments: payments.rows, total: total.rows[0]?.total ?? 0, page, pageSize: 50 });
  });

  app.get('/admin/finance/queue', adminOnly, async (_req, reply) =>
    reply.send({ queue: await financeQueueHealth() }));

  app.get('/admin/finance/reconciliation/latest', adminOnly, async (_req, reply) => {
    const { rows } = await getPool().query(
      `select * from public.finance_reconciliation_snapshot
        where ran_at = (select max(ran_at) from public.finance_reconciliation_snapshot)
        order by (divergence = 'none'), kind, asaas_payment_id`,
    );
    const shaped = rows.map((row) => ({
      kind: row.kind, projectId: row.project_id, asaasPaymentId: row.asaas_payment_id,
      localStatus: row.local_status, providerStatus: row.provider_status,
      localAmountCents: row.local_amount_cents,
      providerAmountCents: row.provider_amount_cents,
      divergence: row.divergence, details: row.details,
    }));
    const divergences = shaped.filter((row) => row.divergence !== 'none').length;
    return reply.send({
      rows: shaped, ranAt: rows[0]?.ran_at ?? null, total: shaped.length,
      divergences, reconciled: shaped.length - divergences,
    });
  });

  app.post('/admin/finance/reconciliation', adminOnly, async (req, reply) => {
    if (!hasAsaas) return reply.code(503).send({ error: 'asaas-nao-configurado' });
    const parsed = reconciliationSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    try {
      const summary = await runReconciliation(
        parsed.data.dueDateFrom, parsed.data.dueDateTo, req.userId!,
      );
      return reply.send(summary);
    } catch (error) {
      if (error instanceof AsaasError) return reply.code(502).send({ error: error.message });
      return sendDbError(error, reply);
    }
  });

  app.get('/projects/:id/finance', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const [project, subscription, payments, monthly, planDraft, hostingCheckout, subscriptionLink, storeSubscriptions] = await Promise.all([
      getPool().query(
        `select p.*, c.cpf_cnpj, c.asaas_customer_id
           from public.projects p left join public.clients c on c.id = p.client_id
          where p.id = $1`, [id]),
      getPool().query(
        `select ps.*, op.status as operation_status, op.last_error as operation_error
           from public.project_subscriptions ps
           left join lateral (
             select status, last_error from public.asaas_operations ao
              where ao.subscription_id = ps.id order by ao.created_at desc limit 1
           ) op on true
          where ps.project_id = $1`, [id]),
      getPool().query('select * from public.project_payments where project_id = $1 order by position', [id]),
      getPool().query(
        `select * from public.subscription_payments
          where project_id = $1 order by competence desc limit 36`, [id]),
      getPool().query<{ payments: unknown[]; updated_at: string }>(
        `select payments, updated_at from public.project_payment_plan_drafts
          where project_id = $1`, [id]),
      getPool().query(
        `select * from public.asaas_checkout_sessions
          where project_id = $1 and purpose = 'hosting'
          order by created_at desc limit 1`, [id]),
      getPool().query(
        `select l.token, l.method, l.checkout_state, l.first_due_date::text,
                l.mp_preapproval_id, l.description, l.allowed_method, l.method_change_pending,
                mc.last_error as method_change_error
           from public.finance_subscription_links l
           join public.project_subscriptions ps on ps.id = l.subscription_id
           left join public.finance_subscription_method_changes mc on mc.old_link_id = l.id
          where ps.project_id = $1 and l.revoked_at is null limit 1`, [id]),
      getPool().query(
        `select sc.id, sc.project_id, sc.description, sc.amount_cents
           from public.store_charges sc
           join public.store_orders o on o.id = sc.order_id
           join public.projects p on p.id = $1
          where sc.kind = 'subscription' and sc.status = 'paid'
            and coalesce(sc.subscription_status, '') <> 'cancelled'
            and (sc.project_id = p.id or (sc.project_id is null and
              coalesce(o.client_id, (select id from public.clients buyer
                where lower(buyer.email) = lower(o.customer_email)
                  and buyer.archived_at is null)) = p.client_id))
          order by sc.created_at desc limit 20`, [id]),
    ]);
    if (!project.rows[0]) return reply.code(404).send({ error: 'projeto-inexistente' });
    return reply.send({
      configured: hasAsaas,
      environment: env.asaasEnvironment,
      project: project.rows[0],
      subscription: subscription.rows[0] ?? null,
      projectPayments: payments.rows,
      subscriptionPayments: monthly.rows,
      hostingCheckout: hostingCheckout.rows[0] ?? null,
      subscriptionLink: subscriptionLink.rows[0]
        ? { ...subscriptionLink.rows[0], url: `${SITE_URL}/mensalidade/${subscriptionLink.rows[0].token}` }
        : null,
      storeSubscriptions: storeSubscriptions.rows,
      paymentPlanDraft: planDraft.rows[0]
        ? { payments: planDraft.rows[0].payments, updatedAt: planDraft.rows[0].updated_at }
        : null,
    });
  });

  app.get('/admin/finance/review', adminOnly, async (_req, reply) => {
    const [items, summary] = await Promise.all([
      getPool().query(
        `select r.*, p.name as project_name, pp.name as payment_name
           from public.finance_migration_review r
           join public.projects p on p.id = r.project_id
           left join public.project_payments pp on pp.id = r.project_payment_id
          where r.classification = 'needs_review'
          order by r.competence, lower(p.name), r.created_at
          limit 300`,
      ),
      getPool().query<{ classification: string; total: string }>(
        `select classification, count(*)::text as total
           from public.finance_migration_review group by classification`,
      ),
    ]);
    return reply.send({
      items: items.rows,
      summary: Object.fromEntries(summary.rows.map((row) => [row.classification, Number(row.total)])),
    });
  });

  app.patch('/admin/finance/review/:id', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = historicalReviewSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const result = await withActor(req.userId!, (client) => client.query(
      `update public.finance_migration_review
          set classification = $2, notes = coalesce($3, notes),
              reviewed_by = $4, reviewed_at = now()
        where id = $1 returning *`,
      [id, parsed.data.classification, parsed.data.notes ?? null, req.userId],
    ));
    if (!result.rows[0]) return reply.code(404).send({ error: 'revisao-inexistente' });
    return reply.send({ item: result.rows[0] });
  });

  /**
   * Fila de atenção: o que parou e precisa de gente.
   *
   * O overview já contava esses casos, mas contar não resolve — um webhook em
   * `needs_review` nunca mais era reprocessado e uma operação que gastou as
   * cinco tentativas ficava acesa no alerta para sempre. Aqui eles aparecem
   * com o erro que os travou e com as duas saídas possíveis: tentar de novo ou
   * encerrar com uma justificativa registrada.
   */
  app.get('/admin/finance/queue/attention', adminOnly, async (_req, reply) => {
    const [events, operations] = await Promise.all([
      getPool().query(
        `select id, provider_event_id, event_type, status, attempts, last_error,
                received_at, event_at, payment_id, subscription_id,
                payload -> 'payment' ->> 'value' as payment_value,
                payload -> 'payment' ->> 'externalReference' as external_reference
           from public.asaas_webhook_events
          where status = 'needs_review'
          order by received_at desc limit 100`,
      ),
      getPool().query(
        `select ao.id, ao.kind, ao.status, ao.attempts, ao.last_error, ao.created_at,
                ao.project_id, ao.project_payment_id, ao.subscription_id,
                p.name as project_name, pp.name as payment_name
           from public.asaas_operations ao
           join public.projects p on p.id = ao.project_id
           left join public.project_payments pp on pp.id = ao.project_payment_id
          where ao.status = 'uncertain'
             or (ao.status = 'failed' and ao.attempts >= 5)
          order by ao.created_at desc limit 100`,
      ),
    ]);
    return reply.send({ events: events.rows, operations: operations.rows });
  });

  app.post('/admin/finance/webhook-events/:id/retry', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    // As tentativas voltam a zero: o motivo da falha costuma ser externo (o
    // alvo ainda não existia) e já foi resolvido antes de alguém clicar aqui.
    const result = await withActor(req.userId!, (client) => client.query(
      `update public.asaas_webhook_events
          set status = 'pending', attempts = 0, run_after = now(), last_error = null,
              reviewed_by = $2, reviewed_at = now()
        where id = $1 and status in ('needs_review', 'failed', 'discarded')
        returning id`,
      [id, req.userId],
    ));
    if (!result.rows[0]) return reply.code(404).send({ error: 'evento-inexistente' });
    financeWorker.kick();
    return reply.code(202).send({ queued: true });
  });

  app.post('/admin/finance/webhook-events/:id/discard', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = discardSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const result = await withActor(req.userId!, (client) => client.query(
      `update public.asaas_webhook_events
          set status = 'discarded', reviewed_by = $2, reviewed_at = now(), review_notes = $3
        where id = $1 and status in ('needs_review', 'failed')
        returning id`,
      [id, req.userId, parsed.data.notes],
    ));
    if (!result.rows[0]) return reply.code(404).send({ error: 'evento-inexistente' });
    return reply.send({ discarded: true });
  });

  app.post('/admin/finance/operations/:id/retry', adminOnly, async (req, reply) => {
    if (!hasAsaas) return reply.code(503).send({ error: 'asaas-nao-configurado' });
    const { id } = req.params as { id: string };
    const result = await withActor(req.userId!, async (client) => {
      const { rows } = await client.query<{
        id: string; project_payment_id: string | null; subscription_id: string | null;
        checkout_session_id: string | null; kind: string; request_payload: Record<string, unknown>;
      }>(
        `update public.asaas_operations
            set status = 'pending', attempts = 0, run_after = now(), last_error = null,
                reviewed_by = $2, reviewed_at = now()
          where id = $1 and (status = 'uncertain' or status = 'failed' or status = 'discarded')
            and not (kind = 'create_client_billing_batch' and status = 'uncertain'
                     and last_error is null and updated_at > now() - interval '5 minutes')
            and not (kind in ('create_hosting_checkout','create_project_checkout')
                     and status in ('uncertain','discarded'))
          returning id, project_payment_id, subscription_id, checkout_session_id,
                    kind, request_payload`,
        [id, req.userId],
      );
      const row = rows[0];
      if (!row) return null;
      // A linha ficou marcada como falha na tela. Se a operação voltou para a
      // fila, o estado visível precisa voltar junto.
      if (row.project_payment_id) {
        await client.query(
          `update public.project_payments
              set sync_status = 'queued', sync_error = null where id = $1`,
          [row.project_payment_id],
        );
        if (row.kind === 'create_project_checkout') {
          const sessionId = typeof row.request_payload.checkoutSessionId === 'string'
            ? row.request_payload.checkoutSessionId : null;
          if (sessionId) await client.query(
            `update public.project_payment_checkout_sessions
                set status = 'queued', sync_error = null
              where id = $1 and status = 'failed'`,
            [sessionId],
          );
        }
      } else if (row.subscription_id) {
        await client.query(
          `update public.project_subscriptions set sync_error = null where id = $1`,
          [row.subscription_id],
        );
      } else if (row.checkout_session_id) {
        await client.query(
          `update public.asaas_checkout_sessions
              set status = 'queued', sync_error = null where id = $1 and status = 'failed'`,
          [row.checkout_session_id],
        );
        await client.query(
          `update public.project_subscriptions ps
              set hosting_status = 'pending_delivery', sync_error = null
             from public.asaas_checkout_sessions cs
            where cs.id = $1 and ps.id = cs.subscription_id`,
          [row.checkout_session_id],
        );
      }
      return row;
    });
    if (!result) return reply.code(404).send({ error: 'operacao-inexistente' });
    financeWorker.kick();
    return reply.code(202).send({ queued: true });
  });

  app.post('/admin/finance/operations/:id/discard', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = discardSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const result = await withActor(req.userId!, async (client) => {
      const current = await client.query<{ kind: string; status: string }>(
        'select kind, status from public.asaas_operations where id = $1 for update',
        [id],
      );
      const currentOperation = current.rows[0];
      if (currentOperation
          && ['create_hosting_checkout', 'create_project_checkout'].includes(currentOperation.kind)
          && currentOperation.status === 'uncertain') {
        return 'unsafe-checkout' as const;
      }
      const discarded = await client.query<{ id: string; checkout_session_id: string | null }>(
        `update public.asaas_operations
          set status = 'discarded', reviewed_by = $2, reviewed_at = now(), review_notes = $3
        where id = $1 and (status = 'uncertain' or status = 'failed')
          and not (kind = 'create_client_billing_batch' and status = 'uncertain'
                   and last_error is null and updated_at > now() - interval '5 minutes')
        returning id, checkout_session_id`,
        [id, req.userId, parsed.data.notes],
      );
      const row = discarded.rows[0];
      if (row?.checkout_session_id) {
        await client.query(
          `update public.asaas_checkout_sessions
              set status = 'failed', sync_error = 'Operação encerrada para revisão manual.'
            where id = $1 and status = 'queued'`,
          [row.checkout_session_id],
        );
        await client.query(
          `update public.project_subscriptions ps
              set hosting_status = 'error', sync_error = 'Checkout requer regeneração manual.'
             from public.asaas_checkout_sessions cs
            where cs.id = $1 and ps.id = cs.subscription_id`,
          [row.checkout_session_id],
        );
      }
      return discarded;
    });
    if (result === 'unsafe-checkout') return reply.code(409).send({
      error: 'checkout-incerto-nao-pode-ser-descartado',
      message: 'Aguarde o Webhook identificar o Checkout e cancele-o antes de gerar outra tentativa.',
    });
    if (!result.rows[0]) return reply.code(404).send({ error: 'operacao-inexistente' });
    return reply.send({ discarded: true });
  });

  app.post('/projects/:id/hosting-checkout/cancel', adminOnly, async (req, reply) => {
    if (!hasAsaas) return reply.code(503).send({ error: 'asaas-nao-configurado' });
    const { id } = req.params as { id: string };
    const parsed = cancelChargeSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'motivo-obrigatorio' });
    const checkout = await getPool().query<{
      id: string; subscription_id: string; asaas_checkout_id: string | null; status: string;
    }>(
      `select id, subscription_id, asaas_checkout_id, status
         from public.asaas_checkout_sessions
        where project_id = $1 and status in ('queued','active','uncertain')
        order by created_at desc limit 1`,
      [id],
    );
    const row = checkout.rows[0];
    if (!row) return reply.code(404).send({ error: 'checkout-aberto-inexistente' });
    if (!row.asaas_checkout_id) return reply.code(409).send({
      error: 'checkout-incerto-sem-id',
      message: 'O Asaas ainda não informou o ID desta tentativa. Aguarde o Webhook antes de cancelar.',
    });

    await asaas.cancelCheckout(row.asaas_checkout_id);
    await withActor(req.userId!, async (client) => {
      await client.query(
        `update public.asaas_checkout_sessions
            set status = 'cancelled', sync_error = null, provider_event_at = now()
          where id = $1 and status in ('queued','active','uncertain')`,
        [row.id],
      );
      await client.query(
        `update public.project_subscriptions
            set hosting_status = case when hosting_status = 'active'
              then hosting_status else 'checkout_cancelled' end,
                sync_error = null
          where id = $1`,
        [row.subscription_id],
      );
      await client.query(
        `update public.asaas_operations
            set status = 'discarded', reviewed_by = $2, reviewed_at = now(),
                review_notes = $3, last_error = null
          where checkout_session_id = $1 and kind = 'create_hosting_checkout'
            and status in ('pending','processing','failed','uncertain')`,
        [row.id, req.userId, parsed.data.reason],
      );
      await client.query(
        `insert into public.project_activity (project_id, actor_id, action, metadata)
         values ($1,$2,'checkout_hospedagem_evento',$3::jsonb)`,
        [id, req.userId, JSON.stringify({
          eventType: 'CHECKOUT_CANCEL_REQUESTED',
          asaasCheckoutId: row.asaas_checkout_id,
          reason: parsed.data.reason,
        })],
      );
    });
    return reply.send({ cancelled: true });
  });

  app.put('/projects/:id/payment-plan/draft', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = paymentPlanDraftSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    try {
      const draft = await withActor(req.userId!, async (client) => {
        const result = await client.query<{ updated_at: string }>(
          `insert into public.project_payment_plan_drafts
             (project_id, payments, updated_by)
           select p.id, $2::jsonb, $3
             from public.projects p
            where p.id = $1 and p.archived_at is null
           on conflict (project_id) do update
             set payments = excluded.payments, updated_by = excluded.updated_by
           returning updated_at`,
          [id, JSON.stringify(parsed.data.payments), req.userId],
        );
        return result.rows[0] ?? null;
      });
      if (!draft) return reply.code(404).send({ error: 'projeto-inexistente' });
      return reply.send({ saved: true, updatedAt: draft.updated_at });
    } catch (error) {
      return sendDbError(error, reply);
    }
  });

  app.post('/projects/:id/subscription/preview', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = subscriptionPreviewSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const [subscription, current] = await Promise.all([
      getPool().query<{ next_due_date: string }>(
        'select next_due_date from public.project_subscriptions where project_id = $1', [id]),
      currentMonthlyPayment(getPool(), id),
    ]);
    if (!subscription.rows[0]) return reply.code(404).send({ error: 'assinatura-inexistente' });
    return reply.send(subscriptionChangePreview(parsed.data, current ? {
      id: current.id, asaasPaymentId: current.asaas_payment_id, status: current.status,
      amountCents: current.amount_cents, dueDate: current.due_date,
    } : null, subscription.rows[0].next_due_date));
  });

  app.put('/projects/:id/subscription', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = subscriptionSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    if (parsed.data.activate && !hasAsaas) {
      return reply.code(503).send({ error: 'asaas-nao-configurado' });
    }
    try {
      const providerSubscription = parsed.data.activate
        ? await asaas.findSubscription(`project-subscription:${id}`)
        : null;
      const result = await withActor(req.userId!, async (client) => {
        const locked = await client.query<{ id: string; client_id: string | null; cpf_cnpj: string | null }>(
          `select p.id, p.client_id, c.cpf_cnpj from public.projects p
             left join public.clients c on c.id = p.client_id
            where p.id = $1 and p.archived_at is null and p.archive_requested_at is null
            for update of p`, [id]);
        if (!locked.rows[0]) return null;
        if (parsed.data.activate) {
          const storeContract = await client.query<{ project_id: string | null }>(
            `select sc.project_id from public.store_charges sc
               join public.store_orders o on o.id = sc.order_id
              where sc.kind = 'subscription' and sc.status = 'paid'
                and coalesce(sc.subscription_status, '') <> 'cancelled'
                and (sc.project_id = $1 or (sc.project_id is null and
                  coalesce(o.client_id, (select id from public.clients buyer
                    where lower(buyer.email) = lower(o.customer_email)
                      and buyer.archived_at is null)) = $2))
              limit 1`, [id, locked.rows[0].client_id]);
          if (storeContract.rows[0]) return storeContract.rows[0].project_id
            ? 'store-contract' as const : 'store-unlinked' as const;
        }
        if (parsed.data.activate && !locked.rows[0].client_id) return 'client-required' as const;
        if (parsed.data.activate && !locked.rows[0].cpf_cnpj?.replace(/\D/g, '')) {
          return 'document-required' as const;
        }
        const previousResult = await client.query<{
          id: string;
          amount_cents: number; due_day: number; next_due_date: string;
          billing_type: string; status: string; asaas_subscription_id: string | null;
          app_managed: boolean; hosting_status: string; delivery_triggered_at: string | null;
          service_name: string;
        }>('select * from public.project_subscriptions where project_id = $1 for update', [id]);
        const previous = previousResult.rows[0] ?? null;
        if (previous) {
          const link = await client.query(
            `select 1 from public.finance_subscription_links
              where subscription_id = $1 and revoked_at is null limit 1`, [previous.id]);
          if (link.rows[0]) return 'tenka-link-active' as const;
        }
        if (parsed.data.activate && !(parsed.data.serviceName ?? previous?.service_name)?.trim()) {
          return 'description-required' as const;
        }
        if (previous && previous.hosting_status !== 'legacy') {
          if (previous.delivery_triggered_at) return 'hosting-delivery-locked' as const;
          if (parsed.data.activate) return 'hosting-activates-on-delivery' as const;
          await client.query(
            `update public.project_subscriptions
                set amount_cents = $2, due_day = $3,
                    service_name = coalesce($4, service_name),
                    status = case when tracking_only and status = 'active' then status else 'inactive' end,
                    -- Em acompanhamento e ativa: mudar o valor não desliga a cobrança dos próximos meses.
                    hosting_status = case when tracking_only and status = 'active' then hosting_status else 'pending_delivery' end,
                    cancelled_at = null, sync_error = null
              where project_id = $1`,
            [id, parsed.data.amountCents, parsed.data.dueDay, parsed.data.serviceName ?? null],
          );
          await client.query(
            `update public.projects
                set monthly_fee_cents = $2, due_day = $3,
                    subscription_active = exists (select 1 from public.project_subscriptions ps
                      where ps.project_id = $1 and ps.tracking_only and ps.status = 'active')
              where id = $1`,
            [id, parsed.data.amountCents, parsed.data.dueDay],
          );
          await client.query(
            `insert into public.project_activity (project_id, actor_id, action, metadata)
             values ($1,$2,'hospedagem_contratada',$3::jsonb)`,
            [id, req.userId, JSON.stringify({
              event: 'updated_before_delivery',
              previousAmountCents: previous.amount_cents,
              amountCents: parsed.data.amountCents,
            })],
          );
          return { id: previous.id };
        }
        const currentPayment = await currentMonthlyPayment(client, id);
        const preview = subscriptionChangePreview(parsed.data, currentPayment ? {
          id: currentPayment.id,
          asaasPaymentId: currentPayment.asaas_payment_id,
          status: currentPayment.status,
          amountCents: currentPayment.amount_cents,
          dueDate: currentPayment.due_date,
        } : null, previous?.next_due_date);
        if (parsed.data.applyToCurrentPayment && preview.current?.willChange && !preview.current.editable) {
          return 'current-payment-not-synced' as const;
        }
        const isStartingCycle = parsed.data.activate && previous?.status !== 'active';
        let nextDueDate = parsed.data.nextDueDate
          ?? (isStartingCycle ? nextMonthlyDueDate(parsed.data.dueDay) : preview.next.dueDate);
        if (isStartingCycle) {
          const today = await client.query<{ day: string }>(
            "select timezone('America/Sao_Paulo', now())::date as day");
          if (nextDueDate < today.rows[0]!.day) return 'past-start-date' as const;
          const settled = await client.query<{ status: string }>(
            `select status from public.subscription_payments
              where project_id = $1
                and competence = date_trunc('month', $2::date)::date
                and status in ('confirmed', 'received', 'legacy_paid')`,
            [id, nextDueDate],
          );
          // Nunca reabre nem cobra uma competência já quitada. Ao ativar no
          // próprio dia depois de uma baixa manual, a recorrência começa no mês seguinte.
          if (settled.rows.length > 0) {
            nextDueDate = followingMonthlyDueDate(nextDueDate, parsed.data.dueDay);
          }
        }
        const billingType = parsed.data.billingType ?? previous?.billing_type ?? 'UNDEFINED';
        // A referência externa é um parâmetro separado do project_id para o
        // Postgres não tentar inferir o mesmo placeholder como UUID e texto.
        const appManaged = previous?.app_managed || !previous?.asaas_subscription_id;
        if (appManaged && parsed.data.applyToCurrentPayment && preview.current?.willChange) {
          return 'current-payment-not-synced' as const;
        }
        if (parsed.data.activate && appManaged) {
          if (providerSubscription) return 'provider-subscription-exists' as const;
          const queued = await client.query(
            `select 1 from public.asaas_operations
              where project_id = $1 and kind in ('activate_subscription','reactivate_subscription')
                and (status in ('pending','processing','uncertain')
                     or (status = 'failed' and attempts < 5)) limit 1`, [id]);
          if (queued.rows[0]) return 'provider-activation-in-progress' as const;
        }
        const activationStatus = parsed.data.activate
          ? (appManaged ? 'active' : 'pending_activation') : 'inactive';
        const { rows } = await client.query<{ id: string; asaas_subscription_id: string | null }>(
          `insert into public.project_subscriptions
             (project_id, amount_cents, billing_type, due_day, next_due_date,
              status, external_reference, created_by, app_managed, first_due_date, started_at,
              frequency, service_name)
           values ($1::uuid,$2,$3,$4,$5,$6,$7,$8,$9,
                   case when $6 = 'active' then $5::date end,
                   case when $6 = 'active' then now() end,
                   coalesce($10, 'monthly'), coalesce($11, ''))
           on conflict (project_id) do update set
             amount_cents = excluded.amount_cents,
             billing_type = excluded.billing_type,
             due_day = excluded.due_day,
             next_due_date = excluded.next_due_date,
             status = case
               when $6 in ('pending_activation', 'active') then $6
               when project_subscriptions.status = 'draft' and project_subscriptions.asaas_subscription_id is null then 'inactive'
               else project_subscriptions.status end,
             app_managed = $9,
             first_due_date = case when $6 = 'active' and project_subscriptions.status <> 'active'
                                   then $5::date else project_subscriptions.first_due_date end,
             started_at = case when $6 = 'active' then coalesce(project_subscriptions.started_at, now())
                               else project_subscriptions.started_at end,
             -- Omitir a frequência num ajuste não deve resetar um serviço anual.
             frequency = coalesce($10, project_subscriptions.frequency),
             service_name = coalesce($11, project_subscriptions.service_name),
             sync_error = null
           returning id, asaas_subscription_id`,
          [id, parsed.data.amountCents, billingType, parsed.data.dueDay,
            nextDueDate, activationStatus,
            `project-subscription:${id}`, req.userId, appManaged,
            parsed.data.frequency ?? null, parsed.data.serviceName ?? null],
        );
        const subscription = rows[0];
        if (!subscription) throw new Error('Falha ao salvar a assinatura.');
        await client.query(
          `update public.projects set monthly_fee_cents = $2, due_day = $3,
                  subscription_active = case when $4 then true else subscription_active end where id = $1`,
          [id, parsed.data.amountCents, parsed.data.dueDay, parsed.data.activate && appManaged],
        );
        if (parsed.data.activate && !appManaged) {
          const kind = previous?.status === 'active' ? 'sync_subscription'
            : subscription.asaas_subscription_id ? 'reactivate_subscription' : 'activate_subscription';
          const currentChange = preview.current?.willChange ? {
            currentPaymentId: preview.current.asaasPaymentId,
            currentAmountCents: preview.current.nextAmountCents,
            currentDueDate: preview.current.nextDueDate,
          } : {};
          await queueOperation(client, id, subscription.id, kind, currentChange);
        }
        await client.query(
          `insert into public.project_activity (project_id, actor_id, action, metadata)
           values ($1,$2,'assinatura_configurada',$3::jsonb)`,
          [id, req.userId, JSON.stringify({
            activate: parsed.data.activate,
            previous: previous ? {
              amountCents: previous.amount_cents, dueDay: previous.due_day,
              nextDueDate: previous.next_due_date, billingType: previous.billing_type,
              status: previous.status,
            } : null,
            current: {
              amountCents: parsed.data.amountCents, dueDay: parsed.data.dueDay,
              nextDueDate, billingType,
              status: parsed.data.activate ? activationStatus : (previous?.status ?? 'inactive'),
            },
          })],
        );
        return subscription;
      });
      if (!result) return reply.code(404).send({ error: 'projeto-inexistente' });
      if (result === 'client-required') return reply.code(409).send({ error: 'cliente-obrigatorio-para-ativacao' });
      if (result === 'document-required') return reply.code(409).send({ error: 'cpf-cnpj-obrigatorio-para-ativacao' });
      if (result === 'description-required') return reply.code(409).send({ error: 'descricao-mensalidade-obrigatoria' });
      if (result === 'tenka-link-active') return reply.code(409).send({ error: 'link-tenka-ativo' });
      if (result === 'store-contract') return reply.code(409).send({ error: 'assinatura-da-loja-vinculada' });
      if (result === 'store-unlinked') return reply.code(409).send({ error: 'assinatura-da-loja-sem-projeto' });
      if (result === 'past-start-date') return reply.code(409).send({ error: 'vencimento-inicial-no-passado' });
      if (result === 'current-payment-not-synced') {
        return reply.code(409).send({ error: 'cobranca-atual-nao-sincronizada' });
      }
      if (result === 'provider-subscription-exists') {
        return reply.code(409).send({ error: 'assinatura-existente-no-asaas' });
      }
      if (result === 'provider-activation-in-progress') {
        return reply.code(409).send({ error: 'ativacao-asaas-em-andamento' });
      }
      if (result === 'hosting-delivery-locked') {
        return reply.code(409).send({ error: 'hospedagem-ja-entregue' });
      }
      if (result === 'hosting-activates-on-delivery') {
        return reply.code(409).send({ error: 'hospedagem-ativa-na-entrega' });
      }
      if (parsed.data.activate) financeWorker.kick();
      return reply.send({ subscriptionId: result.id, queued: parsed.data.activate });
    } catch (error) {
      return sendDbError(error, reply);
    }
  });

  for (const action of ['pause', 'reactivate', 'sync'] as const) {
    app.post(`/projects/:id/subscription/${action}`, adminOnly, async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!hasAsaas) return reply.code(503).send({ error: 'asaas-nao-configurado' });
      const kind = action === 'pause' ? 'pause_subscription'
        : action === 'reactivate' ? 'reactivate_subscription' : 'sync_subscription';
      const result = await withActor(req.userId!, async (client) => {
        const project = await client.query<{ client_id: string | null }>(
          'select client_id from public.projects where id = $1 for update', [id]);
        const { rows } = await client.query<{
          id: string; status: string; due_day: number; asaas_subscription_id: string | null;
          app_managed: boolean; service_name: string;
        }>(
          `select id, status, due_day, asaas_subscription_id, app_managed, service_name
             from public.project_subscriptions where project_id = $1 for update`, [id]);
        if (!rows[0]) return null;
        const changing = await client.query(`select 1 from public.finance_subscription_links
          where subscription_id = $1 and revoked_at is null and method_change_pending`, [rows[0].id]);
        if (changing.rows[0]) return 'method-changing' as const;
        const mpLink = await client.query(
          `select 1 from public.finance_subscription_links where subscription_id = $1
            and method = 'card' and revoked_at is null limit 1`, [rows[0].id]);
        if (mpLink.rows[0]) return 'mercadopago-managed' as const;
        if (action === 'reactivate') {
          const storeContract = await client.query<{ project_id: string | null }>(
            `select sc.project_id from public.store_charges sc
               join public.store_orders o on o.id = sc.order_id
              where sc.kind = 'subscription' and sc.status = 'paid'
                and coalesce(sc.subscription_status, '') <> 'cancelled'
                and (sc.project_id = $1 or (sc.project_id is null and
                  coalesce(o.client_id, (select id from public.clients buyer
                    where lower(buyer.email) = lower(o.customer_email)
                      and buyer.archived_at is null)) = $2))
              limit 1`, [id, project.rows[0]?.client_id ?? null]);
          if (storeContract.rows[0]) return storeContract.rows[0].project_id
            ? 'store-contract' as const : 'store-unlinked' as const;
        }
        if (action === 'reactivate' && !rows[0].service_name.trim()) return 'description-required' as const;
        if (rows[0].app_managed) {
          if (action === 'sync') return rows[0];
          const active = action === 'reactivate';
          await client.query(
            `update public.project_subscriptions set status = $2,
                    paused_at = case when $2 = 'inactive' then now() else null end,
                    next_due_date = case when $3::date is null then next_due_date else $3::date end,
                    first_due_date = case when $3::date is null then first_due_date else $3::date end,
                    sync_error = null where id = $1`,
            [rows[0].id, active ? 'active' : 'inactive',
              active ? nextMonthlyDueDate(rows[0].due_day) : null]);
          await client.query('update public.projects set subscription_active = $2 where id = $1',
            [id, active]);
          await client.query(
            `insert into public.project_activity (project_id, actor_id, action, metadata)
             values ($1,$2,'assinatura_configurada',$3::jsonb)`,
            [id, req.userId, JSON.stringify({ event: action, from: rows[0].status })]);
          return rows[0];
        }
        // Pausar e reativar operam sobre a recorrência que existe no Asaas. Depois
        // de um cancelamento definitivo não há o que reativar: é preciso ativar de
        // novo, criando outra assinatura.
        if (!rows[0].asaas_subscription_id) return 'not-synced' as const;
        await queueOperation(client, id, rows[0].id, kind);
        await client.query(
          `update public.project_subscriptions
              set status = coalesce($2, status),
                  next_due_date = case when $3::date is null then next_due_date else $3::date end,
                  sync_error = null where id = $1`,
          [rows[0].id, action === 'pause' ? null : 'pending_activation',
            action === 'reactivate' ? nextMonthlyDueDate(rows[0].due_day) : null],
        );
        await client.query(
          `insert into public.project_activity (project_id, actor_id, action, metadata)
           values ($1,$2,'assinatura_configurada',$3::jsonb)`,
          [id, req.userId, JSON.stringify({ event: action, from: rows[0].status })],
        );
        return rows[0];
      });
      if (!result) return reply.code(404).send({ error: 'assinatura-inexistente' });
      if (result === 'description-required') return reply.code(409).send({ error: 'descricao-mensalidade-obrigatoria' });
      if (result === 'mercadopago-managed') return reply.code(409).send({ error: 'assinatura-gerenciada-no-cartao' });
      if (result === 'store-contract') return reply.code(409).send({ error: 'assinatura-da-loja-vinculada' });
      if (result === 'store-unlinked') return reply.code(409).send({ error: 'assinatura-da-loja-sem-projeto' });
      if (result === 'not-synced') return reply.code(409).send({ error: 'assinatura-nao-sincronizada' });
      if (result === 'method-changing') return reply.code(409).send({ error: 'troca-exige-revisao' });
      financeWorker.kick();
      return reply.code(202).send({ queued: true });
    });
  }

  app.post('/projects/:id/subscription/cancel', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = subscriptionCancelSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const mp = await getPool().query<{ id: string; mp_preapproval_id: string | null;
      subscription_id: string; project_name: string; method_change_pending: boolean }>(
      `select l.id, l.mp_preapproval_id, l.subscription_id, p.name as project_name, l.method_change_pending
         from public.finance_subscription_links l
         join public.project_subscriptions ps on ps.id = l.subscription_id
         join public.projects p on p.id = ps.project_id
        where p.id = $1 and l.method = 'card' and l.revoked_at is null limit 1`, [id]);
    if (mp.rows[0]) {
      const link = mp.rows[0];
      if (link.method_change_pending) return reply.code(409).send({ error: 'troca-exige-revisao' });
      if (parsed.data.confirmation !== link.project_name) {
        return reply.code(409).send({ error: 'confirmacao-incorreta' });
      }
      if (!link.mp_preapproval_id) {
        return reply.code(409).send({ error: 'assinatura-mp-em-revisao' });
      }
      try {
        await cancelPreapproval(link.mp_preapproval_id);
        await withActor(req.userId!, async (db) => {
          await db.query('select id from public.projects where id = $1 for update', [id]);
          await db.query(
            `update public.finance_subscription_links set revoked_at = now()
              where id = $1 and mp_preapproval_id = $2`, [link.id, link.mp_preapproval_id]);
          await db.query(
            `update public.project_subscriptions set status = 'cancelled', cancelled_at = now(),
                hosting_status = case when hosting_status = 'legacy' then hosting_status else 'cancelled' end
              where id = $1`, [link.subscription_id]);
          await db.query('update public.projects set subscription_active = false where id = $1', [id]);
        });
        return reply.send({ queued: false, cancelled: true });
      } catch (error) {
        req.log.error({ err: error, projectId: id }, 'finance.subscription.mp_cancel_failed');
        return reply.code(502).send({ error: 'cancelamento-mp-nao-confirmado' });
      }
    }
    if (!hasAsaas) return reply.code(503).send({ error: 'asaas-nao-configurado' });
    const result = await withActor(req.userId!, async (client) => {
      await client.query('select id from public.projects where id = $1 for update', [id]);
      const subscription = await client.query<{
        id: string; status: string; asaas_subscription_id: string | null; project_name: string;
        app_managed: boolean;
      }>(
        `select ps.id, ps.status, ps.asaas_subscription_id, ps.app_managed, p.name as project_name
           from public.project_subscriptions ps join public.projects p on p.id = ps.project_id
          where ps.project_id = $1 for update of ps`,
        [id],
      );
      const row = subscription.rows[0];
      if (!row) return 'missing' as const;
      if (parsed.data.confirmation !== row.project_name) return 'confirmation' as const;
      if (row.app_managed) {
        const openBatch = await client.query(
          `select 1 from public.client_billing_batch_items bi
           join public.client_billing_batches b on b.id = bi.batch_id
           where bi.project_id = $1 and bi.kind = 'subscription' and bi.status = 'active'
             and b.status not in ('cancelled','paid') limit 1`, [id]);
        if (openBatch.rows[0]) return 'batch-open' as const;
        await client.query(
          "update public.project_subscriptions set status = 'cancelled', cancelled_at = now() where id = $1",
          [row.id]);
        await client.query('update public.projects set subscription_active = false where id = $1', [id]);
        return 'queued' as const;
      }
      if (!row.asaas_subscription_id) return 'not-synced' as const;
      if (row.status === 'cancelled') return 'cancelled' as const;
      await queueOperation(client, id, row.id, 'cancel_subscription');
      await client.query(
        `update public.project_subscriptions set sync_error = null where id = $1`, [row.id]);
      await client.query(
        `insert into public.project_activity (project_id, actor_id, action, metadata)
         values ($1,$2,'assinatura_configurada',$3::jsonb)`,
        [id, req.userId, JSON.stringify({ event: 'cancel', from: row.status })],
      );
      return 'queued' as const;
    });
    if (result === 'missing') return reply.code(404).send({ error: 'assinatura-inexistente' });
    if (result === 'confirmation') return reply.code(409).send({ error: 'confirmacao-incorreta' });
    if (result === 'batch-open') return reply.code(409).send({
      error: 'cobranca-consolidada-em-aberto',
      message: 'Resolva a cobrança consolidada em aberto antes de cancelar a assinatura.',
    });
    if (result === 'not-synced') return reply.code(409).send({ error: 'assinatura-nao-sincronizada' });
    if (result === 'cancelled') return reply.code(409).send({ error: 'assinatura-ja-cancelada' });
    financeWorker.kick();
    return reply.code(202).send({ queued: true });
  });

  app.post('/projects/:id/subscription/clear', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const result = await withActor(req.userId!, async (client) => {
      await client.query('select id from public.projects where id = $1 for update', [id]);
      const subscription = await client.query<{
        id: string; status: string; asaas_subscription_id: string | null;
        hosting_status: string; delivery_triggered_at: string | null;
      }>(`select id, status, asaas_subscription_id, hosting_status, delivery_triggered_at
            from public.project_subscriptions where project_id = $1 for update`, [id]);
      const row = subscription.rows[0];
      if (!row) {
        const updated = await client.query(
          'update public.projects set monthly_fee_cents = 0, subscription_active = false where id = $1', [id]);
        return updated.rowCount ? 'cleared' as const : 'missing' as const;
      }
      const activeLink = await client.query(
        `select 1 from public.finance_subscription_links
          where subscription_id = $1 and revoked_at is null limit 1`, [row.id]);
      if (activeLink.rows[0]) return 'tenka-link-active' as const;
      if (row.hosting_status !== 'legacy' && !row.delivery_triggered_at) {
        await client.query(
          `update public.project_subscriptions
              set status = 'cancelled', hosting_status = 'cancelled', cancelled_at = now()
            where id = $1`,
          [row.id],
        );
        await client.query(
          'update public.projects set monthly_fee_cents = 0, subscription_active = false where id = $1',
          [id],
        );
        return 'cleared' as const;
      }
      if (row.hosting_status !== 'legacy' && row.delivery_triggered_at) {
        return 'hosting-delivery-locked' as const;
      }
      const needsProviderPause = Boolean(row.asaas_subscription_id && !['inactive', 'cancelled'].includes(row.status));
      if (needsProviderPause && !hasAsaas) return 'asaas' as const;
      if (needsProviderPause) await queueOperation(client, id, row.id, 'pause_subscription');
      else await client.query(
        `update public.project_subscriptions
            set status = case when status = 'cancelled' then status else 'inactive' end,
                paused_at = case when status = 'cancelled' then paused_at else now() end
          where id = $1`, [row.id]);
      await client.query(
        'update public.projects set monthly_fee_cents = 0, subscription_active = false where id = $1', [id]);
      await client.query(
        `insert into public.project_activity (project_id, actor_id, action, metadata)
         values ($1,$2,'assinatura_configurada',$3::jsonb)`,
        [id, req.userId, JSON.stringify({ event: 'clear', from: row.status })],
      );
      return needsProviderPause ? 'queued' as const : 'cleared' as const;
    });
    if (result === 'missing') return reply.code(404).send({ error: 'projeto-inexistente' });
    if (result === 'asaas') return reply.code(503).send({ error: 'asaas-nao-configurado' });
    if (result === 'tenka-link-active') return reply.code(409).send({ error: 'link-tenka-ativo' });
    if (result === 'hosting-delivery-locked') {
      return reply.code(409).send({ error: 'hospedagem-ja-entregue' });
    }
    if (result === 'queued') financeWorker.kick();
    return reply.send({ cleared: true, queued: result === 'queued' });
  });

  app.put('/projects/:id/payment-plan', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = planSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const groupError = validateInstallmentGroups(parsed.data.payments);
    if (groupError) return reply.code(400).send({ error: groupError });
    const installmentGroups = new Map<string, typeof parsed.data.payments>();
    for (const row of parsed.data.payments) {
      if (row.kind !== 'installment' || !row.installmentGroupId) continue;
      const group = installmentGroups.get(row.installmentGroupId) ?? [];
      group.push(row);
      installmentGroups.set(row.installmentGroupId, group);
    }
    for (const group of installmentGroups.values()) {
      const nativeError = validateNativeInstallmentSchedule(group.map((row) => ({
        installmentNumber: row.installmentNumber!,
        installmentCount: row.installmentCount!,
        amountCents: row.amountCents,
        dueDate: row.dueDate!,
      })));
      if (nativeError) return reply.code(400).send({ error: nativeError });
    }
    try {
      const result = await withActor(req.userId!, async (client) => {
        const { rows } = await client.query<{
          value_cents: number; client_id: string | null; cpf_cnpj: string | null;
        }>(
          `select p.value_cents, p.client_id, c.cpf_cnpj
             from public.projects p
             left join public.clients c on c.id = p.client_id and c.archived_at is null
            where p.id = $1 for update of p`, [id]);
        if (!rows[0]) return 'missing';
        const previousPlan = await client.query<{
          id: string; name: string; description: string; amount_cents: number;
          due_date: string | null; status: string; position: number; kind: 'stage' | 'installment';
          installment_group_id: string | null; installment_number: number | null;
          installment_count: number | null; group_label: string; sync_status: string;
          asaas_payment_id: string | null;
        }>(
          `select id, name, description, amount_cents, due_date, status, position, kind,
                  installment_group_id, installment_number, installment_count, group_label,
                  sync_status, asaas_payment_id
             from public.project_payments where project_id = $1 order by position`, [id]);
        // Uma linha cancelada continua no plano como história, mas não ocupa
        // mais parte do contrato — é a mesma regra do `distributed_cents` que
        // valida a mudança do valor do projeto. Sem isso, cancelar uma cobrança
        // deixava o valor dela preso e o plano nunca mais fechava.
        const cancelledIds = new Set(
          previousPlan.rows.filter((row) => row.status === 'cancelled').map((row) => row.id),
        );
        const total = parsed.data.payments.reduce(
          (sum, item) => (item.id && cancelledIds.has(item.id) ? sum : sum + item.amountCents), 0);
        const totalError = projectPlanTotalError(parsed.data.status, total, rows[0].value_cents);
        if (totalError) return totalError;

        // Diferença em vez de apagar e reinserir: a linha que permanece mantém
        // o seu id, e com ele o vínculo com a cobrança correspondente.
        const diff = planDiff(previousPlan.rows, parsed.data.payments);
        if (diff.error) return diff.error;
        const protectedRows = previousPlan.rows.map((row) => ({
            id: row.id, position: row.position, name: row.name, description: row.description,
            amountCents: row.amount_cents, dueDate: row.due_date, kind: row.kind,
            installmentGroupId: row.installment_group_id,
            installmentNumber: row.installment_number, installmentCount: row.installment_count,
            groupLabel: row.group_label, status: row.status, syncStatus: row.sync_status,
            asaasPaymentId: row.asaas_payment_id,
          }));
        const integratedChanges = integratedPlanUpdates(protectedRows, parsed.data.payments);
        if (integratedChanges.error) return integratedChanges.error;
        if (integratedChanges.updates.length > 0 && !hasAsaas) return 'asaas-not-configured' as const;
        const rowStatus = parsed.data.status === 'active' ? 'pending' : 'draft';

        if (integratedChanges.updates.length > 0) {
          const inFlight = await client.query(
            `select 1 from public.asaas_operations
              where project_payment_id = any($1::uuid[])
                and kind = 'update_project_charge'
                and (status in ('pending','processing','uncertain')
                  or (status = 'failed' and attempts < 5))
              limit 1`,
            [integratedChanges.updates.map((item) => item.id)],
          );
          if (inFlight.rows[0]) return 'sync-in-progress' as const;
        }
        for (const item of integratedChanges.updates) {
          const queued = await queueProjectPaymentOperation(
            client, id, item.id, 'update_project_charge',
            { amountCents: item.amountCents, dueDate: item.dueDate },
          );
          if (!queued) throw new Error('Falha ao enfileirar atualização financeira.');
        }

        if (diff.remove.length > 0) {
          await client.query(
            'delete from public.project_payments where project_id = $1 and id = any($2::uuid[])',
            [id, diff.remove],
          );
        }
        // `project_payments_project_position_uniq` não é adiável: as posições
        // atuais saem da faixa final antes de qualquer reatribuição, senão
        // reordenar duas linhas colide no meio da transação.
        if (diff.update.length > 0) {
          await client.query(
            'update public.project_payments set position = position + 1000 where project_id = $1',
            [id]);
        }
        for (const item of diff.update) {
          await client.query(
            `update public.project_payments
                set name = case when sync_status = 'local' or (sync_status = 'failed' and asaas_payment_id is null) then $2 else name end,
                    description = case when sync_status = 'local' or (sync_status = 'failed' and asaas_payment_id is null) then $3 else description end,
                    amount_cents = case when sync_status = 'local' or (sync_status = 'failed' and asaas_payment_id is null) then $4 else amount_cents end,
                    due_date = case when sync_status = 'local' or (sync_status = 'failed' and asaas_payment_id is null) then $5 else due_date end,
                    status = case
                      when (sync_status = 'local' or (sync_status = 'failed' and asaas_payment_id is null))
                       and status not in ('paid','cancelled','refunded',
                                          'refund_requested','chargeback')
                        then case when $13 then 'paid' else $6 end
                      else status
                    end,
                    paid_at = case
                      when (sync_status = 'local' or (sync_status = 'failed' and asaas_payment_id is null))
                       and status not in ('paid','cancelled','refunded','refund_requested','chargeback')
                       and $13 then coalesce(paid_at,
                         timezone('America/Sao_Paulo', current_timestamp)::date::timestamptz)
                      else paid_at
                    end,
                    payment_date = case
                      when (sync_status = 'local' or (sync_status = 'failed' and asaas_payment_id is null))
                       and status not in ('paid','cancelled','refunded','refund_requested','chargeback')
                       and $13 then coalesce(payment_date,
                         timezone('America/Sao_Paulo', current_timestamp)::date)
                      else payment_date
                    end,
                    position = $7,
                    kind = case when sync_status = 'local' or (sync_status = 'failed' and asaas_payment_id is null) then $8 else kind end,
                    installment_group_id = case when sync_status = 'local' or (sync_status = 'failed' and asaas_payment_id is null) then $9 else installment_group_id end,
                    installment_number = case when sync_status = 'local' or (sync_status = 'failed' and asaas_payment_id is null) then $10 else installment_number end,
                    installment_count = case when sync_status = 'local' or (sync_status = 'failed' and asaas_payment_id is null) then $11 else installment_count end,
                    group_label = case when sync_status = 'local' or (sync_status = 'failed' and asaas_payment_id is null) then $12 else group_label end,
                    sync_status = case when sync_status = 'failed' and asaas_payment_id is null then 'local' else sync_status end,
                    sync_error = case when sync_status = 'failed' and asaas_payment_id is null then null else sync_error end,
                    provider_status = case
                      when sync_status = 'local' and provider_status = 'CORRECTION_REQUIRED' then null
                      else provider_status
                    end,
                    provider_event_at = case
                      when sync_status = 'local' and provider_status = 'CORRECTION_REQUIRED' then null
                      else provider_event_at
                    end
              where id = $1`,
            [item.id, item.row.name, item.row.description, item.row.amountCents,
              item.row.dueDate, rowStatus, item.position, item.row.kind ?? 'stage',
              item.row.installmentGroupId ?? null, item.row.installmentNumber ?? null,
              item.row.installmentCount ?? null, item.row.groupLabel ?? '', item.row.paid ?? false],
          );
        }
        for (const item of diff.create) {
          await client.query(
            `insert into public.project_payments
               (project_id,name,description,amount_cents,due_date,status,position,created_by,
                kind,installment_group_id,installment_number,installment_count,group_label,
                paid_at,payment_date)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,
                     case when $6 = 'paid' then timezone('America/Sao_Paulo', current_timestamp)::date::timestamptz end,
                     case when $6 = 'paid' then timezone('America/Sao_Paulo', current_timestamp)::date end)`,
            [id, item.row.name, item.row.description, item.row.amountCents, item.row.dueDate,
              item.row.paid ? 'paid' : rowStatus, item.position, req.userId, item.row.kind ?? 'stage',
              item.row.installmentGroupId ?? null, item.row.installmentNumber ?? null,
              item.row.installmentCount ?? null, item.row.groupLabel ?? ''],
          );
        }
        if (integratedChanges.updates.length > 0) {
          await client.query(
            `update public.project_payments
                set sync_status = 'queued', sync_error = null
              where id = any($1::uuid[])`,
            [integratedChanges.updates.map((item) => item.id)],
          );
        }
        await client.query('update public.projects set financial_plan_status = $2 where id = $1',
          [id, parsed.data.status]);
        let queuedCount = 0;
        const billingIssues: string[] = [];
        const localDated = await client.query<{ id: string }>(
          `select id from public.project_payments
            where project_id = $1 and amount_cents > 0 and due_date is not null
              and status = 'pending' and sync_status = 'local'`,
          [id],
        );
        if (localDated.rows.length > 0) {
          if (!hasAsaas) billingIssues.push('asaas-nao-configurado');
          else if (!rows[0].client_id) billingIssues.push('cliente-obrigatorio');
          else if (!(rows[0].cpf_cnpj ?? '').replace(/\D/g, '')) {
            billingIssues.push('cpf-cnpj-obrigatorio');
          }
        }
        if (parsed.data.status === 'active' && hasAsaas) {
          const eligible = await client.query<{
            id: string; kind: 'stage' | 'installment'; installment_group_id: string | null;
            installment_number: number | null;
          }>(
            `select pp.id, pp.kind, pp.installment_group_id, pp.installment_number
               from public.project_payments pp
               join public.projects p on p.id = pp.project_id
               join public.clients c on c.id = p.client_id and c.archived_at is null
              where pp.project_id = $1 and p.financial_plan_status = 'active'
                and nullif(regexp_replace(coalesce(c.cpf_cnpj,''), '\\D', '', 'g'), '') is not null
                and pp.amount_cents > 0 and pp.due_date is not null
                and pp.status = 'pending' and pp.sync_status = 'local'`,
            [id],
          );
          for (const payment of eligible.rows) {
            if (payment.kind === 'stage') continue;
            if (payment.installment_number !== 1) continue;
            const created = await queueProjectPaymentOperation(
                client, id, payment.id, 'create_project_charge',
                { nativeInstallment: true, installmentGroupId: payment.installment_group_id },
            );
            if (created) {
              queuedCount += 1;
              await client.query(
                  `update public.project_payments
                      set sync_status = 'queued', sync_error = null
                    where project_id = $1 and installment_group_id = $2`,
                  [id, payment.installment_group_id],
              );
            }
          }
        }
        await client.query(
          `insert into public.project_activity (project_id, actor_id, action, metadata)
           values ($1,$2,'plano_pagamentos_atualizado',$3::jsonb)`,
          [id, req.userId, JSON.stringify({
            previous: previousPlan.rows,
            current: parsed.data.payments,
            status: parsed.data.status,
            totalCents: total,
            created: diff.create.length,
            updated: diff.update.length,
            removed: diff.remove.length,
          })],
        );
        await client.query(
          'delete from public.project_payment_plan_drafts where project_id = $1', [id]);
        const saved = await client.query(
          'select * from public.project_payments where project_id = $1 order by position', [id]);
        return {
          payments: saved.rows,
          queuedCount: queuedCount + integratedChanges.updates.length,
          billingIssues,
        };
      });
      if (result === 'missing') return reply.code(404).send({ error: 'projeto-inexistente' });
      if (result === 'sum-exceeds') return reply.code(409).send({ error: 'soma-ultrapassa-valor-do-projeto' });
      // O painel está com uma versão antiga do plano em tela; recarregar resolve.
      if (result === 'linha-desconhecida' || result === 'linha-repetida') {
        return reply.code(409).send({ error: 'plano-desatualizado' });
      }
      if (result === 'linha-paga-imutavel' || result === 'linha-sincronizada-imutavel'
          || result === 'parcelamento-asaas-imutavel') {
        return reply.code(409).send({ error: result });
      }
      if (result === 'asaas-not-configured') return reply.code(503).send({ error: 'asaas-nao-configurado' });
      if (result === 'sync-in-progress') return reply.code(409).send({ error: 'sincronizacao-ja-em-processamento' });
      if (result.queuedCount > 0) financeWorker.kick();
      return reply.send({ ok: true, ...result });
    } catch (error) {
      return sendDbError(error, reply);
    }
  });

  app.patch('/project-payments/:id', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = paymentPatchSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const result = await withActor(req.userId!, async (client) => {
      const previous = await client.query<{
        project_id: string; status: string; name: string; due_date: string | null;
        amount_cents: number; kind: 'stage' | 'installment';
        sync_status: string; provider_status: string | null;
        financial_plan_status: string; client_id: string | null;
        cpf_cnpj: string | null;
        archive_requested_at: string | null;
      }>(
        `select pp.project_id, pp.status, pp.name, pp.due_date, pp.amount_cents, pp.sync_status,
                pp.provider_status, pp.kind,
                p.financial_plan_status, p.client_id, c.cpf_cnpj, p.archive_requested_at
           from public.project_payments pp
           join public.projects p on p.id = pp.project_id
           left join public.clients c on c.id = p.client_id and c.archived_at is null
          where pp.id = $1 for update of pp`, [id]);
      if (!previous.rows[0]) return { rows: [], queued: false, billingIssue: null };
      if (previous.rows[0].archive_requested_at) return 'archiving' as const;
      if (previous.rows[0].provider_status === 'CORRECTION_REQUIRED'
          && parsed.data.dueDate !== undefined) {
        return 'correction-required' as const;
      }
      if (blocksDirectPaidPaymentChange({
        status: previous.rows[0].status,
        dueDate: previous.rows[0].due_date,
        syncStatus: previous.rows[0].sync_status,
      }, parsed.data)) {
        return 'paid-payment' as const;
      }
      if (blocksDirectIntegratedPaymentChange({
        status: previous.rows[0].status,
        dueDate: previous.rows[0].due_date,
        syncStatus: previous.rows[0].sync_status,
      }, parsed.data)) {
        return 'integrated-payment' as const;
      }
      const updated = await client.query(
        `update public.project_payments
          set status = coalesce($2, status),
              paid_at = case
                when $2 is null then paid_at
                when $2 = 'paid' then coalesce($7::date::timestamptz, paid_at, now())
                else null
              end,
              payment_date = case
                when $2 = 'paid' then coalesce($7::date, payment_date,
                  timezone('America/Sao_Paulo', current_timestamp)::date)
                when $2 is not null then null else payment_date end,
              notes = coalesce($3, notes), receipt_url = coalesce($4, receipt_url),
              due_date = case when $5 then $6::date else due_date end
        where id = $1 returning *`,
        [id, parsed.data.status ?? null, parsed.data.notes ?? null,
          parsed.data.receiptUrl ?? null, parsed.data.dueDate !== undefined,
          parsed.data.dueDate ?? null, parsed.data.paymentDate ?? null],
      );
      let queued = false;
      let billingIssue: string | null = null;
      const row = previous.rows[0];
      const addedDueDate = parsed.data.dueDate !== undefined
        && parsed.data.dueDate !== null
        && parsed.data.dueDate !== row.due_date;
      if (addedDueDate && row.sync_status === 'local'
        && (parsed.data.status ?? row.status) === 'pending'
        && row.financial_plan_status === 'active' && row.kind !== 'stage') {
        if (!hasAsaas) billingIssue = 'asaas-nao-configurado';
        else if (!row.client_id) billingIssue = 'cliente-obrigatorio';
        else if (!(row.cpf_cnpj ?? '').replace(/\D/g, '')) billingIssue = 'cpf-cnpj-obrigatorio';
        else {
          queued = await queueProjectPaymentOperation(client, row.project_id, id, 'create_project_charge');
          if (queued) {
            await client.query(
              "update public.project_payments set sync_status = 'queued', sync_error = null where id = $1",
              [id],
            );
            updated.rows[0].sync_status = 'queued';
          }
        }
      }
      await client.query(
        `insert into public.project_activity (project_id, actor_id, action, metadata)
         values ($1,$2,$3,$4::jsonb)`,
        [previous.rows[0].project_id, req.userId,
          parsed.data.status === 'paid' && previous.rows[0].status !== 'paid'
            ? 'pagamento_baixa_local' : 'pagamento_projeto_atualizado',
          JSON.stringify({
          source: 'tenka-local',
          paymentName: previous.rows[0].name,
          amountCents: Number(previous.rows[0].amount_cents),
          from: previous.rows[0].status,
          to: parsed.data.status ?? previous.rows[0].status,
          previousDueDate: previous.rows[0].due_date,
          dueDate: parsed.data.dueDate ?? previous.rows[0].due_date,
          paymentDate: parsed.data.paymentDate ?? null,
        })],
      );
      return { rows: updated.rows, queued, billingIssue };
    });
    if (result === 'integrated-payment') {
      return reply.code(409).send({ error: 'pagamento-sincronizado-deve-ser-registrado-no-asaas' });
    }
    if (result === 'correction-required') {
      return reply.code(409).send({ error: 'correcao-pendente-no-plano' });
    }
    if (result === 'paid-payment') {
      return reply.code(409).send({ error: 'pagamento-pago-imutavel' });
    }
    if (result === 'archiving') return reply.code(409).send({ error: 'projeto-em-arquivamento' });
    if (!result.rows[0]) return reply.code(404).send({ error: 'pagamento-inexistente' });
    if (result.queued) financeWorker.kick();
    return reply.send({
      payment: result.rows[0], queued: result.queued, billingIssue: result.billingIssue,
    });
  });

  app.post('/project-payments/:id/charge', adminOnly, async (req, reply) => {
    if (!hasAsaas) return reply.code(503).send({ error: 'asaas-nao-configurado' });
    const { id } = req.params as { id: string };
    const result = await withActor(req.userId!, async (client) => {
      const payment = await client.query<{
        project_id: string; due_date: string | null; status: string; sync_status: string;
        provider_status: string | null;
        financial_plan_status: string; client_id: string | null; cpf_cnpj: string | null;
        archive_requested_at: string | null;
        kind: 'stage' | 'installment'; installment_group_id: string | null;
      }>(
        `select pp.project_id, pp.due_date, pp.status, pp.sync_status, pp.provider_status,
                pp.kind, pp.installment_group_id,
                p.financial_plan_status, p.client_id, c.cpf_cnpj, p.archive_requested_at
           from public.project_payments pp
           join public.projects p on p.id = pp.project_id
           left join public.clients c on c.id = p.client_id and c.archived_at is null
          where pp.id = $1 for update of pp`,
        [id],
      );
      const row = payment.rows[0];
      if (!row) return 'missing' as const;
      if (row.kind === 'stage') return 'use-tenka-link' as const;
      if (row.archive_requested_at) return 'archiving' as const;
      if (!row.client_id) return 'client' as const;
      if (!(row.cpf_cnpj ?? '').replace(/\D/g, '')) return 'document' as const;
      if (row.financial_plan_status !== 'active' || row.status !== 'pending') return 'not-pending' as const;
      if (row.provider_status === 'CORRECTION_REQUIRED') return 'correction-required' as const;
      if (!['local', 'failed'].includes(row.sync_status)) return 'already-synced' as const;
      let operationPaymentId = id;
      if (row.kind === 'installment') {
        if (!row.installment_group_id || !row.due_date) return 'installment-plan' as const;
        const root = await client.query<{ id: string }>(
          `select id from public.project_payments
            where project_id = $1 and installment_group_id = $2 and installment_number = 1
            for update`,
          [row.project_id, row.installment_group_id],
        );
        if (!root.rows[0]) return 'installment-plan' as const;
        operationPaymentId = root.rows[0].id;
      }
      const dueDate = row.due_date ?? (await client.query<{ due_date: string }>(
        `update public.project_payments
            set due_date = timezone('America/Sao_Paulo', current_timestamp)::date
          where id = $1 returning due_date`,
        [id],
      )).rows[0]?.due_date;
      if (!dueDate) throw new Error('Falha ao definir o vencimento da cobrança.');
      const queued = await queueProjectPaymentOperation(
          client, row.project_id, operationPaymentId, 'create_project_charge',
          { nativeInstallment: true, installmentGroupId: row.installment_group_id },
      );
      if (queued && row.kind === 'installment') {
        await client.query(
          `update public.project_payments set sync_status = 'queued', sync_error = null
            where project_id = $1 and installment_group_id = $2`,
          [row.project_id, row.installment_group_id],
        );
      } else if (queued) {
        await client.query(
          "update public.project_payments set sync_status = 'queued', sync_error = null where id = $1",
          [id],
        );
      }
      return queued ? { queued: true as const, dueDate } : 'already-synced' as const;
    });
    const errors: Record<string, [number, string]> = {
      missing: [404, 'pagamento-inexistente'], client: [409, 'cliente-obrigatorio'],
      document: [409, 'cpf-cnpj-obrigatorio'],
      'not-pending': [409, 'pagamento-nao-esta-pendente'],
      'use-tenka-link': [409, 'use-link-tenka'],
      archiving: [409, 'projeto-em-arquivamento'],
      'installment-plan': [409, 'parcelamento-asaas-incompleto'],
      'correction-required': [409, 'correcao-pendente-no-plano'],
      'already-synced': [409, 'cobranca-ja-sincronizada-ou-em-processamento'],
    };
    if (typeof result === 'string') {
      const [status, error] = errors[result] ?? [409, 'cobranca-nao-pode-ser-gerada'];
      return reply.code(status).send({ error });
    }
    financeWorker.kick();
    return reply.code(202).send(result);
  });

  app.get('/project-payments/:id/consolidated-charge/preview', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const dueDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).safeParse(
      (req.query as { dueDate?: string }).dueDate,
    );
    if (!dueDate.success) return reply.code(400).send({ error: 'invalid-due-date' });
    const result = await consolidatedChargeCandidates(id, dueDate.data);
    if (result === 'missing') return reply.code(404).send({ error: 'pagamento-inexistente' });
    if (result === 'archiving') return reply.code(409).send({ error: 'projeto-em-arquivamento' });
    if (result === 'client') return reply.code(409).send({ error: 'cliente-obrigatorio' });
    if (result === 'installment') return reply.code(409).send({
      error: 'parcelamento-asaas-nao-pode-ser-consolidado',
    });
    const selectable = result.items.filter((item) => !item.already_in_batch);
    return reply.send({
      client: {
        id: result.target.client_id,
        name: result.target.client_name,
        cpfCnpj: result.target.cpf_cnpj ?? '',
        hasDocument: Boolean((result.target.cpf_cnpj ?? '').replace(/\D/g, '')),
      },
      target: { kind: 'project_payment', id },
      items: selectable,
      totalCents: selectable.reduce((sum, item) => sum + Number(item.amount_cents), 0),
    });
  });

  app.post('/project-payments/:id/consolidated-charge', adminOnly, async (req, reply) => {
    if (!hasAsaas) return reply.code(503).send({ error: 'asaas-nao-configurado' });
    const { id } = req.params as { id: string };
    const parsed = consolidatedChargeSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const preview = await consolidatedChargeCandidates(id, parsed.data.dueDate);
    if (preview === 'missing') return reply.code(404).send({ error: 'pagamento-inexistente' });
    if (preview === 'archiving') return reply.code(409).send({ error: 'projeto-em-arquivamento' });
    if (preview === 'client') return reply.code(409).send({ error: 'cliente-obrigatorio' });
    if (preview === 'installment') return reply.code(409).send({
      error: 'parcelamento-asaas-nao-pode-ser-consolidado',
    });
    if (!(preview.target.cpf_cnpj ?? '').replace(/\D/g, '')) {
      return reply.code(409).send({ error: 'cpf-cnpj-obrigatorio' });
    }
    const wanted = new Set(parsed.data.items.map((item) => `${item.kind}:${item.id}`));
    const selected = preview.items.filter((item) =>
      wanted.has(`${item.kind}:${item.id}`) && !item.already_in_batch);
    if (!selected.some((item) => item.kind === 'project_payment' && item.id === id)) {
      return reply.code(409).send({ error: 'cobranca-atual-obrigatoria' });
    }
    if (selected.length !== wanted.size) {
      return reply.code(409).send({ error: 'itens-indisponiveis-para-consolidacao' });
    }
    const amountCents = selected.reduce((sum, item) => sum + Number(item.amount_cents), 0);
    if (amountCents <= 0) return reply.code(409).send({ error: 'sem-itens-para-cobrar' });
    const result = await withActor(req.userId!, async (client) => {
      const projectPaymentIds = selected
        .filter((item) => item.kind === 'project_payment')
        .map((item) => item.id);
      if (projectPaymentIds.length) {
        const linked = await client.query(
          `select 1 from public.finance_project_payment_links
            where project_payment_id = any($1::uuid[]) and revoked_at is null limit 1`,
          [projectPaymentIds]);
        if (linked.rows[0]) return 'tenka-link-active' as const;
      }
      const batchId = randomUUID();
      const inserted = await client.query<{ id: string }>(
        `insert into public.client_billing_batches
           (id, client_id, anchor_project_id, due_date, amount_cents, billing_type,
            status, external_reference, created_by)
         values ($1,$2,$3,$4::date,$5,'UNDEFINED','queued',$6,$7)
         returning id`,
        [batchId, preview.target.client_id, preview.target.project_id, parsed.data.dueDate,
          amountCents, `client-billing:${batchId}`, req.userId],
      );
      if (!inserted.rows[0]) throw new Error('Falha ao criar a cobrança consolidada.');
      for (const item of selected) {
        await client.query(
          `insert into public.client_billing_batch_items
             (batch_id, project_id, kind, subscription_payment_id, project_payment_id,
              amount_cents, previous_asaas_payment_id, previous_payment_url)
           values ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [batchId, item.project_id, item.kind,
            item.kind === 'subscription' ? item.id : null,
            item.kind === 'project_payment' ? item.id : null,
            item.amount_cents, item.asaas_payment_id, item.payment_url],
        );
      }
      if (projectPaymentIds.length > 0) {
        await client.query(
          `update public.project_payments
              set sync_status = 'queued', sync_error = null
            where id = any($1::uuid[])
              and sync_status in ('local','failed')`,
          [projectPaymentIds],
        );
      }
      const queued = await queueClientBillingBatchOperation(
        client, preview.target.project_id, batchId, { itemCount: selected.length },
        'Cobrança consolidada por cliente',
      );
      if (!queued) throw new Error('Falha ao enfileirar cobrança consolidada.');
      await client.query(
        `insert into public.project_activity (project_id, actor_id, action, metadata)
         values ($1,$2,'cobranca_asaas_evento',$3::jsonb)`,
        [preview.target.project_id, req.userId, JSON.stringify({
          event: 'client_billing_batch_queued',
          billingBatchId: batchId,
          clientId: preview.target.client_id,
          dueDate: parsed.data.dueDate,
          amountCents,
          itemCount: selected.length,
        })],
      );
      return { batchId, amountCents, itemCount: selected.length };
    });
    if (result === 'tenka-link-active') return reply.code(409).send({ error: 'link-tenka-ja-ativo' });
    financeWorker.kick();
    return reply.code(202).send({ queued: true, ...result });
  });

  app.post('/project-payments/:id/cancel-charge', adminOnly, async (req, reply) => {
    if (!hasAsaas) return reply.code(503).send({ error: 'asaas-nao-configurado' });
    const { id } = req.params as { id: string };
    const parsed = cancelChargeSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'motivo-obrigatorio' });
    const result = await withActor(req.userId!, async (client) => {
      const payment = await client.query<{
        project_id: string; status: string; asaas_payment_id: string | null;
        kind: 'stage' | 'installment';
      }>(
        `select project_id, status, asaas_payment_id, kind
           from public.project_payments where id = $1 for update`, [id]);
      const row = payment.rows[0];
      if (!row) return 'missing' as const;
      if (row.status === 'paid') return 'paid' as const;
      if (!row.asaas_payment_id) return 'local' as const;
      if (parsed.data.prepareCorrection && row.kind === 'installment') {
        return 'installment' as const;
      }
      const receipt = await client.query(
        `select 1 from public.payment_receipt_intents
          where project_payment_id = $1
            and status in ('pending','submitted','uncertain')`,
        [id],
      );
      if (receipt.rows[0]) return 'receipt-in-progress' as const;
      const queued = await queueProjectPaymentOperation(
        client, row.project_id, id, 'cancel_project_charge',
        { prepareCorrection: parsed.data.prepareCorrection }, parsed.data.reason,
      );
      if (queued) await client.query(
        "update public.project_payments set sync_status = 'queued', sync_error = null where id = $1", [id]);
      return queued ? 'queued' as const : 'duplicate' as const;
    });
    if (result === 'missing') return reply.code(404).send({ error: 'pagamento-inexistente' });
    if (result === 'paid') return reply.code(409).send({ error: 'pagamento-ja-realizado' });
    if (result === 'local') return reply.code(409).send({ error: 'cobranca-nao-sincronizada' });
    if (result === 'installment') return reply.code(409).send({
      error: 'parcelamento-asaas-exige-cancelamento-do-grupo',
    });
    if (result === 'receipt-in-progress') return reply.code(409).send({ error: 'baixa-manual-em-andamento' });
    if (result === 'duplicate') return reply.code(409).send({ error: 'cancelamento-ja-em-processamento' });
    financeWorker.kick();
    return reply.code(202).send({ queued: true });
  });

  app.post('/project-payments/:id/checkout/cancel', adminOnly, async (req, reply) => {
    if (!hasAsaas) return reply.code(503).send({ error: 'asaas-nao-configurado' });
    const { id } = req.params as { id: string };
    const parsed = cancelChargeSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'motivo-obrigatorio' });
    const checkout = await getPool().query<{
      id: string; project_id: string; asaas_checkout_id: string | null;
    }>(
      `select cs.id, pp.project_id, cs.asaas_checkout_id
         from public.project_payment_checkout_sessions cs
         join public.project_payments pp on pp.id = cs.project_payment_id
        where cs.project_payment_id = $1 and cs.status in ('queued','active','uncertain')
        order by cs.created_at desc limit 1`,
      [id],
    );
    const row = checkout.rows[0];
    if (!row) return reply.code(404).send({ error: 'checkout-aberto-inexistente' });
    if (!row.asaas_checkout_id) return reply.code(409).send({
      error: 'checkout-incerto-sem-id',
      message: 'O Asaas ainda não informou o ID desta tentativa. Aguarde o Webhook antes de cancelar.',
    });
    await asaas.cancelCheckout(row.asaas_checkout_id);
    await withActor(req.userId!, async (client) => {
      await client.query(
        `update public.project_payment_checkout_sessions
            set status = 'cancelled', provider_event_at = now(), sync_error = null
          where id = $1`,
        [row.id],
      );
      await client.query(
        `update public.project_payments
            set status = case when $2 then 'pending' else 'cancelled' end,
                due_date = case when $2 then null else due_date end,
                asaas_payment_id = null, asaas_installment_id = null,
                external_reference = case when $2 then null else external_reference end,
                payment_url = '', bank_slip_url = '', pix_payload = '',
                billing_type = case when $2 then 'UNDEFINED' else billing_type end,
                provider_status = case when $2
                  then 'CORRECTION_REQUIRED' else 'CHECKOUT_CANCELLED' end,
                provider_event_at = case when $2 then now() else provider_event_at end,
                sync_status = case when $2 then 'local' else 'synced' end,
                sync_error = null, external_receipt_pending_at = null
          where id = $1 and status = 'pending'`,
        [id, parsed.data.prepareCorrection],
      );
      await client.query(
        `update public.asaas_operations
            set status = 'discarded', reviewed_by = $2, reviewed_at = now(),
                review_notes = $3, last_error = null
          where project_payment_id = $4 and kind = 'create_project_checkout'
            and request_payload ->> 'checkoutSessionId' = $1
            and status in ('pending','processing','failed','uncertain')`,
        [row.id, req.userId, parsed.data.reason, id],
      );
      await client.query(
        `insert into public.project_activity (project_id, actor_id, action, metadata)
         values ($1,$2,'checkout_projeto_evento',$3::jsonb)`,
        [row.project_id, req.userId, JSON.stringify({
          eventType: 'CHECKOUT_CANCEL_REQUESTED', asaasCheckoutId: row.asaas_checkout_id,
          reason: parsed.data.reason, correctionPrepared: parsed.data.prepareCorrection,
        })],
      );
    });
    return reply.send({ cancelled: true, readyForEdit: parsed.data.prepareCorrection });
  });

  app.post('/project-payments/:id/cancelled/mark-paid', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = cancelledPaymentActionSchema.safeParse(req.body);
    if (!parsed.success || !parsed.data.paymentDate) {
      return reply.code(400).send({ error: 'data-e-motivo-obrigatorios' });
    }
    const result = await withActor(req.userId!, async (client) => {
      const payment = await client.query<{
        project_id: string; name: string; amount_cents: number; status: string;
        asaas_payment_id: string | null; external_reference: string | null;
      }>(
        `select project_id, name, amount_cents, status, asaas_payment_id, external_reference
           from public.project_payments where id = $1 for update`, [id]);
      const row = payment.rows[0];
      if (!row) return 'missing' as const;
      if (row.status !== 'cancelled') return 'not-cancelled' as const;
      const updated = await client.query(
        `update public.project_payments
            set status = 'paid', paid_at = $2::date::timestamptz, payment_date = $2::date,
                due_date = null, asaas_payment_id = null, asaas_installment_id = null,
                external_reference = null, payment_url = '', bank_slip_url = '',
                pix_payload = '', billing_type = 'UNDEFINED',
                provider_status = 'CANCELLED_PAID_LOCALLY', provider_event_at = now(),
                sync_status = 'local', sync_error = null, external_receipt_pending_at = null
          where id = $1 returning *`,
        [id, parsed.data.paymentDate],
      );
      await client.query(
        `insert into public.project_activity (project_id, actor_id, action, metadata)
         values ($1,$2,'pagamento_baixa_local',$3::jsonb)`,
        [row.project_id, req.userId, JSON.stringify({
          source: 'tenka-local-after-cancellation', paymentName: row.name,
          amountCents: Number(row.amount_cents), from: 'cancelled', to: 'paid',
          paymentDate: parsed.data.paymentDate, reason: parsed.data.reason,
          previousAsaasPaymentId: row.asaas_payment_id,
          previousExternalReference: row.external_reference,
        })],
      );
      return updated.rows[0];
    });
    if (result === 'missing') return reply.code(404).send({ error: 'pagamento-inexistente' });
    if (result === 'not-cancelled') {
      return reply.code(409).send({ error: 'pagamento-nao-esta-cancelado' });
    }
    return reply.send({ payment: result });
  });

  app.post('/project-payments/:id/cancelled/regenerate-checkout', adminOnly, async (req, reply) => {
    if (!hasAsaas) return reply.code(503).send({ error: 'asaas-nao-configurado' });
    const { id } = req.params as { id: string };
    const parsed = cancelledPaymentActionSchema.safeParse(req.body);
    if (!parsed.success || !parsed.data.dueDate) {
      return reply.code(400).send({ error: 'vencimento-e-motivo-obrigatorios' });
    }
    const result = await withActor(req.userId!, async (client) => {
      const payment = await client.query<{
        project_id: string; name: string; amount_cents: number; status: string;
        kind: 'stage' | 'installment'; financial_plan_status: string;
        client_id: string | null; cpf_cnpj: string | null; archive_requested_at: string | null;
        asaas_payment_id: string | null; external_reference: string | null;
      }>(
        `select pp.project_id, pp.name, pp.amount_cents, pp.status, pp.kind,
                pp.asaas_payment_id, pp.external_reference, p.financial_plan_status,
                p.client_id, c.cpf_cnpj, p.archive_requested_at
           from public.project_payments pp
           join public.projects p on p.id = pp.project_id
           left join public.clients c on c.id = p.client_id and c.archived_at is null
          where pp.id = $1 for update of pp`, [id]);
      const row = payment.rows[0];
      if (!row) return 'missing' as const;
      if (row.archive_requested_at) return 'archiving' as const;
      if (row.status !== 'cancelled') return 'not-cancelled' as const;
      if (row.kind !== 'stage') return 'installment' as const;
      if (row.financial_plan_status !== 'active') return 'inactive-plan' as const;
      if (!row.client_id) return 'client' as const;
      if (!(row.cpf_cnpj ?? '').replace(/\D/g, '')) return 'document' as const;
      await client.query(
        `update public.project_payments
            set status = 'pending', paid_at = null, payment_date = null, due_date = $2::date,
                asaas_payment_id = null, asaas_installment_id = null, external_reference = null,
                payment_url = '', bank_slip_url = '', pix_payload = '',
                billing_type = 'UNDEFINED', provider_status = null, provider_event_at = null,
                sync_status = 'local', sync_error = null, external_receipt_pending_at = null
          where id = $1`,
        [id, parsed.data.dueDate],
      );
      const queued = await queueProjectCheckoutOperation(
        client, row.project_id, id, parsed.data.reason,
      );
      if (!queued) return 'duplicate' as const;
      await client.query(
        "update public.project_payments set sync_status = 'queued' where id = $1", [id]);
      await client.query(
        `insert into public.project_activity (project_id, actor_id, action, metadata)
         values ($1,$2,'checkout_projeto_evento',$3::jsonb)`,
        [row.project_id, req.userId, JSON.stringify({
          eventType: 'CHECKOUT_REGENERATION_REQUESTED', paymentName: row.name,
          amountCents: Number(row.amount_cents), dueDate: parsed.data.dueDate,
          reason: parsed.data.reason, previousAsaasPaymentId: row.asaas_payment_id,
          previousExternalReference: row.external_reference,
        })],
      );
      return { dueDate: parsed.data.dueDate };
    });
    const errors: Record<string, [number, string]> = {
      missing: [404, 'pagamento-inexistente'], archiving: [409, 'projeto-em-arquivamento'],
      'not-cancelled': [409, 'pagamento-nao-esta-cancelado'],
      installment: [409, 'parcelamento-asaas-exige-cancelamento-do-grupo'],
      'inactive-plan': [409, 'plano-financeiro-inativo'], client: [409, 'cliente-obrigatorio'],
      document: [409, 'cpf-cnpj-obrigatorio'], duplicate: [409, 'cobranca-ja-em-processamento'],
    };
    if (typeof result === 'string') {
      const [status, error] = errors[result] ?? [409, 'checkout-nao-pode-ser-gerado'];
      return reply.code(status).send({ error });
    }
    financeWorker.kick();
    return reply.code(202).send({ queued: true, dueDate: result.dueDate });
  });

  // A intenção e o ator são persistidos antes da chamada externa. O worker
  // consulta o Asaas antes de tentar/repetir; somente o webhook liquida a linha.
  app.post('/project-payments/:id/receive-in-cash', adminOnly, async (req, reply) => {
    if (!hasAsaas) return reply.code(503).send({ error: 'asaas-nao-configurado' });
    const { id } = req.params as { id: string };
    const parsed = projectExternalPaymentSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const claim = await withActor(req.userId!, async (client) => {
      const { rows } = await client.query<{
        project_id: string; name: string; amount_cents: number;
        asaas_payment_id: string | null; status: string; sync_status: string;
        archive_requested_at: string | null;
      }>(
        `select pp.project_id, pp.name, pp.amount_cents, pp.asaas_payment_id,
                pp.status, pp.sync_status, p.archive_requested_at
           from public.project_payments pp
           join public.projects p on p.id = pp.project_id
          where pp.id = $1 for update of pp`,
        [id],
      );
      const row = rows[0];
      if (!row) return 'missing' as const;
      if (row.archive_requested_at) return 'archiving' as const;
      if (!row.asaas_payment_id || row.sync_status !== 'synced') return 'not-synced' as const;
      if (row.status !== 'pending') return 'not-open' as const;
      const active = await client.query(
        `select 1 from public.payment_receipt_intents
          where project_payment_id = $1
            and status in ('pending','submitted','uncertain')
         union all
         select 1 from public.asaas_operations
          where project_payment_id = $1 and kind = 'cancel_project_charge'
            and (status in ('pending','processing','uncertain')
              or (status = 'failed' and attempts < 5))`,
        [id],
      );
      if (active.rows[0]) return 'in-progress' as const;
      const intent = await client.query<{ id: string }>(
        `insert into public.payment_receipt_intents
           (project_id, project_payment_id, asaas_payment_id, actor_id,
            payment_date, amount_cents, notify_customer)
         values ($1,$2,$3,$4,$5::date,$6,true) returning id`,
        [row.project_id, id, row.asaas_payment_id, req.userId,
          parsed.data.paymentDate, row.amount_cents],
      );
      const intentId = intent.rows[0]?.id;
      if (!intentId) throw new Error('Falha ao registrar a intenção da baixa manual.');
      const queued = await queueProjectPaymentOperation(
        client, row.project_id, id, 'receive_project_payment_in_cash',
        { intentId }, 'Pagamento recebido por fora da Tenka',
      );
      if (!queued) {
        await client.query('delete from public.payment_receipt_intents where id = $1', [intentId]);
        return 'in-progress' as const;
      }
      await client.query(
        `update public.project_payments set external_receipt_pending_at = now() where id = $1`,
        [id],
      );
      await client.query(
        `insert into public.project_activity (project_id, actor_id, action, metadata)
         values ($1,$2,'pagamento_baixa_manual',$3::jsonb)`,
        [row.project_id, req.userId, JSON.stringify({
          scope: 'projeto', paymentName: row.name, amountCents: Number(row.amount_cents),
          paymentDate: parsed.data.paymentDate, asaasPaymentId: row.asaas_payment_id,
          receiptIntentId: intentId, status: 'queued',
        })],
      );
      return { intentId };
    });
    if (claim === 'missing') return reply.code(404).send({ error: 'pagamento-inexistente' });
    if (claim === 'not-synced') return reply.code(409).send({ error: 'cobranca-nao-sincronizada' });
    if (claim === 'archiving') return reply.code(409).send({ error: 'projeto-em-arquivamento' });
    if (claim === 'not-open') return reply.code(409).send({ error: 'cobranca-nao-esta-em-aberto' });
    if (claim === 'in-progress') return reply.code(409).send({ error: 'baixa-manual-em-andamento' });
    financeWorker.kick();
    return reply.code(202).send({ queued: true, intentId: claim.intentId, awaitingWebhook: true });
  });

  // Materializa o pagamento único exibido para projetos que ainda não têm
  // etapas. Até a primeira confirmação ele é apenas uma projeção no overview.
  app.put('/projects/:id/project-payment', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = defaultPaymentSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    if (parsed.data.generateCharge) return reply.code(409).send({ error: 'descreva-no-plano-e-use-link-tenka' });
    try {
      const result = await withActor(req.userId!, async (client) => {
        const project = await client.query<{
          value_cents: number; client_id: string | null; cpf_cnpj: string | null;
        }>(
          `select p.value_cents, p.client_id, c.cpf_cnpj
             from public.projects p
             left join public.clients c on c.id = p.client_id and c.archived_at is null
            where p.id = $1 and p.archived_at is null
              and p.archive_requested_at is null for update of p`, [id]);
        if (!project.rows[0]) return 'missing' as const;
        const existing = await client.query(
          'select 1 from public.project_payments where project_id = $1 limit 1', [id]);
        if (existing.rows[0]) return 'has-plan' as const;
        const effectiveDueDate = parsed.data.dueDate
          ?? (parsed.data.generateCharge
            ? (await client.query<{ today: string }>(
              "select timezone('America/Sao_Paulo', current_timestamp)::date as today",
            )).rows[0]?.today ?? null
            : null);
        const { rows } = await client.query(
          `insert into public.project_payments
             (project_id, name, description, amount_cents, due_date, paid_at,
              payment_date, status, position, created_by)
           values ($1,'Pagamento do projeto','',$2,$3,
                   case when $4 then coalesce($6::date::timestamptz, now()) else null end,
                   case when $4 then coalesce($6::date,
                     timezone('America/Sao_Paulo', current_timestamp)::date) else null end,
                   case when $4 then 'paid' else 'pending' end,0,$5)
           returning *`,
          [id, project.rows[0].value_cents, effectiveDueDate, parsed.data.paid, req.userId,
            parsed.data.paymentDate ?? null],
        );
        await client.query(
          "update public.projects set financial_plan_status = 'active' where id = $1",
          [id],
        );
        await client.query(
          `insert into public.project_activity (project_id, actor_id, action, metadata)
           values ($1,$2,$3,$4::jsonb)`,
          [id, req.userId, parsed.data.paid ? 'pagamento_baixa_local' : 'pagamento_projeto_atualizado',
            JSON.stringify({
            source: 'tenka-local',
            paymentName: 'Pagamento do projeto', from: 'pending',
            amountCents: Number(project.rows[0].value_cents),
            to: parsed.data.paid ? 'paid' : 'pending',
            paymentDate: parsed.data.paymentDate ?? null,
          })],
        );
        return { payment: rows[0], queued: false, billingIssue: null, dueDate: effectiveDueDate };
      });
      if (result === 'missing') return reply.code(404).send({ error: 'projeto-inexistente' });
      if (result === 'has-plan') return reply.code(409).send({ error: 'projeto-ja-possui-plano' });
      if (result.queued) financeWorker.kick();
      return reply.send(result);
    } catch (error) {
      return sendDbError(error, reply);
    }
  });

  // Webhook público: autenticado pelo token que o próprio Asaas envia.
  app.post('/webhooks/asaas', async (req, reply) => {
    if (!env.asaasWebhookToken) return reply.code(503).send({ error: 'webhook-nao-configurado' });
    if (!sameWebhookToken(req.headers['asaas-access-token'], env.asaasWebhookToken)) {
      return reply.code(401).send({ error: 'token-invalido' });
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const eventId = typeof body.id === 'string' ? body.id : '';
    const eventType = typeof body.event === 'string' ? body.event : '';
    if (!eventId || !eventType) return reply.code(400).send({ error: 'evento-invalido' });
    const payment = body.payment && typeof body.payment === 'object'
      ? body.payment as Record<string, unknown>
      : null;
    const subscription = body.subscription && typeof body.subscription === 'object'
      ? body.subscription as Record<string, unknown>
      : null;
    const checkout = body.checkout && typeof body.checkout === 'object'
      ? body.checkout as Record<string, unknown>
      : null;
    const eventAt = asaasEventDate(typeof body.dateCreated === 'string' ? body.dateCreated : '');
    await getPool().query(
      `insert into public.asaas_webhook_events
         (provider_event_id,event_type,payload,payment_id,subscription_id,checkout_id,event_at)
       values ($1,$2,$3::jsonb,$4,$5,$6,$7::timestamptz)
       on conflict (provider_event_id) do nothing`,
      [eventId, eventType, JSON.stringify(body),
        typeof payment?.id === 'string' ? payment.id : null,
        typeof payment?.subscription === 'string' ? payment.subscription
          : typeof subscription?.id === 'string' ? subscription.id : null,
        typeof checkout?.id === 'string' ? checkout.id : null,
        eventAt],
    );
    financeWorker.kick();
    return reply.send({ received: true });
  });

  // --- Serviços recorrentes do cliente (além da hospedagem) -----------------
  // CRUD isolado; a materialização na cobrança consolidada é etapa à parte.

  // Serviços dos projetos vivos. Rascunhos entram apenas na projeção solicitada
  // pela Carteira; os demais indicadores continuam usando somente os ativos.
  app.get('/admin/finance/client-services', adminOnly, async (req, reply) => {
    const includeDrafts = (req.query as { includeDrafts?: string }).includeDrafts === 'true';
    // Pausados vêm só para a lista de Mensalidades poder reativá-los; não contam no previsto.
    const includePaused = (req.query as { includePaused?: string }).includePaused === 'true';
    const { rows } = await getPool().query(
      `select cs.id, cs.project_id, cs.name, cs.amount_cents, cs.frequency, cs.status, cs.tracking_only,
              cs.next_due_date::text as next_due_date,
              coalesce((
                select min(sp.due_date) from public.subscription_payments sp
                 where sp.client_service_id = cs.id
              ), cs.next_due_date)::text as first_due_date
         from public.client_services cs
         join public.projects p on p.id = cs.project_id
        where (cs.status = 'active' or ($1::boolean and cs.status = 'draft') or ($2::boolean and cs.status = 'paused'))
          and p.archived_at is null`,
      [includeDrafts, includePaused],
    );
    return reply.send({ services: rows });
  });

  app.get('/projects/:id/services', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const project = await getPool().query<{
      client_id: string | null;
      central_due_day: number | null;
      central_billing_type: 'BOLETO' | 'CREDIT_CARD' | 'PIX' | null;
      subscription_due_day: number | null;
      project_due_day: number | null;
      has_subscription: boolean;
    }>(
      `select p.client_id, p.due_day as project_due_day,
              bs.due_day as central_due_day, bs.billing_type as central_billing_type,
              ps.due_day as subscription_due_day, (ps.id is not null) as has_subscription
         from public.projects p
         left join public.client_recurring_billing_settings bs on bs.client_id = p.client_id
         left join public.project_subscriptions ps on ps.project_id = p.id
        where p.id = $1 and p.archived_at is null`, [id],
    );
    if (!project.rows[0]) return reply.code(404).send({ error: 'projeto-inexistente' });
    const { rows } = await getPool().query(
      `select id, project_id, name, description, amount_cents, frequency, billing_type,
              due_day, next_due_date, status, started_at, ended_at, created_at, updated_at
         from public.client_services
        where project_id = $1
        order by (status = 'active') desc, next_due_date, lower(name)`,
      [id],
    );
    const source = project.rows[0];
    const billing = resolveRecurringBilling({
      centralDueDay: source.central_due_day,
      centralBillingType: source.central_billing_type,
      subscriptionDueDay: source.subscription_due_day,
      projectDueDay: source.project_due_day,
      hasSubscription: source.has_subscription,
    });
    return reply.send({
      services: rows,
      billing,
      billingConfigured: Boolean(source.central_due_day && source.central_billing_type),
    });
  });

  // Configuração financeira única do cliente. Ela é feita fora do formulário
  // do serviço e não cria nem altera assinaturas/cobranças no Asaas.
  app.put('/projects/:id/recurring-billing', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = clientRecurringBillingSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const data = parsed.data;
    try {
      const result = await withActor(req.userId!, async (client) => {
        const project = await client.query<{ client_id: string | null }>(
          `select client_id from public.projects
            where id = $1 and archived_at is null and archive_requested_at is null for update`, [id]);
        const clientId = project.rows[0]?.client_id;
        if (!clientId) return 'missing-client' as const;
        await client.query('select id from public.clients where id = $1 for update', [clientId]);
        await client.query(
          `insert into public.client_recurring_billing_settings
             (client_id, due_day, billing_type, created_by, updated_by)
           values ($1,$2,$3,$4,$4)
           on conflict (client_id) do update
             set due_day = excluded.due_day, billing_type = excluded.billing_type, updated_by = excluded.updated_by`,
          [clientId, data.dueDay, data.billingType, req.userId],
        );
        const today = (await client.query<{ today: string }>(
          "select timezone('America/Sao_Paulo', current_timestamp)::date as today",
        )).rows[0]?.today;
        if (!today) throw new Error('Falha ao calcular a data de cobrança.');
        // Reancora somente serviços ainda não materializados. Competências com
        // cobrança existente ficam imutáveis, inclusive as já pagas.
        const services = await client.query<{ id: string; next_due_date: string }>(
          `select cs.id, cs.next_due_date::text
             from public.client_services cs
             join public.projects p on p.id = cs.project_id
            where p.client_id = $1 and cs.status in ('active','draft')
              and not exists (
                select 1 from public.subscription_payments sp
                 where sp.client_service_id = cs.id
                   and sp.competence = date_trunc('month', cs.next_due_date)::date
              )
            for update of cs`, [clientId],
        );
        for (const service of services.rows) {
          const base = service.next_due_date >= today ? service.next_due_date : today;
          await client.query(
            `update public.client_services
                set due_day = $2, billing_type = $3, next_due_date = $4::date
              where id = $1`,
            [service.id, data.dueDay, data.billingType, centralDueOnOrAfter(data.dueDay, base)],
          );
        }
        const subscriptions = await client.query<{
          id: string; next_due_date: string; delivery_date: string | null;
        }>(
          `select ps.id, ps.next_due_date::text,
                  timezone('America/Sao_Paulo', p.finalized_at)::date::text as delivery_date
             from public.project_subscriptions ps
             join public.projects p on p.id = ps.project_id
            where p.client_id = $1
              and not exists (select 1 from public.finance_subscription_links l
                where l.subscription_id = ps.id and l.revoked_at is null)
              and not exists (
                select 1 from public.subscription_payments sp
                 where sp.subscription_id = ps.id
                   and sp.competence = date_trunc('month', ps.next_due_date)::date
              )
            for update of ps`, [clientId],
        );
        for (const subscription of subscriptions.rows) {
          const eligibility = subscription.delivery_date
            ? firstHostingDueDate(subscription.delivery_date)
            : subscription.next_due_date;
          const nextDueDate = centralDueOnOrAfter(data.dueDay, eligibility);
          await client.query(
            `update public.project_subscriptions
                set due_day = $2, billing_type = $3, next_due_date = $4::date,
                    first_due_date = case when delivery_triggered_at is not null then $4::date else first_due_date end
              where id = $1`,
            [subscription.id, data.dueDay, data.billingType, nextDueDate],
          );
        }
        // `projects.due_day` ainda alimenta telas e fluxos legados. Mantemos
        // esse espelho alinhado, mas a configuração central continua sendo a
        // única fonte editável e não é criado nenhum registro adicional.
        const mirroredProjects = await client.query(
          `update public.projects p
              set due_day = $2
            where p.client_id = $1
              and exists (
                select 1 from public.project_subscriptions ps where ps.project_id = p.id
              )`,
          [clientId, data.dueDay],
        );
        await client.query(
          `insert into public.project_activity (project_id, actor_id, action, metadata)
           values ($1,$2,'configuracao_cobranca_recorrente',$3::jsonb)`,
          [id, req.userId, JSON.stringify({ dueDay: data.dueDay, billingType: data.billingType,
            rebasedServiceCount: services.rows.length,
            rebasedSubscriptionCount: subscriptions.rows.length,
            mirroredProjectCount: mirroredProjects.rowCount ?? 0 })],
        );
        return { rebasedServiceCount: services.rows.length };
      });
      if (result === 'missing-client') return reply.code(409).send({ error: 'cliente-obrigatorio' });
      return reply.send({ billing: { dueDay: data.dueDay, billingType: data.billingType }, ...result });
    } catch (error) {
      return sendDbError(error, reply);
    }
  });

  app.post('/projects/:id/services/preview', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = z.object({
      amountCents: z.number().int().nonnegative(), frequency: serviceFrequencyEnum,
      startMode: z.enum(['next', 'current', 'scheduled']).default('next'),
      startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), serviceId: z.string().uuid().optional(),
    }).safeParse(req.body);
    if (!parsed.success || (parsed.data.startMode === 'scheduled' && !parsed.data.startDate)) {
      return reply.code(400).send({ error: 'invalid-body' });
    }
    const data = parsed.data;
    const context = await getPool().query<{
      client_id: string | null; central_due_day: number | null;
      central_billing_type: 'BOLETO' | 'CREDIT_CARD' | 'PIX' | null;
      subscription_due_day: number | null; project_due_day: number | null;
      subscription_next_due_date: string | null; has_subscription: boolean;
      today: string; delivery_date: string | null;
    }>(
      `select p.client_id, bs.due_day as central_due_day,
              bs.billing_type as central_billing_type,
              ps.due_day as subscription_due_day, p.due_day as project_due_day,
              ps.next_due_date::text as subscription_next_due_date,
              (ps.id is not null) as has_subscription,
              timezone('America/Sao_Paulo', current_timestamp)::date::text as today,
              timezone('America/Sao_Paulo', p.finalized_at)::date::text as delivery_date
         from public.projects p
         left join public.client_recurring_billing_settings bs on bs.client_id = p.client_id
         left join public.project_subscriptions ps on ps.project_id = p.id
        where p.id = $1 and p.archived_at is null`, [id],
    );
    const source = context.rows[0];
    if (!source) return reply.code(404).send({ error: 'projeto-inexistente' });
    const billing = resolveRecurringBilling({
      centralDueDay: source.central_due_day,
      centralBillingType: source.central_billing_type,
      subscriptionDueDay: source.subscription_due_day,
      projectDueDay: source.project_due_day,
      hasSubscription: source.has_subscription,
    });
    if (!source.client_id || !billing) {
      return reply.code(409).send({ error: 'cobranca-recorrente-nao-configurada' });
    }
    if (data.startMode === 'scheduled'
      && !isScheduledStartWithinMonths(source.today, data.startDate!, 3)) {
      return reply.code(400).send({ error: 'inicio-fora-do-limite' });
    }
    const hostingDueDate = source.subscription_next_due_date
      ?? (source.delivery_date ? centralDueOnOrAfter(billing.dueDay, firstHostingDueDate(source.delivery_date)) : null);
    const currentDueDate = serviceStartDueDate({
      dueDay: billing.dueDay, startMode: 'current', today: source.today, hostingDueDate,
    });
    let dueDate = serviceStartDueDate({
      dueDay: billing.dueDay, startMode: data.startMode, today: source.today,
      hostingDueDate, startDate: data.startDate,
    });
    const batches = await getPool().query<{ due_date: string }>(
      `select due_date::text from public.client_billing_batches
        where client_id = $1 and due_date = any($2::date[]) and status <> 'cancelled'`,
      [source.client_id, [...new Set([currentDueDate, dueDate])]],
    );
    const emittedDates = new Set(batches.rows.map((row) => row.due_date));
    const currentAvailable = !emittedDates.has(currentDueDate);
    if (data.startMode !== 'current' && emittedDates.has(dueDate)) {
      dueDate = followingCentralDueDate(billing.dueDay, dueDate);
    }
    const totals = await getPool().query<{ total: string }>(
      `select coalesce(sum(amount_cents), 0)::text as total from (
         select cs.amount_cents
           from public.client_services cs
           join public.projects p on p.id = cs.project_id
          where p.client_id = $1 and cs.status = 'active' and cs.next_due_date = $2::date
            and ($3::uuid is null or cs.id <> $3::uuid)
         union all
         select ps.amount_cents
           from public.project_subscriptions ps
           join public.projects p on p.id = ps.project_id
          where p.client_id = $1 and p.subscription_active
            and ps.app_managed and ps.status = 'active' and ps.next_due_date = $2::date
            and ps.due_day = $4 and ps.billing_type = $5
       ) eligible`,
      [source.client_id, dueDate, data.serviceId ?? null, billing.dueDay, billing.billingType],
    );
    return reply.send({
      billing, dueDate,
      currentAmountCents: Number(totals.rows[0]?.total ?? 0), newServiceAmountCents: data.amountCents,
      totalAmountCents: Number(totals.rows[0]?.total ?? 0) + data.amountCents,
      currentAvailable, emitted: !currentAvailable,
    });
  });

  app.post('/projects/:id/services', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = clientServiceCreateSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const data = parsed.data;
    try {
      const service = await withActor(req.userId!, async (client) => {
        const project = await client.query<{
          id: string; client_id: string | null; central_due_day: number | null;
          central_billing_type: 'BOLETO' | 'CREDIT_CARD' | 'PIX' | null;
          subscription_due_day: number | null; project_due_day: number | null;
          subscription_next_due_date: string | null; has_subscription: boolean;
          today: string; delivery_date: string | null;
        }>(
          `select p.id, p.client_id, bs.due_day as central_due_day,
                  bs.billing_type as central_billing_type,
                  ps.due_day as subscription_due_day, p.due_day as project_due_day,
                  ps.next_due_date::text as subscription_next_due_date,
                  (ps.id is not null) as has_subscription,
                  timezone('America/Sao_Paulo', current_timestamp)::date::text as today
                  , timezone('America/Sao_Paulo', p.finalized_at)::date::text as delivery_date
             from public.projects p
             left join public.client_recurring_billing_settings bs on bs.client_id = p.client_id
             left join public.project_subscriptions ps on ps.project_id = p.id
             where p.id = $1 and p.archived_at is null and p.archive_requested_at is null`, [id]);
        const source = project.rows[0];
        if (!source) return 'missing' as const;
        if (data.startMode === 'scheduled'
          && !isScheduledStartWithinMonths(source.today, data.startDate!, 3)) {
          return 'scheduled-out-of-range' as const;
        }
        const billing = resolveRecurringBilling({
          centralDueDay: source.central_due_day,
          centralBillingType: source.central_billing_type,
          subscriptionDueDay: source.subscription_due_day,
          projectDueDay: source.project_due_day,
          hasSubscription: source.has_subscription,
        });
        if (!source.client_id || !billing) return 'unconfigured' as const;
        const hostingDueDate = source.subscription_next_due_date
          ?? (source.delivery_date ? centralDueOnOrAfter(billing.dueDay, firstHostingDueDate(source.delivery_date)) : null);
        let nextDueDate = serviceStartDueDate({
          dueDay: billing.dueDay, startMode: data.startMode, today: source.today,
          hostingDueDate, startDate: data.startDate,
        });
        const batch = await client.query(
          `select 1 from public.client_billing_batches
            where client_id = $1 and due_date = $2::date and status <> 'cancelled' limit 1`,
            [source.client_id, nextDueDate],
        );
        if (data.startMode === 'current' && batch.rows[0]) return 'current-locked' as const;
        if (data.startMode !== 'current' && batch.rows[0]) {
          nextDueDate = followingCentralDueDate(billing.dueDay, nextDueDate);
        }
        const effectiveStatus = 'draft';
        const inserted = await client.query<{ id: string }>(
          `insert into public.client_services
             (project_id, name, description, amount_cents, frequency, billing_type,
              due_day, next_due_date, status, started_at, created_by, updated_by)
           values ($1,$2,$3,$4,$5,$6,$7,$8::date,$9,
                   case when $9 = 'active' then now() end,$10,$10)
           returning id`,
          [id, data.name, data.description, data.amountCents, data.frequency,
            billing.billingType, billing.dueDay, nextDueDate, effectiveStatus, req.userId],
        );
        await client.query(
          `insert into public.project_activity (project_id, actor_id, action, metadata)
           values ($1,$2,'servico_criado',$3::jsonb)`,
          [id, req.userId, JSON.stringify({
            serviceId: inserted.rows[0]!.id, name: data.name,
            amountCents: data.amountCents, frequency: data.frequency,
            dueDay: billing.dueDay, billingType: billing.billingType, nextDueDate, status: effectiveStatus,
          })],
        );
        return inserted.rows[0]!;
      });
      if (service === 'missing') return reply.code(404).send({ error: 'projeto-inexistente' });
      if (service === 'unconfigured') return reply.code(409).send({ error: 'cobranca-recorrente-nao-configurada' });
      if (service === 'scheduled-out-of-range') return reply.code(400).send({ error: 'inicio-fora-do-limite' });
      if (service === 'current-locked') return reply.code(409).send({ error: 'ciclo-atual-ja-emitido' });
      return reply.code(201).send({ id: service.id });
    } catch (error) {
      return sendDbError(error, reply);
    }
  });

  app.patch('/services/:serviceId', adminOnly, async (req, reply) => {
    const { serviceId } = req.params as { serviceId: string };
    const parsed = clientServiceUpdateSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const data = parsed.data;
    try {
      const result = await withActor(req.userId!, async (client) => {
        const current = await client.query<{
          project_id: string; status: ClientServiceStatus; name: string;
          amount_cents: number; frequency: string; due_day: number;
        }>(
          `select project_id, status, name, amount_cents, frequency, due_day
             from public.client_services where id = $1 for update`, [serviceId]);
        const service = current.rows[0];
        if (!service) return 'missing' as const;
        // Encerrado/arquivado não se edita: preserva o registro financeiro.
        if (service.status === 'ended' || service.status === 'archived') return 'locked' as const;
        const updated = await client.query(
          `update public.client_services set
             name = coalesce($2, name),
             description = coalesce($3, description),
             amount_cents = coalesce($4, amount_cents),
             frequency = coalesce($5, frequency)
           where id = $1`,
          [serviceId, data.name ?? null, data.description ?? null, data.amountCents ?? null, data.frequency ?? null],
        );
        if (updated.rowCount === 0) return 'missing' as const;
        await client.query(
          `insert into public.project_activity (project_id, actor_id, action, metadata)
           values ($1,$2,'servico_alterado',$3::jsonb)`,
          [service.project_id, req.userId, JSON.stringify({
            serviceId,
            previous: { amountCents: service.amount_cents, frequency: service.frequency, dueDay: service.due_day },
            next: { amountCents: data.amountCents, frequency: data.frequency },
            reason: data.reason ?? null,
          })],
        );
        return 'ok' as const;
      });
      if (result === 'missing') return reply.code(404).send({ error: 'servico-inexistente' });
      if (result === 'locked') return reply.code(409).send({ error: 'servico-encerrado' });
      return reply.send({ saved: true });
    } catch (error) {
      return sendDbError(error, reply);
    }
  });

  app.post('/services/:serviceId/transition', adminOnly, async (req, reply) => {
    const { serviceId } = req.params as { serviceId: string };
    const parsed = clientServiceTransitionSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const target: ClientServiceStatus = parsed.data.action === 'pause' ? 'paused'
      : parsed.data.action === 'reactivate' ? 'active'
      : parsed.data.action === 'end' ? 'ended' : 'archived';
    try {
      const result = await withActor(req.userId!, async (client) => {
        const current = await client.query<{ project_id: string; status: ClientServiceStatus }>(
          `select project_id, status from public.client_services where id = $1 for update`, [serviceId]);
        const service = current.rows[0];
        if (!service) return 'missing' as const;
        if (!canTransitionClientService(service.status, target)) return 'invalid-transition' as const;
        await client.query(
          `update public.client_services
              set status = $2,
                  ended_at = case when $2 = 'ended' then now() else ended_at end,
                  started_at = case when $2 = 'active' then coalesce(started_at, now()) else started_at end
            where id = $1`,
          [serviceId, target],
        );
        await client.query(
          `insert into public.project_activity (project_id, actor_id, action, metadata)
           values ($1,$2,'servico_status',$3::jsonb)`,
          [service.project_id, req.userId, JSON.stringify({
            serviceId, from: service.status, to: target, reason: parsed.data.reason ?? null,
          })],
        );
        return 'ok' as const;
      });
      if (result === 'missing') return reply.code(404).send({ error: 'servico-inexistente' });
      if (result === 'invalid-transition') return reply.code(409).send({ error: 'transicao-invalida' });
      return reply.send({ status: target });
    } catch (error) {
      return sendDbError(error, reply);
    }
  });
}
