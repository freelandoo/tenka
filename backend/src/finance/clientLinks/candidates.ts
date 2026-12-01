import type { Candidate, Db } from './model';

const BUSY_BATCH = (column: string, ref: string) => `exists (select 1 from public.client_billing_batch_items bi
  join public.client_billing_batches b on b.id = bi.batch_id
  where bi.${column} = ${ref} and bi.status = 'active' and b.status in ('draft','queued','synced','overdue'))`;
const IN_OPEN_LINK = (column: string, ref: string) => `exists (select 1 from public.finance_client_link_items i
  join public.finance_client_links l on l.id = i.link_id where i.${column} = ${ref} and l.status = 'open')`;

const monthLabel = (competence: string) => `${competence.slice(5, 7)}/${competence.slice(0, 4)}`;

/**
 * Cobranças de um cliente que podem entrar num link: etapas e mensalidades em
 * aberto que nenhum provedor está cobrando, e mensalidades/serviços "só
 * acompanhamento" do mês atual e do próximo que ainda não foram lançados.
 */
export async function listCandidates(db: Db, clientId: string): Promise<Candidate[]> {
  const [stages, months, recurring, services] = await Promise.all([
    db.query<{ id: string; project_id: string; project_name: string; name: string; amount_cents: number; due_date: string | null }>(
      `select pp.id, pp.project_id, p.name as project_name, pp.name, pp.amount_cents, pp.due_date::text as due_date
         from public.project_payments pp join public.projects p on p.id = pp.project_id
        where p.client_id = $1 and p.archived_at is null and p.archive_requested_at is null
          and pp.status in ('pending','overdue') and pp.amount_cents > 0
          and pp.asaas_payment_id is null and pp.mp_payment_id is null and pp.sync_status in ('local','failed')
          and not exists (select 1 from public.finance_project_payment_links l where l.project_payment_id = pp.id
                           and l.revoked_at is null and l.method is not null)
          and not ${BUSY_BATCH('project_payment_id', 'pp.id')} and not ${IN_OPEN_LINK('project_payment_id', 'pp.id')}
        order by p.name, pp.position`, [clientId]),
    db.query<{ id: string; project_id: string; project_name: string; item_name: string; competence: string;
      amount_cents: number; due_date: string | null; is_service: boolean }>(
      `select sp.id, sp.project_id, p.name as project_name, sp.competence::text as competence, sp.amount_cents,
              sp.due_date::text as due_date, sp.client_service_id is not null as is_service,
              coalesce(cs.name, nullif(ps.service_name, ''), 'Mensalidade') as item_name
         from public.subscription_payments sp join public.projects p on p.id = sp.project_id
         left join public.client_services cs on cs.id = sp.client_service_id
         left join public.project_subscriptions ps on ps.id = sp.subscription_id
        where p.client_id = $1 and p.archived_at is null and sp.status in ('pending','overdue')
          and sp.asaas_payment_id is null and sp.mp_payment_id is null
          and not exists (select 1 from public.finance_subscription_links l where l.first_payment_id = sp.id)
          and not ${BUSY_BATCH('subscription_payment_id', 'sp.id')} and not ${IN_OPEN_LINK('subscription_payment_id', 'sp.id')}
        order by p.name, sp.competence`, [clientId]),
    db.query<{ id: string; project_id: string; project_name: string; name: string; amount_cents: number; competence: string }>(
      `select ps.id, ps.project_id, p.name as project_name, coalesce(nullif(ps.service_name, ''), 'Mensalidade') as name,
              ps.amount_cents, to_char(m, 'YYYY-MM') as competence
         from public.project_subscriptions ps join public.projects p on p.id = ps.project_id
         cross join generate_series(date_trunc('month', timezone('America/Sao_Paulo', now())),
           date_trunc('month', timezone('America/Sao_Paulo', now())) + interval '1 month', interval '1 month') m
        where p.client_id = $1 and p.archived_at is null and ps.status = 'active' and ps.tracking_only
          and ps.amount_cents > 0 and (ps.first_due_date is null or date_trunc('month', ps.first_due_date) <= m)
          and not exists (select 1 from public.subscription_payments sp where sp.project_id = ps.project_id
                           and sp.client_service_id is null and sp.competence = m::date and sp.status <> 'cancelled')
        order by p.name, m`, [clientId]),
    db.query<{ id: string; project_id: string; project_name: string; name: string; amount_cents: number; next_due_date: string }>(
      `select cs.id, cs.project_id, p.name as project_name, cs.name, cs.amount_cents, cs.next_due_date::text as next_due_date
         from public.client_services cs join public.projects p on p.id = cs.project_id
        where p.client_id = $1 and p.archived_at is null and cs.status = 'active' and cs.tracking_only
          and date_trunc('month', cs.next_due_date)
              <= date_trunc('month', timezone('America/Sao_Paulo', now())) + interval '1 month'
          and not exists (select 1 from public.subscription_payments sp where sp.client_service_id = cs.id
                           and sp.competence = date_trunc('month', cs.next_due_date)::date and sp.status <> 'cancelled')
        order by p.name, cs.name`, [clientId]),
  ]);
  return [
    ...stages.rows.map((r): Candidate => ({ key: `pp:${r.id}`, projectId: r.project_id, projectName: r.project_name,
      kind: 'stage', description: r.name, amountCents: Number(r.amount_cents), dueDate: r.due_date, toCreate: false })),
    ...months.rows.map((r): Candidate => ({ key: `sp:${r.id}`, projectId: r.project_id, projectName: r.project_name,
      kind: r.is_service ? 'service' : 'monthly', description: `${r.item_name} ${monthLabel(r.competence)}`,
      amountCents: Number(r.amount_cents), dueDate: r.due_date, toCreate: false })),
    ...recurring.rows.map((r): Candidate => ({ key: `sub:${r.id}:${r.competence}`, projectId: r.project_id,
      projectName: r.project_name, kind: 'monthly', description: `${r.name} ${monthLabel(r.competence)}`,
      amountCents: Number(r.amount_cents), dueDate: null, toCreate: true })),
    ...services.rows.map((r): Candidate => ({ key: `svc:${r.id}:${r.next_due_date.slice(0, 7)}`, projectId: r.project_id,
      projectName: r.project_name, kind: 'service', description: `${r.name} ${monthLabel(r.next_due_date.slice(0, 7))}`,
      amountCents: Number(r.amount_cents), dueDate: r.next_due_date, toCreate: true })),
  ];
}
