import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { adminOnly } from '../auth/middleware';
import { getPool, withActor } from '../db/pool';
import { hasAsaas } from '../env';
import { financeWorker } from '../finance/worker';
import { queueProjectPaymentOperation } from '../finance/queue';
import { projectStageDescription } from '../finance/projectStageDescription';
import { applyLinkContact, contactInput } from '../finance/clientContact';
import { centsToReais, createPreference, mpConfig } from '../payments/mercadopago';
import { isPublicHttps, notificationUrl, SITE_URL } from '../store/checkout';

const idSchema = z.string().uuid();
const tokenSchema = z.string().regex(/^[0-9a-f]{48}$/i);

interface LinkRow {
  id: string;
  token: string;
  method: 'pix' | 'card' | null;
  checkout_state: 'open' | 'creating' | 'ready' | 'uncertain';
  billing_description: string | null;
  mp_checkout_url: string;
  project_payment_id: string;
  project_id: string;
  project_name: string;
  project_description: string;
  payment_name: string;
  description: string;
  amount_cents: number;
  due_date: string | null;
  status: string;
  sync_status: string;
  asaas_payment_id: string | null;
  mp_payment_id: string | null;
  payment_url: string;
  financial_plan_status: string;
  archived_at: string | null;
  archive_requested_at: string | null;
  client_name: string;
  client_email: string;
  client_id: string | null;
  client_cpf_cnpj: string | null;
}

const LINK_SELECT = `select l.id, l.token, l.method, l.checkout_state, l.mp_checkout_url,
    l.billing_description,
    l.project_payment_id, pp.project_id, p.name as project_name,
    p.description as project_description,
    pp.name as payment_name, pp.description, pp.amount_cents,
    pp.due_date::text as due_date, pp.status, pp.sync_status,
    pp.asaas_payment_id, pp.mp_payment_id, pp.payment_url,
    p.financial_plan_status, p.archived_at, p.archive_requested_at,
    c.name as client_name, coalesce(nullif(trim(c.email), ''), l.contact_email) as client_email, c.id as client_id,
    c.cpf_cnpj as client_cpf_cnpj
  from public.finance_project_payment_links l
  join public.project_payments pp on pp.id = l.project_payment_id
  join public.projects p on p.id = pp.project_id
  left join public.clients c on c.id = p.client_id and c.archived_at is null`;

function publicLink(row: LinkRow) {
  const payable = ['pending', 'overdue'].includes(row.status) && row.financial_plan_status === 'active'
    && !row.archived_at && !row.archive_requested_at;
  return {
    project: row.project_name,
    item: row.payment_name,
    description: row.billing_description?.trim() || projectStageDescription({
      projectName: row.project_name, projectDescription: row.project_description,
      stageName: row.payment_name, stageDescription: row.description,
    }),
    amountCents: Number(row.amount_cents),
    dueDate: row.due_date,
    missing: row.client_id ? [
      ...(row.client_email?.trim() ? [] : ['email']),
      ...((row.client_cpf_cnpj ?? '').replace(/\D/g, '') ? [] : ['document']),
    ] : [],
    status: row.status,
    method: row.method,
    checkoutState: row.method === 'pix' && row.payment_url ? 'ready' : row.checkout_state,
    checkoutUrl: payable
      ? row.method === 'pix' ? row.payment_url || null : row.mp_checkout_url || null
      : null,
  };
}

