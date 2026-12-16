import { env } from '../../env';
import { MEMBER_KEY_SQL, TEAM_KEYS_SQL } from '../../whatsapp/memberKey';
import { addDays, moneyShort, pick, plural } from './format';
import type { Db, SectionModule } from './types';

/** Sem uma oferta de saída observada nesta instância, zero seria uma suposição. */
async function salesCalls(db: Db, from: string, to: string, timeZone: string, asOf: string) {
  const [calls, identity] = await Promise.all([
    db.query<{ phone: string; total: number }>(
      `select c.phone, count(*)::int as total from public.wa_sales_calls c
         join public.wa_instances i on i.id = c.instance_id
        where i.evolution_instance = $5 and (c.started_at at time zone $3)::date >= $1::date
          and (c.started_at at time zone $3)::date < $2::date and c.started_at <= $4::timestamptz
        group by c.phone order by c.phone`, [from, to, timeZone, asOf, env.evolutionInstance]),
    db.query<{ connected_number: string; has_observed_call: boolean }>(
      `select i.connected_number, exists (
         select 1 from public.wa_sales_calls c where c.instance_id = i.id
       ) as has_observed_call
       from public.wa_instances i where i.evolution_instance = $1`, [env.evolutionInstance]),
  ]);
  return identity.rows[0]?.connected_number && identity.rows[0]?.has_observed_call ? calls.rows : null;
}

/** Saídas 1:1 da instância para contatos externos; o ID único deduplica o eco. */
async function sentMessages(db: Db, from: string, to: string, timeZone: string, asOf: string) {
  const { rows } = await db.query<{ total: number }>(
    `select count(*)::int as total from public.wa_messages m
       join public.wa_conversations c on c.id = m.conversation_id
       join public.wa_instances i on i.id = c.instance_id
      where i.evolution_instance = $5 and not c.is_group and c.phone <> ''
        and m.direction = 'out' and m.wa_message_id is not null and m.error is null
        and (m.sent_at at time zone $3)::date >= $1::date
        and (m.sent_at at time zone $3)::date < $2::date and m.sent_at <= $4::timestamptz
        and not exists (select 1 from (${TEAM_KEYS_SQL}) team
          where team.member_key = ${MEMBER_KEY_SQL('c.phone')})`,
    [from, to, timeZone, asOf, env.evolutionInstance],
  );
  return Number(rows[0]?.total ?? 0);
}

/**
 * Primeiros contatos: a primeira mensagem da conversa é nossa (texto ou
 * áudio) e saiu no período. Números da equipe (relatório pessoal) ficam fora.
 */
async function firstContacts(db: Db, from: string, to: string, timeZone: string, asOf: string) {
  const { rows } = await db.query<{ phone: string }>(
    `with first_messages as (
       select c.phone, m.direction, m.media_type, m.sent_at,
         row_number() over (partition by c.instance_id, c.phone order by m.sent_at, m.created_at, m.id) as ordinal
       from public.wa_messages m
       join public.wa_conversations c on c.id = m.conversation_id
       join public.wa_instances i on i.id = c.instance_id
       where i.evolution_instance = $5 and not c.is_group and c.phone <> ''
         and m.wa_message_id is not null and m.error is null
         and not exists (select 1 from public.personal_report_settings prs where prs.phone = c.phone)
     ) select phone from first_messages
     where ordinal = 1 and direction = 'out' and media_type in ('text','audio')
       and (sent_at at time zone $3)::date >= $1::date and (sent_at at time zone $3)::date < $2::date
       and sent_at <= $4::timestamptz
     order by phone`, [from, to, timeZone, asOf, env.evolutionInstance]);
  return rows;
}

