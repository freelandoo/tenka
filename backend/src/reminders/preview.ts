import type { Pool } from 'pg';
import { competencePredicate } from '../modules/costs';
import type { ReminderIndicator, ReminderSection } from './contracts';
import { receiptTotals } from './receipts';
import { formatPhone } from '../whatsapp/phone';
import { env } from '../env';
import { listCollections } from '../collections/list';
import { followupLines, followupLink, followupSummary, type FollowupSummary } from '../followup/followup';

export interface ReminderSnapshot {
  date: string;
  timeZone: string;
  asOf: string;
  indicators: ReminderIndicator[];
  sales?: { calls: string[] | null; contacts: string[] | null };
}

/** Divisor para levar o valor de uma frequência para valor por mês. */
const PER_MONTH = (column: string) => `(case coalesce(${column}, 'monthly') when 'quarterly' then 3
  when 'semiannual' then 6 when 'annual' then 12 else 1 end)`;

const money = (cents: number) => new Intl.NumberFormat('pt-BR', {
  style: 'currency', currency: 'BRL',
}).format(cents / 100);

export function localDate(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function nextMonth(date: string): string {
  const [year, month] = date.slice(0, 7).split('-').map(Number);
  return `${month === 12 ? year! + 1 : year!}-${String(month === 12 ? 1 : month! + 1).padStart(2, '0')}-01`;
}

function nextDay(date: string): string {
  const day = new Date(`${date}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

type Values = Record<string, number | null>;
type SectionResult = { source: ReminderIndicator['source']; values: Values; sales?: ReminderSnapshot['sales'] };

const sectionMetrics: Record<ReminderSection, { source: ReminderIndicator['source']; keys: [string, string, ReminderIndicator['unit']][] }> = {
  agenda: { source: 'dailies', keys: [
    ['planning_today', 'Em planejamento hoje', 'count'], ['execution_today', 'Em execução hoje', 'count'],
    ['overdue_planning', 'Planejamento anterior', 'count'],
  ] },
  receivables: { source: 'finance', keys: [
    ['due_today_cents', 'A receber hoje', 'cents'],
    ['due_today_project_cents', 'Hoje · projetos', 'cents'],
    ['due_today_subscription_cents', 'Hoje · mensalidades e serviços', 'cents'],
    ['overdue_cents', 'Vencido e pendente', 'cents'],
    ['overdue_project_cents', 'Vencido · projetos', 'cents'],
    ['overdue_subscription_cents', 'Vencido · mensalidades e serviços', 'cents'],
    ['recurring_mrr_cents', 'Recorrência mensal (mensalidades + serviços)', 'cents'],
    ['recurring_clients', 'Clientes com recorrência', 'count'],
  ] },
  receipts: { source: 'finance', keys: [
    ['project_received_cents', 'Projetos pagos hoje', 'cents'],
    ['subscription_received_cents', 'Mensalidades pagas hoje', 'cents'],
    ['consolidated_received_cents', 'Cobranças consolidadas pagas hoje', 'cents'],
    ['store_received_cents', 'Loja confirmada hoje', 'cents'],
  ] },
  costs: { source: 'costs', keys: [
    ['costs_registered_today_cents', 'Custos cadastrados hoje', 'cents'],
    ['monthly_projected_cents', 'Custo previsto do mês', 'cents'],
  ] },
  store: { source: 'store', keys: [['orders_paid_today', 'Pedidos pagos hoje', 'count']] },
  sales: { source: 'whatsapp', keys: [
    ['outgoing_calls_today', 'Ligações WhatsApp capturadas', 'count'],
    ['first_contacts_today', 'Primeiros contatos por mensagem ou áudio', 'count'],
  ] },
  followup: { source: 'projects', keys: [
    ['followup_production', 'Sites em produção sem mensagem nossa', 'count'],
    ['followup_delivered', 'Clientes entregues para contatar', 'count'],
    ['followup_delivered_late', 'Entregues há 14+ dias sem contato', 'count'],
    ['followup_unlinked', 'Projetos sem conversa vinculada', 'count'],
  ] },
  // Cobranças de clientes (Atendimento → Cobranças): quantos avisar hoje, por etapa.
  billing_links: { source: 'finance', keys: [
    ['collections_late', 'Atrasados para cobrar', 'count'],
    ['collections_today', 'Vencem hoje', 'count'],
    ['collections_tomorrow', 'Vencem amanhã', 'count'],
    ['collections_week', 'Vencem em até 7 dias', 'count'],
  ] },
  weekly_growth: { source: 'finance', keys: [['weekly_growth_percent', 'Crescimento semanal', 'percent']] },
};

export async function collectReminderSnapshot(
  db: Pick<Pool, 'query'>, date: string, timeZone: string,
  sections: ReminderSection[], now = new Date(),
): Promise<ReminderSnapshot> {
  const asOf = now.toISOString();
  const monthStart = `${date.slice(0, 7)}-01`;
  const monthEnd = nextMonth(date);
  const loaders: Partial<Record<ReminderSection, () => Promise<SectionResult>>> = {
    agenda: async () => {
      const { rows } = await db.query<{ planning_today: number; execution_today: number; overdue_planning: number }>(
        `select
          count(*) filter (where day = $1::date and row_key = 'planejamento')::int as planning_today,
          count(*) filter (where day = $1::date and row_key = 'execucao')::int as execution_today,
          count(*) filter (where day < $1::date and row_key = 'planejamento')::int as overdue_planning
         from public.daily_tasks where day <= $1::date`, [date]);
      return { source: 'dailies', values: rows[0]! };
    },
    receivables: async () => {
      const [open, recurring] = await Promise.all([
        db.query<Record<string, number>>(
          `with open_items as (
             select b.due_date, bi.amount_cents, bi.kind from public.client_billing_batches b
               join public.client_billing_batch_items bi on bi.batch_id = b.id and bi.status = 'active'
              where b.status in ('queued','synced','overdue')
             union all
             select pp.due_date, pp.amount_cents, 'project_payment' from public.project_payments pp
              where pp.status in ('pending','overdue') and pp.due_date is not null
                and not exists (select 1 from public.client_billing_batch_items bi
                  join public.client_billing_batches b on b.id = bi.batch_id
                  where bi.project_payment_id = pp.id and bi.status = 'active'
                    and b.status in ('queued','synced','overdue'))
             union all
             select sp.due_date, sp.amount_cents, 'subscription' from public.subscription_payments sp
              where sp.status in ('pending','overdue','dunning') and sp.due_date is not null
                and not exists (select 1 from public.client_billing_batch_items bi
                  join public.client_billing_batches b on b.id = bi.batch_id
                  where bi.subscription_payment_id = sp.id and bi.status = 'active'
                    and b.status in ('queued','synced','overdue'))
           ) select
             coalesce(sum(amount_cents) filter (where due_date = $1::date), 0)::bigint as due_today_cents,
             coalesce(sum(amount_cents) filter (where due_date = $1::date and kind = 'project_payment'), 0)::bigint as due_today_project_cents,
             coalesce(sum(amount_cents) filter (where due_date = $1::date and kind = 'subscription'), 0)::bigint as due_today_subscription_cents,
             coalesce(sum(amount_cents) filter (where due_date < $1::date), 0)::bigint as overdue_cents,
             coalesce(sum(amount_cents) filter (where due_date < $1::date and kind = 'project_payment'), 0)::bigint as overdue_project_cents,
             coalesce(sum(amount_cents) filter (where due_date < $1::date and kind = 'subscription'), 0)::bigint as overdue_subscription_cents
           from open_items`, [date]),
        // Recorrência atual: mensalidades e serviços ativos, convertidos para valor por mês.
        db.query<Record<string, number>>(
          `select coalesce(round(sum(monthly)), 0)::bigint as recurring_mrr_cents,
                  count(distinct client_id)::int as recurring_clients
             from (select p.client_id, ps.amount_cents::numeric / ${PER_MONTH('ps.frequency')} as monthly
                     from public.project_subscriptions ps join public.projects p on p.id = ps.project_id
                    where ps.status = 'active' and ps.amount_cents > 0 and p.archived_at is null
                   union all
                   select p.client_id, cs.amount_cents::numeric / ${PER_MONTH('cs.frequency')}
                     from public.client_services cs join public.projects p on p.id = cs.project_id
                    where cs.status = 'active' and cs.frequency <> 'once' and cs.amount_cents > 0
                      and p.archived_at is null) r`),
      ]);
      return { source: 'finance', values: { ...open.rows[0]!, ...recurring.rows[0]! } };
    },
    receipts: async () => {
      const totals = await receiptTotals(db, date, nextDay(date), timeZone);
      return { source: 'finance', values: {
        project_received_cents: totals.projects,
        subscription_received_cents: totals.subscriptions,
        consolidated_received_cents: totals.consolidated,
        store_received_cents: totals.store,
      } };
    },
    costs: async () => {
      const [registered, projected] = await Promise.all([
        db.query<{ total: number }>(
          `select coalesce(sum(amount_cents),0)::bigint as total from public.costs
            where (created_at at time zone $2)::date = $1::date`, [date, timeZone]),
        db.query<{ total: number }>(
          `select coalesce(sum(c.amount_cents),0)::bigint as total from public.costs c
            where c.active ${competencePredicate('$1', '$2')}`, [monthStart, monthEnd]),
      ]);
      return { source: 'costs', values: {
        costs_registered_today_cents: registered.rows[0]!.total,
        monthly_projected_cents: projected.rows[0]!.total,
      } };
    },
    store: async () => {
      const { rows } = await db.query<{ total: number }>(
        `select count(*)::int as total from public.store_orders
          where status = 'paid' and (paid_at at time zone $2)::date = $1::date`, [date, timeZone]);
      return { source: 'store', values: { orders_paid_today: rows[0]!.total } };
    },
    sales: async () => {
      const [calls, contacts, identity] = await Promise.allSettled([db.query<{ phone: string; total: number }>(
        `select c.phone, count(*)::int as total from public.wa_sales_calls c
         join public.wa_instances i on i.id = c.instance_id
         where i.evolution_instance = $4 and (c.started_at at time zone $2)::date = $1::date
           and c.started_at <= $3::timestamptz
         group by c.phone order by c.phone`, [date, timeZone, asOf, env.evolutionInstance]), db.query<{ phone: string }>(
        `with first_messages as (
           select c.phone, m.direction, m.media_type, m.sent_at,
             row_number() over (partition by c.instance_id, c.phone
               order by m.sent_at, m.created_at, m.id) as ordinal
           from public.wa_messages m
           join public.wa_conversations c on c.id = m.conversation_id
           join public.wa_instances i on i.id = c.instance_id
           where i.evolution_instance = $4 and not c.is_group and c.phone <> ''
             and m.wa_message_id is not null and m.error is null
             and not exists (select 1 from public.personal_report_settings prs
               where prs.phone = c.phone)
         ) select phone from first_messages
         where ordinal = 1 and direction = 'out' and media_type in ('text','audio')
           and (sent_at at time zone $2)::date = $1::date and sent_at <= $3::timestamptz
         order by phone`, [date, timeZone, asOf, env.evolutionInstance]),
        db.query<{ connected_number: string }>(
          'select connected_number from public.wa_instances where evolution_instance = $1',
          [env.evolutionInstance])]);
      const numberKnown = identity.status === 'fulfilled' && Boolean(identity.value.rows[0]?.connected_number);
      const callRows = numberKnown && calls.status === 'fulfilled' ? calls.value.rows : null;
      const contactRows = contacts.status === 'fulfilled' ? contacts.value.rows : null;
      return { source: 'whatsapp', values: {
        outgoing_calls_today: callRows?.reduce((sum, row) => sum + Number(row.total), 0) ?? null,
        first_contacts_today: contactRows?.length ?? null,
      }, sales: {
        calls: callRows?.map((row) => `${formatPhone(row.phone)}${Number(row.total) > 1 ? ` (${row.total}×)` : ''}`) ?? null,
        contacts: contactRows?.map((row) => formatPhone(row.phone)) ?? null,
      } };
    },
    // Cobranças de clientes: o envio é manual; o lembrete só diz quantos e onde estão.
    billing_links: async () => {
      const pending = (await listCollections(db, date)).filter((entry) => !entry.sentAt);
      const count = (bucket: string) => pending.filter((entry) => entry.bucket === bucket).length;
      return { source: 'finance', values: { collections_late: count('atrasado'), collections_today: count('hoje'),
        collections_tomorrow: count('amanha'), collections_week: count('semana') } };
    },
    followup: async () => {
      const summary = await followupSummary(db, null, now);
      return { source: 'projects', values: {
        followup_production: summary.production,
        followup_delivered: summary.delivered,
        followup_delivered_late: summary.deliveredLate,
        followup_unlinked: summary.unlinked,
      } };
    },
  };
  const settled = await Promise.all(sections.map(async (section) => {
    const loader = loaders[section];
    if (!loader) return null;
    try { return await loader(); } catch { return null; }
  }));
  const indicators = sections.flatMap((section, index) => sectionMetrics[section].keys.map(([key, label, unit]) => ({
    key, label, unit, source: sectionMetrics[section].source,
    value: settled[index]?.values[key] ?? null, asOf,
  })));
  return { date, timeZone, asOf, indicators, sales: settled[sections.indexOf('sales')]?.sales };
}

export function renderReminderPreview(snapshot: ReminderSnapshot): string {
  const header = `*Resumo Tenka · ${snapshot.date.split('-').reverse().join('/')}*`;
  const sections: string[] = [];
  for (const [title, keys] of [
    ['🗓️ Agenda', ['planning_today', 'execution_today', 'overdue_planning']],
    ['💰 A receber', ['due_today_cents', 'due_today_project_cents', 'due_today_subscription_cents',
      'overdue_cents', 'overdue_project_cents', 'overdue_subscription_cents']],
    ['🔁 Recorrência atual', ['recurring_mrr_cents', 'recurring_clients']],
    ['✅ Recebimentos', ['project_received_cents', 'subscription_received_cents', 'consolidated_received_cents', 'store_received_cents']],
    ['💸 Custos', ['costs_registered_today_cents', 'monthly_projected_cents']],
    ['🛒 Vitrine', ['orders_paid_today']],
    ['📞 Vendas', ['outgoing_calls_today', 'first_contacts_today']],
    ['🤝 Acompanhamento', ['followup_production', 'followup_delivered', 'followup_delivered_late', 'followup_unlinked']],
    ['📨 Cobranças de clientes', ['collections_late', 'collections_today', 'collections_tomorrow', 'collections_week']],
    ['📈 Semana', ['weekly_growth_percent']],
  ] as const) {
    const items = snapshot.indicators.filter((indicator) => (keys as readonly string[]).includes(indicator.key));
    if (!items.length) continue;
    if (title === '🤝 Acompanhamento') {
      sections.push(`${title}\n${followupBody(items)}`);
      continue;
    }
    if (title === '📨 Cobranças de clientes') {
      sections.push(`${title}\n${billingLinksBody(items)}`);
      continue;
    }
    let body = `${title}\n${items.map((item) => `• ${item.label}: ${item.value === null
      ? 'indisponível' : item.unit === 'cents' ? money(item.value) : item.unit === 'percent'
        ? `${item.value}%` : item.value}`).join('\n')}`;
    if (title === '📞 Vendas' && snapshot.sales) {
      if (snapshot.sales.calls?.length) body += `\nLigações: ${snapshot.sales.calls.join(', ')}`;
      if (snapshot.sales.contacts?.length) body += `\nNovos números: ${snapshot.sales.contacts.join(', ')}`;
    }
    sections.push(body);
  }
  return [header, ...sections].join('\n\n');
}

/** Cobranças de clientes: só as contagens e o link da aba; nomes ficam no painel. */
function billingLinksBody(items: ReminderIndicator[]): string {
  if (items.some((item) => item.value === null)) return '• Indisponível';
  const value = (key: string) => Number(items.find((item) => item.key === key)?.value ?? 0);
  const lines = [
    ['collections_late', 'atrasado(s) para cobrar'], ['collections_today', 'vence(m) hoje'],
    ['collections_tomorrow', 'vence(m) amanhã'], ['collections_week', 'vence(m) em até 7 dias'],
  ].filter(([key]) => value(key!) > 0).map(([key, label]) => `• ${value(key!)} ${label}`);
  if (!lines.length) return '• Nenhuma cobrança para enviar hoje.';
  const base = env.panelUrl.replace(/\/+$/, '');
  return lines.join('\n') + (/^https?:\/\//.test(base) ? `\nLista: ${base}/painel/atendimento?aba=cobrancas` : '');
}

/** Acompanhamento é resumido: só as linhas com ocorrência e o link da lista. */
function followupBody(items: ReminderIndicator[]): string {
  const value = (key: string) => items.find((item) => item.key === key)?.value ?? null;
  const summary = {
    production: value('followup_production'), delivered: value('followup_delivered'),
    deliveredLate: value('followup_delivered_late'), unlinked: value('followup_unlinked'),
  };
  if (Object.values(summary).some((v) => v === null)) return '• Indisponível';
  const lines = followupLines(summary as FollowupSummary);
  if (!lines.length) return '• Nenhum cliente esperando contato.';
  const link = followupLink(env.panelUrl);
  return lines.map((line) => `• ${line}`).join('\n') + (link ? `\nLista: ${link}` : '');
}
