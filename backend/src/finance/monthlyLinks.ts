import { nextMonthlyDueDate } from './dueDate';

type Db = { query: <R = Record<string, unknown>>(sql: string, values?: unknown[]) => Promise<{ rows: R[] }> };

export type MonthlyLinkError = 'missing' | 'client' | 'frequency' | 'description' | 'delivery' | 'unavailable'
  | 'already-issued' | 'store-contract' | 'store-unlinked';

/**
 * Cria (ou devolve) o link Tenka da mensalidade, em que o cliente escolhe Pix
 * todo mês ou cartão com cobrança automática. Usado pela equipe no projeto e
 * pelo link de cobrança do cliente ("próximos meses").
 *
 * `fromTracking`: aceita mensalidade ativa em "só acompanhamento"; o link
 * começa na competência seguinte à última já lançada.
 */
export async function createMonthlyTenkaLink(db: Db, projectId: string, userId: string | null,
  opts: { fromTracking?: boolean } = {}): Promise<{ token: string } | MonthlyLinkError> {
  const found = await db.query<{
    id: string; service_name: string; amount_cents: number; due_day: number;
    next_due_date: string; frequency: string; tracking_only: boolean;
    first_due_date: string | null; status: string; asaas_subscription_id: string | null;
    hosting_status: string; finalized_at: string | null; project_status: string; client_id: string | null;
    archived_at: string | null; archive_requested_at: string | null;
  }>(`select ps.id, ps.service_name, ps.amount_cents, ps.due_day, ps.frequency, ps.tracking_only,
      ps.next_due_date::text, ps.first_due_date::text, ps.status,
      ps.asaas_subscription_id, ps.hosting_status, p.finalized_at, p.status as project_status,
      p.client_id, p.archived_at, p.archive_requested_at
    from public.projects p join public.project_subscriptions ps on ps.project_id = p.id
    where p.id = $1 for update of p, ps`, [projectId]);
  const row = found.rows[0];
  if (!row) return 'missing';
  if (!row.client_id) return 'client';
  if (row.frequency !== 'monthly') return 'frequency';
  if (!row.service_name.trim()) return 'description';
  // Entregue: marca de entrega ou cartão na coluna "Finalizado" (arrastar o cartão não grava a marca).
  const delivered = Boolean(row.finalized_at) || row.project_status === 'finalizado';
  if (!delivered && row.hosting_status !== 'legacy' && !opts.fromTracking) return 'delivery';
  const trackedActive = Boolean(opts.fromTracking && row.tracking_only && row.status === 'active');
  if (row.archived_at || row.archive_requested_at || row.asaas_subscription_id
    || !(['inactive', 'draft'].includes(row.status) || trackedActive)) return 'unavailable';
  const storeContract = await db.query<{ project_id: string | null }>(
    `select sc.project_id from public.store_charges sc
       join public.store_orders o on o.id = sc.order_id
      where sc.kind = 'subscription' and sc.status = 'paid'
        and coalesce(sc.subscription_status, '') <> 'cancelled'
        and (sc.project_id = $1 or (sc.project_id is null and
          coalesce(o.client_id, (select id from public.clients buyer
            where lower(buyer.email) = lower(o.customer_email)
              and buyer.archived_at is null)) = $2))
      limit 1`, [projectId, row.client_id]);
  if (storeContract.rows[0]) return storeContract.rows[0].project_id ? 'store-contract' : 'store-unlinked';
  const existing = await db.query<{ token: string }>(
    'select token from public.finance_subscription_links where subscription_id = $1 and revoked_at is null', [row.id]);
  if (existing.rows[0]) return existing.rows[0];

  const today = (await db.query<{ today: string }>("select timezone('America/Sao_Paulo',now())::date::text as today")).rows[0]!.today;
  const original = row.first_due_date ?? row.next_due_date;
  let due = original;
  if (trackedActive) {
    // Começa na competência seguinte à última lançada (a do link já paga).
    const last = await db.query<{ next: string | null }>(
      `select (max(competence) + interval '1 month')::date::text as next from public.subscription_payments
        where project_id = $1 and client_service_id is null and status <> 'cancelled'`, [projectId]);
    const month = last.rows[0]?.next ?? `${today.slice(0, 7)}-01`;
    const lastDay = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
    due = `${month.slice(0, 7)}-${String(Math.min(row.due_day, lastDay)).padStart(2, '0')}`;
  }
  if (due < today) due = nextMonthlyDueDate(row.due_day);
  if (due !== original) {
    await db.query('update public.project_subscriptions set first_due_date = $2::date, next_due_date = $2::date where id = $1',
      [row.id, due]);
  }
  // Um link não pode se sobrepor a fatura, lote ou Checkout existente.
  const issued = await db.query(
    `select 1 from public.subscription_payments sp
      where sp.project_id = $1 and sp.client_service_id is null
        and sp.competence = date_trunc('month',$2::date)::date and sp.status <> 'cancelled'
     union all select 1 from public.asaas_checkout_sessions cs
      where cs.subscription_id = $3 and cs.status in ('queued','active','uncertain','paid')
     union all select 1 from public.asaas_operations ao
      where ao.subscription_id = $3 and ao.status in ('pending','processing','uncertain')
     limit 1`, [projectId, due, row.id]);
  if (issued.rows[0]) return 'already-issued';
  const inserted = await db.query<{ token: string }>(
    `insert into public.finance_subscription_links (subscription_id, description, amount_cents, first_due_date, created_by)
     values ($1,$2,$3,$4::date,$5) returning token`,
    [row.id, row.service_name.trim(), row.amount_cents, due, userId]);
  return inserted.rows[0]!;
}
