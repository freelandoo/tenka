import type { Db } from '../finance/clientLinks/model';
import { SITE_URL } from '../store/checkout';
import { IN_OPEN_CLIENT_LINK } from '../finance/clientLinks/availability';
import { confirmCollectionsSent } from './confirmation';
import { bucketOf, daysUntil, emailFor, groupByMonth, messageFor, stageOf, whatsappNumber,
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
  sentVia: 'whatsapp' | 'manual' | 'email' | null;
  totalCents: number;
  items: Array<CollectionItem & { kind: 'project' | 'monthly' | 'service' | 'batch' }>;
  /** Os mesmos itens por mês de referência e vencimento. */
  months: CollectionMonth[];
  /** Algum item sem link de pagamento: a equipe gera antes de enviar. */
  needsLink: boolean;
  /** Cliente marcado como "exige nota fiscal". */
  requiresInvoice: boolean;
  /** Notas anexadas a esta cobrança (vencimento + etapa atuais). */
  invoiceCount: number;
  message: string;
  /** E-mail do cadastro (vazio = sem e-mail) e o texto pronto para copiar. */
  email: string;
  emailSubject: string;
  emailBody: string;
}

const BUCKET_ORDER: Record<Bucket, number> = { atrasado: 0, hoje: 1, amanha: 2, semana: 3, mes: 4 };

/**
 * Etapa sem vencimento que está num link aberto: vence junto com o que tem data
 * no mesmo link (a mensalidade do mês, por exemplo). Sem nenhuma data no link, hoje.
 */
