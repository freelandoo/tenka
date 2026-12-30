/**
 * Ficha do cliente (docs/FICHA-DO-CLIENTE.md): tudo o que as outras telas sabem
 * de um cliente, numa leitura. Só junta; as regras de cobrança, acompanhamento
 * e movimentação continuam nos módulos de origem.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { adminOnly } from '../auth/middleware';
import { listCollections } from '../collections/list';
import { getPool } from '../db/pool';
import { buildList, fetchFollowupRows } from '../followup/followup';
import { REPRESENTATIVE_KEYS_SQL } from '../whatsapp/memberKey';
import { FINANCE_FACTS } from './financeLedger';

const TODAY = "timezone('America/Sao_Paulo', now())::date";
/** Dia civil em que o fato aconteceu: pagamento, ou vencimento se ainda aberto. */
const FACT_DAY = "coalesce(timezone('America/Sao_Paulo', f.paid_at)::date, f.due_date)";
const OPEN = "f.status in ('pending', 'overdue') and f.origin not in ('store', 'asaas_direct')";

/** $1 = cliente. Pedido da Loja antigo pode ter só o e-mail da compra. */
const STORE_ORDERS = `select o.* from public.store_orders o where o.client_id = $1
  or (o.client_id is null and exists (select 1 from public.clients c
        where c.id = $1 and c.email <> '' and lower(c.email) = lower(o.customer_email)))`;

const CONVERSATIONS = `select w.* from public.wa_conversations w
  where not w.is_internal and (
    w.project_id in (select id from public.projects where client_id = $1)
    or (not w.is_group and w.project_id is null and length(w.phone) >= 8 and right(w.phone, 8) in (
      select right(regexp_replace(phone, '[^0-9]', '', 'g'), 8) from public.clients
       where id = $1 and length(regexp_replace(phone, '[^0-9]', '', 'g')) >= 8
      union select right(regexp_replace(client_phone, '[^0-9]', '', 'g'), 8) from public.projects
       where client_id = $1 and length(regexp_replace(client_phone, '[^0-9]', '', 'g')) >= 8
      union select right(rk.member_key, 8) from (${REPRESENTATIVE_KEYS_SQL}) rk where rk.client_id = $1)))`;

