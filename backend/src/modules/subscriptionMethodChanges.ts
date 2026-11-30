import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { adminOnly } from '../auth/middleware';
import { getPool, withActor } from '../db/pool';
import { asaas } from '../finance/asaas';
import { applyMpSubscriptionAuthorized } from '../finance/mpSubscriptionPayments';
import { cancelPreapproval, getPreapproval, getPayment, searchAuthorizedPayments } from '../payments/mercadopago';
import { SITE_URL } from '../store/checkout';

const input = z.object({ method: z.enum(['pix','card']),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reason: z.string().trim().min(3).max(500) });

export async function subscriptionMethodChangeRoutes(app: FastifyInstance) {
  app.post('/projects/:id/subscription/change-method', adminOnly, async (req, reply) => {
    const id = z.string().uuid().safeParse((req.params as { id: string }).id);
    const parsed = input.safeParse(req.body);
    if (!id.success || !parsed.success) return reply.code(400).send({ error: 'dados-invalidos' });
    const { method, dueDate, reason } = parsed.data;
    const claimed = await withActor(req.userId!, async (db) => {
      const found = await db.query<{ id: string; subscription_id: string; method: string;
        checkout_state: string; mp_preapproval_id: string | null; next_due_date: string;
        asaas_subscription_id: string | null }>(
        `select l.id, l.subscription_id, l.method, l.checkout_state, l.mp_preapproval_id,
          ps.next_due_date::text, ps.asaas_subscription_id
         from public.projects p join public.project_subscriptions ps on ps.project_id = p.id
         join public.finance_subscription_links l on l.subscription_id = ps.id
         where p.id = $1 and p.archived_at is null and p.archive_requested_at is null
           and l.revoked_at is null for update of p, ps, l`, [id.data]);
      const row = found.rows[0];
      if (!row || !row.method || row.method === method || row.asaas_subscription_id
        || row.checkout_state !== 'ready') return { error: 'troca-indisponivel' } as const;
      const validDate = await db.query<{ valid: boolean }>(
        `select $1::date > timezone('America/Sao_Paulo',now())::date
          and $1::date >= $2::date as valid`, [dueDate, row.next_due_date]);
      if (!validDate.rows[0]?.valid) return { error: 'vencimento-deve-ser-futuro' } as const;
      // A emissão já em andamento não pode ficar órfã durante a troca.
      const busy = await db.query(`select 1 from public.asaas_operations where project_id = $1
        and status in ('pending','processing','uncertain') limit 1`, [id.data]);
      if (busy.rows[0]) return { error: 'operacao-financeira-em-andamento' } as const;
      const payments = await db.query(`select 1 from public.subscription_payments
        where project_id = $1 and client_service_id is null and status <> 'cancelled'
          and (competence >= date_trunc('month',$2::date)::date
            or status not in ('confirmed','received','legacy_paid','refunded','chargeback')) limit 1`,
      [id.data, dueDate]);
      if (payments.rows[0] && row.method === 'pix') return { error: 'resolva-cobrancas-existentes' } as const;
      const change = await db.query<{ id: string }>(
        `insert into public.finance_subscription_method_changes
          (old_link_id,target_method,effective_due_date,reason,created_by)
         values ($1,$2,$3::date,$4,$5)
         on conflict (old_link_id) do update set status = 'verifying', updated_at = now(), last_error = null
         where finance_subscription_method_changes.status = 'review'
           and finance_subscription_method_changes.target_method = excluded.target_method
           and finance_subscription_method_changes.effective_due_date = excluded.effective_due_date
         returning id`, [row.id, method, dueDate, reason, req.userId]);
      if (!change.rows[0]) return { error: 'troca-em-andamento' } as const;
      await db.query('update public.finance_subscription_links set method_change_pending = true where id = $1', [row.id]);
      await db.query("update public.project_subscriptions set status = 'inactive' where id = $1", [row.subscription_id]);
      await db.query('update public.projects set subscription_active = false where id = $1', [id.data]);
      return { ...row, changeId: change.rows[0].id };
    });
    if ('error' in claimed) return reply.code(409).send({ error: claimed.error });
    try {
      if (claimed.method === 'card') {
        if (!claimed.mp_preapproval_id) throw new Error('Assinatura do cartão ainda não identificada.');
        await cancelPreapproval(claimed.mp_preapproval_id);
        const pre = await getPreapproval(claimed.mp_preapproval_id);
        if (!['cancelled','canceled'].includes(pre.status)) throw new Error('Cancelamento do cartão ainda não confirmado.');
        const cycles = await searchAuthorizedPayments(claimed.mp_preapproval_id);
        for (const cycle of cycles) {
          const payment = cycle.payment?.id ? await getPayment(String(cycle.payment.id)) : null;
          await applyMpSubscriptionAuthorized(cycle, payment);
          const status = String(payment?.status ?? cycle.payment?.status ?? cycle.status).toLowerCase();
          const date = cycle.debit_date ?? cycle.date_created;
          if (!date || !['approved','processed','refunded','charged_back','cancelled','canceled'].includes(status)
            || date.slice(0,7) >= dueDate.slice(0,7) && !['cancelled','canceled'].includes(status)) {
            throw new Error('Existe ciclo do cartão que precisa de revisão antes de emitir Pix.');
          }
        }
      } else {
        const payments = await getPool().query<{ asaas_payment_id: string }>(
          `select asaas_payment_id from public.subscription_payments where project_id = $1
            and client_service_id is null and asaas_payment_id is not null and status <> 'cancelled'`, [id.data]);
        for (const local of payments.rows) {
          const payment = await asaas.getPayment(local.asaas_payment_id);
          if (!['RECEIVED','CONFIRMED','REFUNDED'].includes(payment.status)) {
            throw new Error('Resolva o Pix já emitido antes de autorizar o cartão.');
          }
        }
      }
      const url = await withActor(req.userId!, async (db) => {
        await db.query('select id from public.projects where id = $1 for update', [id.data]);
        const conflict = await db.query(`select 1 from public.subscription_payments
          where project_id = $1 and client_service_id is null and status <> 'cancelled'
            and competence >= date_trunc('month',$2::date)::date limit 1`, [id.data,dueDate]);
        if (conflict.rows[0]) throw new Error('Competência ocupada após conciliação. Revise a troca.');
        await db.query('update public.finance_subscription_links set revoked_at = now() where id = $1', [claimed.id]);
        const next = await db.query<{ id: string; token: string }>(
          `insert into public.finance_subscription_links
            (subscription_id,description,amount_cents,first_due_date,allowed_method,created_by)
           select subscription_id,description,amount_cents,$2::date,$3,$4
             from public.finance_subscription_links where id = $1 returning id, token`,
          [claimed.id,dueDate,method,req.userId]);
        await db.query(`update public.project_subscriptions set status = 'inactive', app_managed = false,
          billing_type = $2, first_due_date = $3::date, next_due_date = $3::date,
          due_day = extract(day from $3::date)::int, sync_error = null where id = $1`,
        [claimed.subscription_id,method === 'pix' ? 'PIX' : 'CREDIT_CARD',dueDate]);
        await db.query(`update public.finance_subscription_method_changes set status = 'ready',
          new_link_id = $2, last_error = null, updated_at = now() where id = $1`, [claimed.changeId,next.rows[0]!.id]);
        return `${SITE_URL}/mensalidade/${next.rows[0]!.token}`;
      });
      return { url };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Troca precisa de revisão.';
      await getPool().query(`update public.finance_subscription_method_changes set status = 'review',
        last_error = $2, updated_at = now() where id = $1`, [claimed.changeId,message]);
      return reply.code(409).send({ error: 'troca-exige-revisao', message });
    }
  });
}
