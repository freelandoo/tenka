import type { Db } from '../finance/clientLinks/model';
import { confirmCollectionsSent } from './confirmation';

/**
 * Histórico de cobrança de um cliente (clique no nome em Cobranças).
 *
 * v1 lê `collection_contacts`: uma linha por etapa da régua já tratada, com o
 * canal (WhatsApp confirmado pelo Evolution ou marcado à mão). A ordem dentro
 * do vencimento vira "1ª, 2ª, 3ª cobrança". E-mail e nota fiscal entram com
 * `collection_sends` (docs/COBRANCAS-NF-EMAIL.md).
 */
export interface HistorySend {
  order: number;
  stage: string;
  via: 'whatsapp' | 'manual' | 'email' | null;
  sentAt: string | null;
  /** Clicou em "Abrir no WhatsApp" e o envio ainda não foi confirmado. */
  openedAt: string | null;
}

export interface HistoryDue {
  dueDate: string;
  totalCents: number;
  paidCents: number;
  /** Todos os itens do vencimento pagos. */
  paid: boolean;
  items: Array<{ description: string; amountCents: number; paid: boolean }>;
  sends: HistorySend[];
  /** Notas fiscais enviadas junto, com a etapa da régua em que foram. */
  invoices: Array<{ id: string; stage: string; number: string; fileName: string; createdAt: string }>;
}

export interface CollectionHistory {
  clientName: string;
  summary: { sent: number; whatsapp: number; manual: number; email: number; awaiting: number; lastSentAt: string | null };
  dues: HistoryDue[];
}

const PAID = `('paid','confirmed','received','legacy_paid')`;

export async function collectionHistory(db: Db, clientId: string): Promise<CollectionHistory | null> {
  const client = await db.query<{ name: string }>('select name from public.clients where id = $1', [clientId]);
  if (!client.rows[0]) return null;
  await confirmCollectionsSent(db, [clientId]);

  const [contacts, items, invoices] = await Promise.all([
    db.query<{ due_date: string; stage: string; sent_via: 'whatsapp' | 'manual' | 'email'; sent_at: string | null; opened_at: string | null }>(
      `select due_date::text as due_date, stage, sent_via, sent_at::text as sent_at, opened_at::text as opened_at
         from public.collection_contacts
        where client_id = $1 and (sent_at is not null or opened_at is not null)
        order by due_date desc, coalesce(sent_at, opened_at)`, [clientId]),
    db.query<{ due_date: string; description: string; amount_cents: number; paid: boolean }>(
      `select pp.due_date::text as due_date, pp.name || ' · ' || p.name as description, pp.amount_cents,
              pp.status in ${PAID} as paid
         from public.project_payments pp join public.projects p on p.id = pp.project_id
        where p.client_id = $1 and pp.due_date is not null and pp.status not in ('draft','cancelled')
       union all
       select sp.due_date::text, coalesce(cs.name, nullif(ps.service_name, ''), 'Mensalidade') || ' · ' || p.name,
              sp.amount_cents, sp.status in ${PAID}
         from public.subscription_payments sp join public.projects p on p.id = sp.project_id
         left join public.client_services cs on cs.id = sp.client_service_id
         left join public.project_subscriptions ps on ps.id = sp.subscription_id
        where p.client_id = $1 and sp.due_date is not null and sp.status <> 'cancelled'`, [clientId]),
    db.query<{ id: string; due_date: string; stage: string; number: string; file_name: string; created_at: string }>(
      `select id, due_date::text as due_date, stage, number, file_name, created_at::text as created_at
         from public.billing_invoices where client_id = $1 order by created_at`, [clientId]),
  ]);

  const byDue = new Map<string, HistoryDue>();
  const dueOf = (dueDate: string) => {
    let due = byDue.get(dueDate);
    if (!due) {
      due = { dueDate, totalCents: 0, paidCents: 0, paid: false, items: [], sends: [], invoices: [] };
      byDue.set(dueDate, due);
    }
    return due;
  };
  for (const row of contacts.rows) {
    const due = dueOf(row.due_date);
    due.sends.push({ order: due.sends.length + 1, stage: row.stage,
      via: row.sent_at ? row.sent_via : null, sentAt: row.sent_at, openedAt: row.sent_at ? null : row.opened_at });
  }
  // Nota sem envio registrado também abre o vencimento: foi anexada à cobrança.
  for (const row of invoices.rows) {
    dueOf(row.due_date).invoices.push({ id: row.id, stage: row.stage, number: row.number,
      fileName: row.file_name, createdAt: row.created_at });
  }
  // Só vencimentos que já tiveram cobrança: o histórico é de contatos, não do financeiro inteiro.
  for (const row of items.rows) {
    const due = byDue.get(row.due_date);
    if (!due) continue;
    const amount = Number(row.amount_cents);
    due.items.push({ description: row.description, amountCents: amount, paid: row.paid });
    due.totalCents += amount;
    if (row.paid) due.paidCents += amount;
  }
  for (const due of byDue.values()) due.paid = due.items.length > 0 && due.items.every((item) => item.paid);

  const sends = contacts.rows.filter((row) => row.sent_at);
  return {
    clientName: client.rows[0].name,
    summary: {
      sent: sends.length,
      whatsapp: sends.filter((row) => row.sent_via === 'whatsapp').length,
      manual: sends.filter((row) => row.sent_via === 'manual').length,
      email: sends.filter((row) => row.sent_via === 'email').length,
      awaiting: contacts.rows.length - sends.length,
      lastSentAt: sends.map((row) => row.sent_at!).sort().at(-1) ?? null,
    },
    dues: [...byDue.values()].sort((a, b) => b.dueDate.localeCompare(a.dueDate)),
  };
}
