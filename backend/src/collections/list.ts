import type { Db } from '../finance/clientLinks/model';
import { SITE_URL } from '../store/checkout';
import { bucketOf, daysUntil, groupByMonth, messageFor, stageOf, whatsappNumber,
  type Bucket, type CollectionItem, type CollectionMonth } from './messages';

export interface CollectionEntry {
  clientId: string;
  clientName: string;
  whatsapp: string | null;
  bucket: Bucket;
  days: number;
  dueDate: string;
  stage: string;
  /** Clique em "Abrir no WhatsApp" ainda sem confirmação de envio. */
  openedAt: string | null;
  sentAt: string | null;
  /** Confirmado pelo Evolution (mensagem saiu para o cliente) ou pela equipe. */
  sentVia: 'whatsapp' | 'manual' | null;
  totalCents: number;
  items: Array<CollectionItem & { kind: 'project' | 'monthly' | 'service' | 'batch' }>;
  /** Os mesmos itens por mês de referência e vencimento. */
  months: CollectionMonth[];
  /** Algum item sem link de pagamento: a equipe gera antes de enviar. */
  needsLink: boolean;
  message: string;
}

const BUCKET_ORDER: Record<Bucket, number> = { atrasado: 0, hoje: 1, amanha: 2, semana: 3 };

/** Link aberto do cliente que inclui a cobrança (o link do mês, por exemplo). */
const openLinkUrl = (column: 'project_payment_id' | 'subscription_payment_id', ref: string) =>
  `(select $2::text || '/pagar/' || l.token from public.finance_client_link_items i
      join public.finance_client_links l on l.id = i.link_id and l.status = 'open'
     where i.${column} = ${ref} order by l.created_at desc limit 1)`;
const notInBatch = (column: 'project_payment_id' | 'subscription_payment_id', ref: string) =>
  `not exists (select 1 from public.client_billing_batch_items bi
      join public.client_billing_batches b on b.id = bi.batch_id
     where bi.${column} = ${ref} and bi.status = 'active' and b.status in ('queued','synced','overdue'))`;

/**
 * Tudo que o cliente tem a pagar com vencimento até 7 dias à frente (ou já
 * vencido): etapas de projeto, mensalidades, serviços e cobranças
 * consolidadas. Cartão com cobrança automática só entra depois de vencer.
 */