const stageDue = `coalesce(pp.due_date, (select min(coalesce(pp2.due_date, sp2.due_date))
    from public.finance_client_link_items i
    join public.finance_client_links l on l.id = i.link_id and l.status = 'open'
    join public.finance_client_link_items i2 on i2.link_id = l.id
    left join public.project_payments pp2 on pp2.id = i2.project_payment_id
    left join public.subscription_payments sp2 on sp2.id = i2.subscription_payment_id
   where i.project_payment_id = pp.id), $1::date)`;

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
    period: string; url: string | null; requires_invoice: boolean; email: string; split_max: number | null;
    project: string | null }>(
    `with items as (
       select b.client_id, 'batch' as kind, 'Cobrança consolidada' as description, b.amount_cents, b.due_date,
              to_char(b.due_date, 'YYYY-MM') as period,
              nullif(b.payment_url, '') as url, b.billing_type = 'CREDIT_CARD' as auto_card, false as in_link,
              null::int as split_max, null::text as project
         from public.client_billing_batches b where b.status in ('queued','synced','overdue')
       union all
       select p.client_id, 'project', pp.name || ' · ' || p.name, pp.amount_cents,
              -- Etapa sem vencimento que entrou num link: vence com o resto do link (ver stageDue).
              ${stageDue}, to_char(${stageDue}, 'YYYY-MM'),
              coalesce(${openLinkUrl('project_payment_id', 'pp.id')}, nullif(pp.payment_url, '')),
              pp.billing_type = 'CREDIT_CARD', ${IN_OPEN_CLIENT_LINK('project_payment_id', 'pp.id')},
              -- Em quantas vezes o cliente ainda pode parcelar no link (nunca parcela já escolhida).
              case when pp.installment_link_id is null then (select l.max_installments from public.finance_client_link_items i
                join public.finance_client_links l on l.id = i.link_id and l.status = 'open' and l.method is null
               where i.project_payment_id = pp.id order by l.created_at desc limit 1) end, p.name
         from public.project_payments pp join public.projects p on p.id = pp.project_id
        where pp.status in ('pending','overdue') and p.archived_at is null
          and (pp.due_date is not null or ${IN_OPEN_CLIENT_LINK('project_payment_id', 'pp.id')})
          and ${notInBatch('project_payment_id', 'pp.id')}
       union all
       select p.client_id, case when sp.client_service_id is null then 'monthly' else 'service' end,
              coalesce(cs.name, nullif(ps.service_name, ''), 'Mensalidade') || ' · ' || p.name, sp.amount_cents, sp.due_date,
              to_char(sp.competence, 'YYYY-MM'),
              coalesce(${openLinkUrl('subscription_payment_id', 'sp.id')}, nullif(sp.payment_url, '')),
              sp.billing_type = 'CREDIT_CARD' or sp.mp_preapproval_id is not null,
              ${IN_OPEN_CLIENT_LINK('subscription_payment_id', 'sp.id')}, null::int, p.name
         from public.subscription_payments sp join public.projects p on p.id = sp.project_id
         left join public.client_services cs on cs.id = sp.client_service_id
         left join public.project_subscriptions ps on ps.id = sp.subscription_id
        where sp.status in ('pending','overdue','dunning') and sp.due_date is not null and p.archived_at is null
          and ${notInBatch('subscription_payment_id', 'sp.id')}
     )
     select i.client_id, c.name as client_name, c.phone, c.email, c.requires_invoice, i.kind, i.description, i.amount_cents,
            i.due_date::text as due_date, i.period, i.url, i.split_max, i.project
       from items i join public.clients c on c.id = i.client_id
      -- Próximos 7 dias ou o mês corrente inteiro, o que for mais longe: o mês
      -- aparece todo para planejar, ordenado do mais urgente ao menos.
      -- O que a equipe juntou num link ("Montar cobrança") vai inteiro na mensagem, mesmo vencendo mais adiante.
      where c.archived_at is null
        and (i.in_link or i.due_date <= greatest($1::date + 7, (date_trunc('month', $1::date) + interval '1 month - 1 day')::date))
        and not (coalesce(i.auto_card, false) and i.due_date >= $1::date)
      order by i.due_date, i.description`, [today, SITE_URL]);

  const byClient = new Map<string, typeof rows>();
  for (const row of rows) byClient.set(row.client_id, [...(byClient.get(row.client_id) ?? []), row]);
  const clientIds = [...byClient.keys()];
  await confirmCollectionsSent(db, clientIds);
  const contacts = await db.query<{ client_id: string; due_date: string; stage: string; sent_at: string | null;
    opened_at: string | null; sent_via: 'whatsapp' | 'manual' | 'email' }>(
    `select client_id, due_date::text as due_date, stage, sent_at::text as sent_at, opened_at::text as opened_at, sent_via
       from public.collection_contacts where client_id = any($1::uuid[])`, [clientIds]);

  const invoices = await db.query<{ client_id: string; due_date: string; stage: string; total: number }>(
    `select client_id, due_date::text as due_date, stage, count(*)::int as total from public.billing_invoices
      where client_id = any($1::uuid[]) group by 1, 2, 3`, [clientIds]);

  // Pagamentos já feitos que a equipe marcou para mostrar nos links abertos (ex.: sinal de entrada).
  const paidShown = await db.query<{ url: string; project: string; label: string; amount_cents: number; paid_on: string | null }>(
    `select $2::text || '/pagar/' || l.token as url, p.name as project, pp.name as label, pp.amount_cents,
            coalesce(pp.payment_date, pp.paid_at::date)::text as paid_on
       from public.finance_client_links l
       join public.project_payments pp on pp.id = any(l.shown_paid_ids) and pp.status = 'paid'
       join public.projects p on p.id = pp.project_id
      where l.status = 'open' and l.client_id = any($1::uuid[]) order by paid_on nulls last`, [clientIds, SITE_URL]);
  const paidBefore = paidShown.rows.map((r) => ({ url: r.url, project: r.project, label: r.label,
    amountCents: Number(r.amount_cents), paidOn: r.paid_on }));

  const entries = [...byClient.values()].map((group): CollectionEntry => {
    const items = group.map((row) => ({ kind: row.kind, description: row.description,
      amountCents: Number(row.amount_cents), dueDate: row.due_date, period: row.period, url: row.url,
      ...(row.split_max && row.split_max >= 2 ? { splitMax: Number(row.split_max) } : {}),
      ...(row.project ? { project: row.project } : {}) }));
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
      requiresInvoice: group[0]!.requires_invoice,
      invoiceCount: invoices.rows.find((i) => i.client_id === clientId && i.due_date === dueDate && i.stage === stage)?.total ?? 0,
      totalCents: items.reduce((sum, item) => sum + item.amountCents, 0),
      items, months: groupByMonth(items), needsLink: items.some((item) => !item.url),
      message: messageFor(group[0]!.client_name, items, today, paidBefore),
      email: group[0]!.email ?? '',
      ...(() => { const mail = emailFor(group[0]!.client_name, items, today, paidBefore);
        return { emailSubject: mail.subject, emailBody: mail.body }; })(),
    };
  });
  return entries.sort((a, b) => BUCKET_ORDER[a.bucket] - BUCKET_ORDER[b.bucket] || a.days - b.days
    || a.clientName.localeCompare(b.clientName));
}