export async function clientOverviewRoutes(app: FastifyInstance): Promise<void> {
  app.get('/admin/clients/:id/overview', adminOnly, async (req, reply) => {
    const parsed = z.string().uuid().safeParse((req.params as { id: string }).id);
    if (!parsed.success) return reply.code(400).send({ error: 'dados-invalidos' });
    const id = parsed.data;
    const db = getPool();
    const all = async (sql: string) => (await db.query(sql, [id])).rows;

    const [client] = await all(
      `select c.*, ${TODAY}::text as today,
              count(p.id)::int as project_count,
              coalesce(sum(p.value_cents), 0)::bigint as total_value_cents,
              coalesce(sum(p.monthly_fee_cents) filter (where p.subscription_active), 0)::bigint as active_fee_cents,
              count(p.id) filter (where p.monthly_fee_cents > 0)::int as fee_count,
              count(p.id) filter (where p.subscription_active and p.monthly_fee_cents > 0)::int as active_fee_count,
              min(p.due_day) as due_day
         from public.clients c
         left join public.projects p on p.client_id = c.id and p.archived_at is null
        where c.id = $1 group by c.id`);
    if (!client) return reply.code(404).send({ error: 'cliente-inexistente' });
    const { today, ...registered } = client as { today: string };

    // Em levas curtas: a ficha não pode ocupar as dez conexões do servidor.
    const [people, projects, services, dailies] = await Promise.all([
      all(`select pr.id, pr.name, pr.role, pr.active, u.email
             from public.profiles pr join public.users u on u.id = pr.id
            where pr.client_id = $1 or exists (select 1 from public.clients c
              where c.id = $1 and c.email <> '' and lower(c.email) = lower(u.email))
            order by pr.name`),
      all(`select p.id, p.name, p.status, p.color_key, p.due_date, p.finalized_at, p.archived_at, p.created_at,
                  p.value_cents, p.monthly_fee_cents, p.subscription_active, p.due_day, lead.name as lead_name
             from public.projects p left join public.profiles lead on lead.id = p.lead_user_id
            where p.client_id = $1 order by p.archived_at is not null, p.created_at desc`),
      all(`select s.id, s.name, s.amount_cents, s.frequency, s.status, s.next_due_date, p.name as project_name
             from public.client_services s join public.projects p on p.id = s.project_id
            where p.client_id = $1 and s.status in ('active', 'paused') order by s.name`),
      all(`select d.id, d.title, d.day, d.row_key, p.name as project_name, who.name as assignee_name
             from public.daily_tasks d join public.projects p on p.id = d.project_id
             left join public.profiles who on who.id = d.assignee_id
            where p.client_id = $1 order by d.day desc, d.position limit 60`),
    ]);
    const [reviews, conversations, leads, orders] = await Promise.all([
      all(`select r.id, r.project_id, r.version, r.title, r.link, r.created_at, r.decision, r.feedback,
                  r.reviewed_at, p.name as project_name
             from public.project_reviews r join public.projects p on p.id = r.project_id
            where r.client_id = $1 order by r.created_at desc limit 30`),
      all(`select w.id, w.push_name, w.phone, w.is_group, w.unread, w.last_message_at, w.last_message_preview,
                  w.created_at
             from (${CONVERSATIONS}) w order by w.last_message_at desc limit 20`),
      all(`select l.id, l.name, l.company, l.message, l.status, l.value_cents, l.loss_reason, l.origin_code,
                  l.page_path, l.created_at, l.converted_project_id
             from public.site_leads l
            where l.converted_project_id in (select id from public.projects where client_id = $1)
               or l.conversation_id in (select w.id from (${CONVERSATIONS}) w)
               or (l.email <> '' and lower(l.email) = (select lower(email) from public.clients where id = $1))
            order by l.created_at desc limit 20`),
      all(`select o.id, o.status, o.total_cents, o.items, o.created_at, o.paid_at,
                  coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'status', c.status,
                      'description', c.description, 'amount_cents', c.amount_cents,
                      'interval_months', c.interval_months, 'subscription_status', c.subscription_status,
                      'cancel_at', c.cancel_at, 'last_paid_at', (select max(coalesce(sp.approved_at, sp.updated_at))
                        from public.store_charge_payments sp where sp.charge_id = c.id and sp.status = 'approved'))
                      order by c.kind) from public.store_charges c where c.order_id = o.id), '[]'::jsonb) as charges
             from (${STORE_ORDERS}) o order by o.created_at desc limit 50`),
    ]);
    const [movements, [money], costs, [spent], audit] = await Promise.all([
      all(`${FINANCE_FACTS} select f.* from facts f where f.client_id = $1 and f.status <> 'other'
            order by ${FACT_DAY} desc nulls first, f.id desc limit 60`),
      all(`${FINANCE_FACTS} select count(*) filter (where f.status <> 'other')::int as movement_count,
              coalesce(sum(f.net_cents) filter (where f.status = 'paid'), 0)::bigint as received_cents,
              coalesce(sum(f.net_cents) filter (where f.status = 'paid'
                and ${FACT_DAY} > ${TODAY} - interval '12 months'), 0)::bigint as received_year_cents,
              coalesce(sum(f.amount_cents) filter (where ${OPEN}), 0)::bigint as receivable_cents,
              coalesce(sum(f.amount_cents) filter (where ${OPEN} and f.due_date < ${TODAY}), 0)::bigint as overdue_cents,
              min(f.due_date) filter (where ${OPEN} and f.due_date < ${TODAY}) as overdue_since,
              min(f.due_date) filter (where ${OPEN} and f.due_date >= ${TODAY}) as next_due,
              min(f.paid_at) filter (where f.status = 'paid') as first_paid_at,
              max(f.paid_at) filter (where f.status = 'paid') as last_paid_at,
              count(*) filter (where f.status = 'paid' and f.due_date is not null)::int as due_paid_count,
              count(*) filter (where f.status = 'paid'
                and timezone('America/Sao_Paulo', f.paid_at)::date <= f.due_date)::int as on_time_count
             from facts f where f.client_id = $1`),
      all('select c.* from public.costs c where c.client_id = $1 order by c.incurred_on desc, c.created_at desc'),
      // Uma linha por mês em que o custo valeu, sem as ocorrências excluídas.
      all(`select coalesce(sum(c.amount_cents), 0)::bigint as cost_cents,
              coalesce(sum(c.amount_cents) filter (where m = date_trunc('month', ${TODAY}::timestamp)), 0)::bigint as cost_month_cents
             from public.costs c cross join lateral generate_series(
               date_trunc('month', c.incurred_on::timestamp), date_trunc('month', ${TODAY}::timestamp),
               case c.kind when 'mensal' then interval '1 month' when 'trimestral' then interval '3 months'
                 when 'semestral' then interval '6 months' when 'anual' then interval '1 year'
                 else interval '1000 years' end) m
            where c.client_id = $1 and c.active and (c.ends_on is null or c.ends_on > m)
              and (c.kind = 'unico' or not exists (select 1 from public.cost_occurrence_exceptions e
                where e.cost_id = c.id and e.competence = m))`),
      all(`with mine as (select id from public.projects where client_id = $1)
           select e.id, e.occurred_at, e.area, e.action, e.entity_label, e.actor_name, e.origin, e.status
             from public.audit_events e
            where e.entity_id = $1 or e.entity_id in (select id from mine)
               or e.correlation_id = $1::text or e.correlation_id in (select id::text from mine)
               or e.entity_id in (select id from public.profiles where client_id = $1)
               or e.entity_id in (select id from public.daily_tasks where project_id in (select id from mine))
            order by e.occurred_at desc, e.id desc limit 40`),
    ]);

    // ponytail: as duas listas calculam todos os clientes; filtrar na consulta se a ficha demorar.
    const collection = (await listCollections(db, today)).find((entry) => entry.clientId === id);
    const followup = buildList((await fetchFollowupRows(db, null)).filter((row) => row.client_id === id), new Date())[0];

    // Avisos de etapas anteriores do mesmo vencimento: "já foi cobrado?" não depende da etapa de hoje.
    const lastSent = collection && (await db.query<{ at: Date | null }>(
      `select max(sent_at) as at from public.collection_contacts where client_id = $1 and due_date = $2`,
      [id, collection.dueDate])).rows[0]?.at;

    return {
      today, client: registered, people, projects, services, dailies, reviews, conversations, leads, orders,
      movements, money: { ...money, ...spent }, costs, audit, followup: followup ?? null,
      collection: collection ? { dueDate: collection.dueDate, days: collection.days, totalCents: collection.totalCents,
        sentAt: collection.sentAt, lastSentAt: lastSent ?? null } : null,
    };
  });
}