export async function listCollections(db: Db, today: string): Promise<CollectionEntry[]> {
  const { rows } = await db.query<{ client_id: string; client_name: string; phone: string | null;
    kind: CollectionEntry['items'][number]['kind']; description: string; amount_cents: number; due_date: string;
    period: string; url: string | null }>(
    `with items as (
       select b.client_id, 'batch' as kind, 'Cobrança consolidada' as description, b.amount_cents, b.due_date,
              to_char(b.due_date, 'YYYY-MM') as period,
              nullif(b.payment_url, '') as url, b.billing_type = 'CREDIT_CARD' as auto_card
         from public.client_billing_batches b where b.status in ('queued','synced','overdue')
       union all
       select p.client_id, 'project', pp.name || ' · ' || p.name, pp.amount_cents, pp.due_date,
              to_char(pp.due_date, 'YYYY-MM'),
              coalesce(${openLinkUrl('project_payment_id', 'pp.id')}, nullif(pp.payment_url, '')),
              pp.billing_type = 'CREDIT_CARD'
         from public.project_payments pp join public.projects p on p.id = pp.project_id
        where pp.status in ('pending','overdue') and pp.due_date is not null and p.archived_at is null
          and ${notInBatch('project_payment_id', 'pp.id')}
       union all
       select p.client_id, case when sp.client_service_id is null then 'monthly' else 'service' end,
              coalesce(cs.name, nullif(ps.service_name, ''), 'Mensalidade') || ' · ' || p.name, sp.amount_cents, sp.due_date,
              to_char(sp.competence, 'YYYY-MM'),
              coalesce(${openLinkUrl('subscription_payment_id', 'sp.id')}, nullif(sp.payment_url, '')),
              sp.billing_type = 'CREDIT_CARD' or sp.mp_preapproval_id is not null
         from public.subscription_payments sp join public.projects p on p.id = sp.project_id
         left join public.client_services cs on cs.id = sp.client_service_id
         left join public.project_subscriptions ps on ps.id = sp.subscription_id
        where sp.status in ('pending','overdue','dunning') and sp.due_date is not null and p.archived_at is null
          and ${notInBatch('subscription_payment_id', 'sp.id')}
     )
     select i.client_id, c.name as client_name, c.phone, i.kind, i.description, i.amount_cents,
            i.due_date::text as due_date, i.period, i.url
       from items i join public.clients c on c.id = i.client_id
      where c.archived_at is null and i.due_date <= $1::date + 7
        and not (coalesce(i.auto_card, false) and i.due_date >= $1::date)
      order by i.due_date, i.description`, [today, SITE_URL]);

  const byClient = new Map<string, typeof rows>();
  for (const row of rows) byClient.set(row.client_id, [...(byClient.get(row.client_id) ?? []), row]);
  const clientIds = [...byClient.keys()];
  await confirmByWhatsapp(db, clientIds);
  const contacts = await db.query<{ client_id: string; due_date: string; stage: string; sent_at: string | null;
    opened_at: string | null; sent_via: 'whatsapp' | 'manual' }>(
    `select client_id, due_date::text as due_date, stage, sent_at::text as sent_at, opened_at::text as opened_at, sent_via
       from public.collection_contacts where client_id = any($1::uuid[])`, [clientIds]);

  const entries = [...byClient.values()].map((group): CollectionEntry => {
    const items = group.map((row) => ({ kind: row.kind, description: row.description,
      amountCents: Number(row.amount_cents), dueDate: row.due_date, period: row.period, url: row.url }));
    const dueDate = items[0]!.dueDate;
    const days = daysUntil(dueDate, today);
    const stage = stageOf(days);
    const clientId = group[0]!.client_id;
    const contact = contacts.rows.find((c) => c.client_id === clientId && c.due_date === dueDate && c.stage === stage);
    return {
      clientId, clientName: group[0]!.client_name, whatsapp: whatsappNumber(group[0]!.phone),
      bucket: bucketOf(days), days, dueDate, stage,
      openedAt: contact?.sent_at ? null : contact?.opened_at ?? null,
      sentAt: contact?.sent_at ?? null, sentVia: contact?.sent_at ? contact.sent_via : null,
      totalCents: items.reduce((sum, item) => sum + item.amountCents, 0),
      items, months: groupByMonth(items), needsLink: items.some((item) => !item.url),
      message: messageFor(group[0]!.client_name, items, today),
    };
  });
  return entries.sort((a, b) => BUCKET_ORDER[a.bucket] - BUCKET_ORDER[b.bucket] || a.days - b.days
    || a.clientName.localeCompare(b.clientName));
}

/**
 * Depois do clique em "Abrir no WhatsApp", a mensagem que sai para o telefone
 * do cliente (enviada pelo celular e recebida pelo Evolution) confirma o
 * envio. Telefone casado pelos últimos 8 dígitos, como no Acompanhamento.
 * Sem Evolution ou sem a mensagem, a equipe confirma na mão.
 */
async function confirmByWhatsapp(db: Db, clientIds: string[]): Promise<void> {
  if (!clientIds.length) return;
  const pending = await db.query(`select 1 from public.collection_contacts
    where client_id = any($1::uuid[]) and sent_at is null and opened_at is not null limit 1`, [clientIds]);
  if (!pending.rows.length) return;
  await db.query(
    `update public.collection_contacts cc set sent_at = m.sent_at, sent_via = 'whatsapp'
       from (select cc2.client_id, cc2.due_date, cc2.stage, min(wm.sent_at) as sent_at
               from public.collection_contacts cc2
               join public.clients c on c.id = cc2.client_id
               join public.wa_conversations w on not w.is_group and length(right(w.phone, 8)) = 8
                and right(w.phone, 8) = right(regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g'), 8)
               join public.wa_messages wm on wm.conversation_id = w.id and wm.direction = 'out'
                and wm.error is null and wm.sent_at >= cc2.opened_at
              where cc2.client_id = any($1::uuid[]) and cc2.sent_at is null and cc2.opened_at is not null
              group by 1, 2, 3) m
      where cc.client_id = m.client_id and cc.due_date = m.due_date and cc.stage = m.stage`, [clientIds]);
}