export async function financePaymentLinkRoutes(app: FastifyInstance): Promise<void> {
  app.post('/project-payments/:id/tenka-link', adminOnly, async (req, reply) => {
    const parsed = idSchema.safeParse((req.params as { id: string }).id);
    if (!parsed.success) return reply.code(404).send({ error: 'pagamento-inexistente' });
    const result = await withActor(req.userId!, async (client) => {
      const payment = await client.query<{
        id: string; kind: string; status: string;
        due_date: string | null; sync_status: string; asaas_payment_id: string | null;
        financial_plan_status: string; archived_at: string | null;
        archive_requested_at: string | null; client_id: string | null;
      }>(`select pp.id, pp.kind, pp.status, pp.due_date,
                    pp.sync_status, pp.asaas_payment_id, p.financial_plan_status,
                    p.archived_at, p.archive_requested_at, p.client_id
               from public.project_payments pp join public.projects p on p.id = pp.project_id
              where pp.id = $1 for update of pp`, [parsed.data]);
      const row = payment.rows[0];
      if (!row) return 'missing' as const;
      if (!row.client_id) return 'client' as const;
      if (row.kind !== 'stage' || !['pending', 'overdue'].includes(row.status)
        || row.financial_plan_status !== 'active' || row.archived_at || row.archive_requested_at) {
        return 'unavailable' as const;
      }
      const existing = await client.query<{ id: string; token: string }>(
        `select id, token from public.finance_project_payment_links
          where project_payment_id = $1 and revoked_at is null for update`, [row.id]);
      if (existing.rows[0]) return existing.rows[0];
      if (row.asaas_payment_id || row.sync_status !== 'local') {
        return 'already-issued' as const;
      }
      const other = await client.query(
        `select 1 from public.project_payment_checkout_sessions
          where project_payment_id = $1 and status in ('queued','active','uncertain')
         union all
         select 1 from public.client_billing_batch_items bi
          join public.client_billing_batches b on b.id = bi.batch_id
          where bi.project_payment_id = $1 and bi.status = 'active'
            and b.status not in ('cancelled','failed')
         union all
         select 1 from public.asaas_operations ao
          where ao.project_payment_id = $1 and ao.kind in ('create_project_charge','create_project_checkout')
            and ao.status in ('pending','processing','uncertain')
         union all
         select 1 from public.finance_client_link_items li join public.finance_client_links cl on cl.id = li.link_id
          where li.project_payment_id = $1 and cl.status = 'open' limit 1`, [row.id]);
      if (other.rows[0]) return 'already-issued' as const;
      const inserted = await client.query<{ id: string; token: string }>(
        `insert into public.finance_project_payment_links(project_payment_id, created_by)
         values ($1,$2) returning id, token`, [row.id, req.userId]);
      return inserted.rows[0]!;
    });
    if (typeof result === 'string') {
      const errors: Record<string, string> = {
        missing: 'pagamento-inexistente',
        client: 'cliente-obrigatorio',
        unavailable: 'pagamento-indisponivel', 'already-issued': 'cobranca-ja-emitida',
      };
      return reply.code(result === 'missing' ? 404 : 409).send({ error: errors[result] });
    }
    return reply.send({ url: `${SITE_URL}/cobrar/${result.token}` });
  });

  app.get('/finance/payment-links/:token', async (req, reply) => {
    const token = tokenSchema.safeParse((req.params as { token: string }).token);
    if (!token.success) return reply.code(404).send({ error: 'link-invalido' });
    const found = await getPool().query<LinkRow>(
      `${LINK_SELECT} where l.token = $1 and l.revoked_at is null`, [token.data]);
    const row = found.rows[0];
    if (!row) return reply.code(404).send({ error: 'link-invalido' });
    reply.header('Cache-Control', 'no-store');
    return reply.send(publicLink(row));
  });

  app.post('/finance/payment-links/:token/choose', async (req, reply) => {
    const token = tokenSchema.safeParse((req.params as { token: string }).token);
    const choice = z.object({ method: z.enum(['pix', 'card']) }).merge(contactInput).safeParse(req.body);
    if (!token.success) return reply.code(404).send({ error: 'link-invalido' });
    if (!choice.success) return reply.code(400).send({ error: 'metodo-invalido' });
    if (choice.data.method === 'pix' && !hasAsaas) {
      return reply.code(503).send({ error: 'pix-indisponivel' });
    }
    if (choice.data.method === 'card' && !mpConfig()) {
      return reply.code(503).send({ error: 'cartao-indisponivel' });
    }
    const selected = await withActor(null, async (client) => {
      const found = await client.query<LinkRow>(
        `${LINK_SELECT} where l.token = $1 and l.revoked_at is null for update of l, pp`,
        [token.data]);
      const row = found.rows[0];
      if (!row) return 'missing' as const;
      if (!row.due_date) return 'due-date' as const;
      if (!['pending', 'overdue'].includes(row.status) || row.financial_plan_status !== 'active'
        || row.archived_at || row.archive_requested_at) return 'unavailable' as const;
      const billingDescription = row.billing_description?.trim() || projectStageDescription({
        projectName: row.project_name, projectDescription: row.project_description,
        stageName: row.payment_name, stageDescription: row.description,
      });
      if (!billingDescription) return 'description' as const;
      if (row.method && row.method !== choice.data.method) return 'method-locked' as const;
      if (row.asaas_payment_id && choice.data.method !== 'pix') return 'method-locked' as const;
      if (row.mp_payment_id && choice.data.method !== 'card') return 'method-locked' as const;
      if (row.client_id && (choice.data.email || choice.data.cpfCnpj)) {
        // O cliente completa no próprio link o que faltava para esta cobrança.
        await applyLinkContact(client, { table: 'finance_project_payment_links', id: row.id }, row.client_id, choice.data);
        if (!row.client_email?.trim()) row.client_email = choice.data.email ?? '';
        if (!(row.client_cpf_cnpj ?? '').replace(/\D/g, '')) row.client_cpf_cnpj = choice.data.cpfCnpj ?? '';
      }
      if (choice.data.method === 'pix') {
        if (row.method === 'pix') return row;
        if (!row.client_id || !(row.client_cpf_cnpj ?? '').replace(/\D/g, '')) {
          return 'document' as const;
        }
        const queued = await queueProjectPaymentOperation(
          client, row.project_id, row.project_payment_id, 'create_project_charge',
          {}, 'Pix escolhido no link Tenka', true);
        if (!queued) return 'already-issued' as const;
        await client.query(
          `update public.project_payments set billing_type = 'PIX', sync_status = 'queued',
                  sync_error = null where id = $1`, [row.project_payment_id]);
        await client.query(
          `update public.finance_project_payment_links
              set method = 'pix', checkout_state = 'creating', billing_description = $2
            where id = $1`, [row.id, billingDescription]);
        return { ...row, method: 'pix' as const, checkout_state: 'creating' as const,
          billing_description: billingDescription };
      }
      if (!row.client_email?.trim()) return 'email' as const;
      if (row.method === 'card' && row.checkout_state === 'uncertain') {
        return 'checkout-uncertain' as const;
      }
      if (row.method === 'card' && row.checkout_state === 'creating') {
        return { ...row, method: 'card' as const, createPreference: false };
      }
      if (row.method === 'card' && row.mp_checkout_url) {
        return { ...row, method: 'card' as const, createPreference: false };
      }
      if (!row.method) {
        await client.query(
          `update public.finance_project_payment_links
              set method = 'card', checkout_state = 'creating', billing_description = $2
            where id = $1`, [row.id, billingDescription]);
        await client.query(
          `update public.project_payments set billing_type = 'CREDIT_CARD',
                  sync_status = 'queued', provider_status = 'MP_CHECKOUT_PENDING'
            where id = $1`, [row.project_payment_id]);
      }
      if (row.method === 'card') {
        await client.query(
          `update public.finance_project_payment_links set checkout_state = 'creating' where id = $1`,
          [row.id]);
      }
      return { ...row, method: 'card' as const, createPreference: true,
        billing_description: billingDescription };
    });
    if (typeof selected === 'string') {
      const errors: Record<string, string> = {
        missing: 'link-invalido', description: 'descricao-cobranca-obrigatoria',
        'due-date': 'vencimento-obrigatorio',
        unavailable: 'pagamento-indisponivel', 'method-locked': 'metodo-ja-escolhido',
        document: 'cpf-cnpj-obrigatorio', email: 'email-obrigatorio',
        'already-issued': 'cobranca-ja-em-processamento',
        'checkout-uncertain': 'checkout-incerto-revisao-necessaria',
      };
      return reply.code(selected === 'missing' ? 404 : 409).send({ error: errors[selected] });
    }
    if (selected.method === 'pix') {
      financeWorker.kick();
      return reply.send(publicLink(selected));
    }
    if (!('createPreference' in selected) || !selected.createPreference) {
      return reply.send(publicLink(selected));
    }
    const backUrl = `${SITE_URL}/cobrar/${selected.token}`;
    const notify = notificationUrl();
    try {
      const preference = await createPreference({
        items: [{ id: selected.project_payment_id,
          title: selected.billing_description?.trim() || projectStageDescription({
            projectName: selected.project_name, projectDescription: selected.project_description,
            stageName: selected.payment_name, stageDescription: selected.description,
          }), quantity: 1,
          unit_price: centsToReais(selected.amount_cents), currency_id: 'BRL' }],
        external_reference: `finance-project:${selected.id}`,
        payer: { name: selected.client_name, email: selected.client_email },
        back_urls: { success: backUrl, failure: backUrl, pending: backUrl },
        ...(isPublicHttps(backUrl) ? { auto_return: 'approved' } : {}),
        ...(notify ? { notification_url: notify } : {}),
        payment_methods: {
          excluded_payment_types: [
            { id: 'bank_transfer' }, { id: 'ticket' }, { id: 'debit_card' }, { id: 'prepaid_card' },
          ],
          installments: 6,
        },
        statement_descriptor: 'TENKA',
      }, selected.id);
      await getPool().query(
        `update public.finance_project_payment_links
            set checkout_state = 'ready', mp_preference_id = $2, mp_checkout_url = $3
          where id = $1 and method = 'card'`,
        [selected.id, preference.id, preference.init_point ?? '']);
      return reply.send({ ...publicLink(selected), checkoutState: 'ready',
        checkoutUrl: preference.init_point ?? null });
    } catch (error) {
      await getPool().query(
        `update public.finance_project_payment_links set checkout_state = 'uncertain'
          where id = $1 and mp_preference_id is null`, [selected.id]);
      req.log.error({ err: error, linkId: selected.id }, 'finance.link.checkout_incerto');
      return reply.code(502).send({ error: 'checkout-incerto-revisao-necessaria' });
    }
  });
}
