import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { adminOnly } from '../auth/middleware';
import { getPool, withActor } from '../db/pool';
import { hasAsaas } from '../env';
import { asaas, AsaasError } from '../finance/asaas';
import { followingMonthlyDueDate, nextMonthlyDueDate } from '../finance/dueDate';
import { centsToReais, createPreapproval, mpConfig } from '../payments/mercadopago';
import { notificationUrl, SITE_URL } from '../store/checkout';
import { contactInput, fillMissingClientContact } from '../finance/clientContact';

const uuid = z.string().uuid();
const token = z.string().regex(/^[0-9a-f]{48}$/i);

interface Link {
  id: string; token: string; subscription_id: string; project_id: string;
  project_name: string; description: string; amount_cents: number;
  first_due_date: string; due_day: number; method: 'pix' | 'card' | null;
  checkout_state: 'open' | 'creating' | 'ready' | 'uncertain';
  checkout_url: string; mp_preapproval_id: string | null;
  allowed_method: 'pix' | 'card' | null; method_change_pending: boolean;
  first_payment_id: string | null; payment_status: string | null;
  payment_url: string | null; asaas_payment_id: string | null;
  subscription_status: string; hosting_status: string;
  archived_at: string | null; archive_requested_at: string | null;
  client_id: string | null; client_name: string | null;
  client_email: string | null; client_phone: string | null;
  cpf_cnpj: string | null; asaas_customer_id: string | null;
}

const SELECT = `select l.*, l.first_due_date::text as first_due_date,
    ps.project_id, ps.due_day, ps.status as subscription_status,
    ps.hosting_status, p.name as project_name, p.archived_at, p.archive_requested_at,
    p.client_id, c.name as client_name, c.email as client_email,
    c.phone as client_phone, c.cpf_cnpj, c.asaas_customer_id,
    sp.status as payment_status, sp.payment_url, sp.asaas_payment_id
  from public.finance_subscription_links l
  join public.project_subscriptions ps on ps.id = l.subscription_id
  join public.projects p on p.id = ps.project_id
  left join public.clients c on c.id = p.client_id and c.archived_at is null
  left join public.subscription_payments sp on sp.id = l.first_payment_id`;

function visible(row: Link) {
  const issuedPix = row.method === 'pix' && Boolean(row.asaas_payment_id)
    && ['pending', 'overdue', 'failed'].includes(row.payment_status ?? '');
  const available = !row.archived_at && !row.archive_requested_at
    && !row.method_change_pending && (row.subscription_status !== 'cancelled' || issuedPix);
  const paid = ['confirmed', 'received', 'legacy_paid'].includes(row.payment_status ?? '');
  return {
    project: row.project_name, item: 'Mensalidade', description: row.description,
    amountCents: Number(row.amount_cents), dueDate: row.first_due_date,
    status: paid ? 'paid' : !available ? 'unavailable'
      : row.method === 'card' && row.subscription_status === 'active' ? 'authorized' : 'pending',
    recurringActive: row.subscription_status === 'active',
    method: row.method, allowedMethod: row.allowed_method, checkoutState: row.checkout_state,
    missing: row.client_id ? [
      ...(row.client_email?.trim() ? [] : ['email']),
      ...((row.cpf_cnpj ?? '').replace(/\D/g, '') ? [] : ['document']),
    ] : [],
    checkoutUrl: available && !paid ? row.method === 'pix'
      ? row.payment_url || null : row.checkout_url || null : null,
  };
}