export const sales: SectionModule = {
  key: 'sales', title: '📞 Vendas', source: 'whatsapp',
  daily: {
    metrics: [
      ['outgoing_calls_today', 'Ligações registradas', 'count'],
      ['messages_sent_today', 'Mensagens enviadas', 'count'],
    ],
    async load({ db, date, timeZone, asOf }) {
      const [calls, messages] = await Promise.allSettled([
        salesCalls(db, date, addDays(date, 1), timeZone, asOf),
        sentMessages(db, date, addDays(date, 1), timeZone, asOf)]);
      const callRows = calls.status === 'fulfilled' ? calls.value : null;
      return { values: {
        outgoing_calls_today: callRows?.reduce((sum, row) => sum + Number(row.total), 0) ?? null,
        messages_sent_today: messages.status === 'fulfilled' ? messages.value : null,
      } };
    },
    compact(items) {
      const calls = pick(items, 'outgoing_calls_today');
      const messages = pick(items, 'messages_sent_today');
      return [calls === null ? '📞 Ligações: dado indisponível' : `📞 Ligações registradas: ${calls}`,
        `💬 Mensagens enviadas: ${messages === null ? 'dado indisponível' : messages}`];
    },
  },
  weekly: {
    metrics: [
      ['sales_calls_week', 'Ligações na semana', 'count'],
      ['sales_first_contacts_week', 'Primeiros contatos na semana', 'count'],
      ['sales_projects_week', 'Projetos vendidos (novos no painel)', 'count'],
      ['sales_projects_cents_week', 'Valor dos projetos vendidos', 'cents'],
      ['sales_store_orders_week', 'Pedidos pagos na vitrine', 'count'],
    ],
    async load({ db, timeZone, asOf, week }) {
      const [calls, contacts, sold] = await Promise.allSettled([
        salesCalls(db, week.from, week.to, timeZone, asOf),
        firstContacts(db, week.from, week.to, timeZone, asOf),
        db.query<{ projects: number; cents: number; orders: number }>(
          `select (select count(*) from public.projects
                    where (created_at at time zone $3)::date >= $1::date and (created_at at time zone $3)::date < $2::date)::int as projects,
                  (select coalesce(sum(value_cents), 0) from public.projects
                    where (created_at at time zone $3)::date >= $1::date and (created_at at time zone $3)::date < $2::date)::bigint as cents,
                  (select count(*) from public.store_orders where status = 'paid'
                    and (paid_at at time zone $3)::date >= $1::date and (paid_at at time zone $3)::date < $2::date)::int as orders`,
          [week.from, week.to, timeZone]),
      ]);
      const callRows = calls.status === 'fulfilled' ? calls.value : null;
      const row = sold.status === 'fulfilled' ? sold.value.rows[0]! : null;
      return { values: {
        sales_calls_week: callRows?.reduce((sum, r) => sum + Number(r.total), 0) ?? null,
        sales_first_contacts_week: contacts.status === 'fulfilled' ? contacts.value.length : null,
        sales_projects_week: row?.projects ?? null, sales_projects_cents_week: row?.cents ?? null,
        sales_store_orders_week: row?.orders ?? null,
      } };
    },
    // Mostra o que a fonte respondeu (ex.: sem número da instância, sem ligações).
    compact(items) {
      const calls = pick(items, 'sales_calls_week');
      const contacts = pick(items, 'sales_first_contacts_week');
      const sold = pick(items, 'sales_projects_week');
      const parts = [
        calls === null ? null : plural(calls, 'ligação', 'ligações'),
        contacts === null ? null : plural(contacts, 'contato novo', 'contatos novos'),
        sold === null ? null : plural(sold, 'projeto vendido', 'projetos vendidos')
          + (sold ? ` (${moneyShort(Number(pick(items, 'sales_projects_cents_week')))})` : ''),
      ].filter(Boolean);
      return [`📞 Vendas: ${parts.length ? parts.join(' · ') : 'indisponível'}`];
    },
  },
};

/** Leads e clientes: entrada de gente nova (formulários do site, cadastro) e base ativa. */
export const leads: SectionModule = {
  key: 'leads', title: '🧲 Leads e clientes', source: 'projects',
  daily: {
    metrics: [
      ['leads_new_clients_yesterday', 'Clientes novos ontem', 'count'],
      ['leads_site_forms_yesterday', 'Formulários do site ontem', 'count'],
      ['leads_active_clients', 'Clientes ativos', 'count'],
    ],
    async load({ db, yesterday, timeZone }) {
      const { rows } = await db.query<Record<string, number>>(
        `select (select count(*) from public.clients where (created_at at time zone $2)::date = $1::date)::int
                  as leads_new_clients_yesterday,
                (select count(*) from public.site_leads where source <> 'whatsapp' and (created_at at time zone $2)::date = $1::date)::int
                  as leads_site_forms_yesterday,
                (select count(*) from public.clients where archived_at is null)::int as leads_active_clients`,
        [yesterday, timeZone]);
      return { values: rows[0]! };
    },
  },
  weekly: {
    metrics: [
      ['leads_new_clients_week', 'Clientes novos na semana', 'count'],
      ['leads_site_forms_week', 'Formulários do site na semana', 'count'],
    ],
    async load({ db, timeZone, week }) {
      const { rows } = await db.query<Record<string, number>>(
        `select (select count(*) from public.clients where (created_at at time zone $3)::date >= $1::date
                   and (created_at at time zone $3)::date < $2::date)::int as leads_new_clients_week,
                (select count(*) from public.site_leads where source <> 'whatsapp' and (created_at at time zone $3)::date >= $1::date
                   and (created_at at time zone $3)::date < $2::date)::int as leads_site_forms_week`,
        [week.from, week.to, timeZone]);
      return { values: rows[0]! };
    },
  },
};