export async function financeSubscriptionLinkRoutes(app: FastifyInstance): Promise<void> {
  app.post('/projects/:id/subscription/tenka-link', adminOnly, async (req, reply) => {
    const id = uuid.safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(404).send({ error: 'projeto-inexistente' });
    if (hasAsaas) {
      try {
        const provider = await asaas.findSubscription(`project-subscription:${id.data}`);
        if (provider) return reply.code(409).send({ error: 'assinatura-existente-no-asaas' });
      } catch (error) {
        req.log.error({ err: error, projectId: id.data }, 'finance.subscription.asaas_lookup_failed');
        return reply.code(502).send({ error: 'assinatura-asaas-nao-verificada' });
      }
    }
    const result = await withActor(req.userId!, async (db) => {
      const found = await db.query<{
        id: string; service_name: string; amount_cents: number; due_day: number;
        next_due_date: string; frequency: string;
        first_due_date: string | null; status: string; asaas_subscription_id: string | null;
        hosting_status: string; finalized_at: string | null; client_id: string | null;
        archived_at: string | null; archive_requested_at: string | null;
      }>(`select ps.id, ps.service_name, ps.amount_cents, ps.due_day, ps.frequency,
          ps.next_due_date::text, ps.first_due_date::text, ps.status,
          ps.asaas_subscription_id, ps.hosting_status, p.finalized_at,
          p.client_id, p.archived_at, p.archive_requested_at
        from public.projects p join public.project_subscriptions ps on ps.project_id = p.id
        where p.id = $1 for update of p, ps`, [id.data]);
      const row = found.rows[0];
      if (!row) return 'missing' as const;
      if (!row.client_id) return 'client' as const;
      if (row.frequency !== 'monthly') return 'frequency' as const;
      if (!row.service_name.trim()) return 'description' as const;
      if (!row.finalized_at && row.hosting_status !== 'legacy') return 'delivery' as const;
      if (row.archived_at || row.archive_requested_at || row.asaas_subscription_id
        || !['inactive', 'draft'].includes(row.status)) return 'unavailable' as const;
      const storeContract = await db.query<{ project_id: string | null }>(
        `select sc.project_id from public.store_charges sc
           join public.store_orders o on o.id = sc.order_id
          where sc.kind = 'subscription' and sc.status = 'paid'
            and coalesce(sc.subscription_status, '') <> 'cancelled'
            and (sc.project_id = $1 or (sc.project_id is null and
              coalesce(o.client_id, (select id from public.clients buyer
                where lower(buyer.email) = lower(o.customer_email)
                  and buyer.archived_at is null)) = $2))
          limit 1`, [id.data, row.client_id]);
      if (storeContract.rows[0]) return storeContract.rows[0].project_id
        ? 'store-contract' as const : 'store-unlinked' as const;
      const existing = await db.query<{ token: string }>(
        'select token from public.finance_subscription_links where subscription_id = $1 and revoked_at is null',
        [row.id]);
      if (existing.rows[0]) return existing.rows[0];
      let due = row.first_due_date ?? row.next_due_date;
      const today = await db.query<{ today: string }>(
        "select timezone('America/Sao_Paulo',now())::date::text as today");
      if (due < today.rows[0]!.today) {
        due = nextMonthlyDueDate(row.due_day);
        await db.query(
          `update public.project_subscriptions set first_due_date = $2::date,
              next_due_date = $2::date where id = $1`, [row.id, due]);
      }
      // Um link não pode se sobrepor a fatura, lote ou Checkout existente.
      const issued = await db.query(
        `select 1 from public.subscription_payments sp
          where sp.project_id = $1 and sp.client_service_id is null
            and sp.competence = date_trunc('month',$2::date)::date
            and sp.status <> 'cancelled'
         union all select 1 from public.asaas_checkout_sessions cs
          where cs.subscription_id = $3 and cs.status in ('queued','active','uncertain','paid')
         union all select 1 from public.asaas_operations ao
          where ao.subscription_id = $3 and ao.status in ('pending','processing','uncertain')
         limit 1`, [id.data, due, row.id]);
      if (issued.rows[0]) return 'already-issued' as const;
      const inserted = await db.query<{ token: string }>(
        `insert into public.finance_subscription_links
          (subscription_id, description, amount_cents, first_due_date, created_by)
         values ($1,$2,$3,$4::date,$5) returning token`,
        [row.id, row.service_name.trim(), row.amount_cents, due, req.userId]);
      return inserted.rows[0]!;
    });
    if (typeof result === 'string') {
      const errors: Record<string, string> = {
        missing: 'assinatura-inexistente', client: 'cliente-obrigatorio',
        description: 'descricao-mensalidade-obrigatoria', delivery: 'projeto-ainda-nao-entregue',
        frequency: 'frequencia-mensal-obrigatoria',
        unavailable: 'assinatura-indisponivel', 'past-due': 'vencimento-inicial-no-passado',
        'already-issued': 'cobranca-ja-emitida',
        'store-contract': 'assinatura-da-loja-vinculada',
        'store-unlinked': 'assinatura-da-loja-sem-projeto',
      };
      return reply.code(result === 'missing' ? 404 : 409).send({ error: errors[result] });
    }
    return reply.send({ url: `${SITE_URL}/mensalidade/${result.token}` });
  });

  app.get('/finance/subscription-links/:token', async (req, reply) => {
    const parsed = token.safeParse((req.params as { token: string }).token);
    if (!parsed.success) return reply.code(404).send({ error: 'link-invalido' });
    const found = await getPool().query<Link>(`${SELECT} where l.token = $1 and l.revoked_at is null`, [parsed.data]);
    if (!found.rows[0]) return reply.code(404).send({ error: 'link-invalido' });
    reply.header('Cache-Control', 'no-store');
    return reply.send(visible(found.rows[0]));
  });

  app.post('/finance/subscription-links/:token/choose', async (req, reply) => {
    const parsed = token.safeParse((req.params as { token: string }).token);
    const choice = z.object({ method: z.enum(['pix', 'card']) }).merge(contactInput).safeParse(req.body);
    if (!parsed.success) return reply.code(404).send({ error: 'link-invalido' });
    if (!choice.success) return reply.code(400).send({ error: 'metodo-invalido' });
    if (choice.data.method === 'pix' && !hasAsaas) return reply.code(503).send({ error: 'pix-indisponivel' });
    if (choice.data.method === 'card' && !mpConfig()) return reply.code(503).send({ error: 'cartao-indisponivel' });
    const selected = await withActor(null, async (db) => {
      const found = await db.query<Link>(`${SELECT} where l.token = $1 and l.revoked_at is null for update of l`, [parsed.data]);
      const row = found.rows[0];
      if (!row) return 'missing' as const;
      if (row.client_id && (choice.data.email || choice.data.cpfCnpj)) {
        if (await fillMissingClientContact(db, row.client_id, choice.data) === 'email-em-uso') {
          return 'email-used' as const;
        }
        if (!row.client_email?.trim()) row.client_email = choice.data.email ?? '';
        if (!(row.cpf_cnpj ?? '').replace(/\D/g, '')) row.cpf_cnpj = choice.data.cpfCnpj ?? '';
      }
      if (row.method_change_pending) return 'unavailable' as const;
      if (row.allowed_method && row.allowed_method !== choice.data.method) return 'method-locked' as const;
      if (row.archived_at || row.archive_requested_at || row.subscription_status === 'cancelled') return 'unavailable' as const;
      if (row.method && row.method !== choice.data.method) return 'method-locked' as const;
      if (row.method) return row;
      const dateCheck = await db.query<{ today: string }>(
        "select timezone('America/Sao_Paulo',now())::date::text as today");
      if (row.first_due_date < dateCheck.rows[0]!.today) return 'past-due' as const;
      if (choice.data.method === 'pix' && !(row.cpf_cnpj ?? '').replace(/\D/g,'')) return 'document' as const;
      if (choice.data.method === 'card' && !row.client_email?.trim()) return 'email' as const;
      const duplicate = await db.query(
        `select 1 from public.subscription_payments sp
          where sp.project_id = $1 and sp.client_service_id is null
            and sp.competence = date_trunc('month',$2::date)::date and sp.status <> 'cancelled'
         union all select 1 from public.asaas_checkout_sessions cs
          where cs.subscription_id = $3 and cs.status in ('queued','active','uncertain','paid')
         limit 1`, [row.project_id, row.first_due_date, row.subscription_id]);
      if (duplicate.rows[0]) return 'already-issued' as const;
      let firstPaymentId: string | null = null;
      if (choice.data.method === 'pix') {
        const inserted = await db.query<{ id: string }>(
          `insert into public.subscription_payments
            (project_id, subscription_id, competence, amount_cents, due_date, status, source, billing_type)
           values ($1,$2,date_trunc('month',$3::date)::date,$4,$3::date,'pending','manual','PIX') returning id`,
          [row.project_id, row.subscription_id, row.first_due_date, row.amount_cents]);
        firstPaymentId = inserted.rows[0]!.id;
      }
      await db.query(
        `update public.finance_subscription_links set method = $2, checkout_state = 'creating', first_payment_id = $3 where id = $1`,
        [row.id, choice.data.method, firstPaymentId]);
      return { ...row, method: choice.data.method, first_payment_id: firstPaymentId,
        checkout_state: 'creating' as const, startCreation: true };
    });
    if (typeof selected === 'string') {
      const errors: Record<string, string> = {
        missing: 'link-invalido', unavailable: 'assinatura-indisponivel',
        'method-locked': 'metodo-ja-escolhido', 'past-due': 'vencimento-inicial-no-passado',
        document: 'cpf-cnpj-obrigatorio', email: 'email-obrigatorio', 'email-used': 'email-em-uso',
        'already-issued': 'cobranca-ja-emitida',
      };
      return reply.code(selected === 'missing' ? 404 : 409).send({ error: errors[selected] });
    }
    if (!('startCreation' in selected)) return reply.send(visible(selected));
    try {
      if (selected.method === 'pix') {
        const clientRef = `tenka-client:${selected.client_id}`;
        const customerInput = { name: selected.client_name || selected.project_name,
          cpfCnpj: selected.cpf_cnpj!.replace(/\D/g,''),
          externalReference: clientRef,
          ...(selected.client_email ? { email: selected.client_email } : {}),
          ...(selected.client_phone ? { mobilePhone: selected.client_phone.replace(/\D/g,'') } : {}) };
        const customer = selected.asaas_customer_id
          ? await asaas.updateCustomer(selected.asaas_customer_id, customerInput)
          : await asaas.findCustomer(clientRef) ?? await asaas.createCustomer(customerInput);
        await getPool().query('update public.clients set asaas_customer_id = $2 where id = $1', [selected.client_id, customer.id]);
        const ref = `finance-subscription-pix:${selected.id}`;
        const payment = await asaas.findPayment(ref) ?? await asaas.createPayment({
          customer: customer.id, billingType: 'PIX', value: centsToReais(selected.amount_cents),
          dueDate: selected.first_due_date, description: selected.description,
          externalReference: ref,
        });
        if (Math.round(Number(payment.value) * 100) !== Number(selected.amount_cents)
          || payment.dueDate !== selected.first_due_date || payment.billingType !== 'PIX'
          || !payment.invoiceUrl) throw new Error('Cobrança Pix retornou dados divergentes.');
        await withActor(null, async (db) => {
          await db.query(
            `update public.subscription_payments set source = 'asaas',
                asaas_payment_id = $2, payment_url = $3, provider_status = $4
              where id = $1`, [selected.first_payment_id, payment.id, payment.invoiceUrl, payment.status]);
          await db.query(
            `update public.finance_subscription_links set checkout_state = 'ready', checkout_url = $2 where id = $1`,
            [selected.id, payment.invoiceUrl]);
          await db.query(
            `update public.project_subscriptions set app_managed = true, status = 'active',
                billing_type = 'PIX', started_at = coalesce(started_at, now()),
                first_due_date = $2::date, next_due_date = $3::date,
                hosting_status = case when hosting_status = 'legacy' then hosting_status else 'active' end
              where id = $1`, [selected.subscription_id, selected.first_due_date,
              followingMonthlyDueDate(selected.first_due_date, selected.due_day)]);
          await db.query('update public.projects set subscription_active = true where id = $1', [selected.project_id]);
        });
        return reply.send({ ...visible(selected), checkoutState: 'ready', checkoutUrl: payment.invoiceUrl });
      }
      const back = `${SITE_URL}/mensalidade/${selected.token}`;
      const notify = notificationUrl();
      const plannedStart = `${selected.first_due_date}T12:00:00.000-03:00`;
      const startDate = new Date(plannedStart).getTime() <= Date.now()
        ? new Date(Date.now() + 15 * 60_000).toISOString() : plannedStart;
      const pre = await createPreapproval({
        reason: selected.description, external_reference: `finance-subscription:${selected.id}`,
        payer_email: selected.client_email, back_url: back, status: 'pending',
        auto_recurring: { frequency: 1, frequency_type: 'months',
          start_date: startDate,
          transaction_amount: centsToReais(selected.amount_cents), currency_id: 'BRL' },
        ...(notify ? { notification_url: notify } : {}),
      }, selected.id);
      if (!pre.id || !pre.init_point) throw new Error('Assinatura retornou sem link de autorização.');
      await withActor(null, async (db) => {
        await db.query(
          `update public.finance_subscription_links set checkout_state = 'ready',
              checkout_url = $2, mp_preapproval_id = $3 where id = $1`,
          [selected.id, pre.init_point, pre.id]);
        await db.query(
          `update public.project_subscriptions set app_managed = false,
              billing_type = 'CREDIT_CARD',
              status = case when status = 'active' then status else 'pending_activation' end,
              hosting_status = case when hosting_status in ('legacy','authorized','active')
                then hosting_status else 'checkout_pending' end
            where id = $1`, [selected.subscription_id]);
      });
      return reply.send({ ...visible(selected), checkoutState: 'ready', checkoutUrl: pre.init_point });
    } catch (error) {
      // Após uma tentativa externa incerta, só a conciliação ou revisão pode liberar o link.
      await getPool().query(
        "update public.finance_subscription_links set checkout_state = 'uncertain' where id = $1 and checkout_state = 'creating'",
        [selected.id]);
      req.log.error({ err: error, linkId: selected.id }, 'finance.subscription.checkout_incerto');
      return reply.code(error instanceof AsaasError && error.status < 500 ? 409 : 502)
        .send({ error: 'checkout-incerto-revisao-necessaria' });
    }
  });
}
