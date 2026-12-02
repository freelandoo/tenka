import { monthAvailable, stageAvailable } from './availability';
import type { Candidate, Db } from './model';

/** Data do link aberto (sem escolha) em que o item já está; null quando está livre. */
const OPEN_LINK_DATE = (column: string, ref: string) => `(select to_char(l.created_at, 'YYYY-MM-DD')
  from public.finance_client_link_items i join public.finance_client_links l on l.id = i.link_id
  where i.${column} = ${ref} and l.status = 'open' and l.method is null order by l.created_at desc limit 1)`;

const monthLabel = (competence: string) => `${competence.slice(5, 7)}/${competence.slice(0, 4)}`;

/**
 * Cobranças de um cliente que podem entrar num link: etapas e mensalidades em
 * aberto que nenhum provedor está cobrando, e mensalidades/serviços "só
 * acompanhamento" do mês atual e do próximo que ainda não foram lançados.
 */
export async function listCandidates(db: Db, clientId: string, opts: { regroup?: boolean } = {}): Promise<Candidate[]> {
  const regroup = Boolean(opts.regroup);
  const [stages, months, recurring, services] = await Promise.all([
    db.query<{ id: string; project_id: string; project_name: string; name: string; amount_cents: number; due_date: string | null;
      link_created: string | null; plan_count: number | null }>(
      `select pp.id, pp.project_id, p.name as project_name, pp.name, pp.amount_cents, pp.due_date::text as due_date,
              (select l.installments from public.finance_client_links l where l.id = pp.installment_link_id) as plan_count,
              ${OPEN_LINK_DATE('project_payment_id', 'pp.id')} as link_created
         from public.project_payments pp join public.projects p on p.id = pp.project_id
        where p.client_id = $1 and p.archived_at is null and p.archive_requested_at is null
          and ${stageAvailable('null', 'null', 'pp', regroup)}
        order by p.name, pp.position`, [clientId]),
    db.query<{ id: string; project_id: string; project_name: string; item_name: string; competence: string;
      amount_cents: number; due_date: string | null; is_service: boolean; link_created: string | null }>(
      `select sp.id, sp.project_id, p.name as project_name, sp.competence::text as competence, sp.amount_cents,
              ${OPEN_LINK_DATE('subscription_payment_id', 'sp.id')} as link_created,
              sp.due_date::text as due_date, sp.client_service_id is not null as is_service,
              coalesce(cs.name, nullif(ps.service_name, ''), 'Mensalidade') as item_name
         from public.subscription_payments sp join public.projects p on p.id = sp.project_id
         left join public.client_services cs on cs.id = sp.client_service_id
         left join public.project_subscriptions ps on ps.id = sp.subscription_id
        where p.client_id = $1 and p.archived_at is null and ${monthAvailable('null', 'null', 'sp', regroup)}
        order by p.name, sp.competence`, [clientId]),
    db.query<{ id: string; project_id: string; project_name: string; name: string; amount_cents: number; competence: string; due_date: string }>(
      `select ps.id, ps.project_id, p.name as project_name, coalesce(nullif(ps.service_name, ''), 'Mensalidade') as name,
              ps.amount_cents, to_char(m, 'YYYY-MM') as competence,
              (m + (least(ps.due_day, extract(day from (m + interval '1 month - 1 day'))::int) - 1) * interval '1 day')::date::text as due_date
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
      kind: 'stage', description: r.name, amountCents: Number(r.amount_cents), dueDate: r.due_date, toCreate: false,
      ...(r.link_created ? { inOpenLink: r.link_created } : {}),
      ...(r.plan_count ? { planInstallments: r.plan_count } : {}) })),
    ...months.rows.map((r): Candidate => ({ key: `sp:${r.id}`, projectId: r.project_id, projectName: r.project_name,
      kind: r.is_service ? 'service' : 'monthly', description: `${r.item_name} ${monthLabel(r.competence)}`,
      amountCents: Number(r.amount_cents), dueDate: r.due_date, toCreate: false,
      ...(r.link_created ? { inOpenLink: r.link_created } : {}) })),
    ...recurring.rows.map((r): Candidate => ({ key: `sub:${r.id}:${r.competence}`, projectId: r.project_id,
      projectName: r.project_name, kind: 'monthly', description: `${r.name} ${monthLabel(r.competence)}`,
      amountCents: Number(r.amount_cents), dueDate: r.due_date, toCreate: true })),
    ...services.rows.map((r): Candidate => ({ key: `svc:${r.id}:${r.next_due_date.slice(0, 7)}`, projectId: r.project_id,
      projectName: r.project_name, kind: 'service', description: `${r.name} ${monthLabel(r.next_due_date.slice(0, 7))}`,
      amountCents: Number(r.amount_cents), dueDate: r.next_due_date, toCreate: true })),
  ];
}

/**
 * Etapas já pagas do cliente, para a equipe mostrar no link ("você já pagou a
 * entrada"). Só exibição: não entram no total nem na baixa.
 */
export async function listPaid(db: Db, clientId: string) {
  const { rows } = await db.query<{ id: string; project_id: string; project_name: string; name: string;
    amount_cents: number; paid_on: string | null }>(
    `select pp.id, pp.project_id, p.name as project_name, pp.name, pp.amount_cents,
            coalesce(pp.payment_date, pp.paid_at::date)::text as paid_on
       from public.project_payments pp join public.projects p on p.id = pp.project_id
      where p.client_id = $1 and p.archived_at is null and pp.status = 'paid' and pp.amount_cents > 0
      order by coalesce(pp.payment_date, pp.paid_at::date) desc nulls last limit 30`, [clientId]);
  return rows.map((r) => ({ key: `pp:${r.id}`, projectId: r.project_id, projectName: r.project_name,
    description: r.name, amountCents: Number(r.amount_cents), paidOn: r.paid_on }));
}

const inOpenLink = (column: string, ref: string) => `exists (select 1 from public.finance_client_link_items i
  join public.finance_client_links l on l.id = i.link_id where i.${column} = ${ref} and l.status = 'open')`;

/**
 * Cobranças em aberto do cliente que NÃO podem entrar num link novo, com o
 * motivo: a equipe vê o que ficou de fora em vez de achar que sumiu.
 */
export async function listExcluded(db: Db, clientId: string) {
  const { rows } = await db.query<{ project_name: string; description: string; amount_cents: number;
    due_date: string | null; in_link: boolean }>(
    `select p.name as project_name, pp.name as description, pp.amount_cents, pp.due_date::text as due_date,
            ${inOpenLink('project_payment_id', 'pp.id')} as in_link
       from public.project_payments pp join public.projects p on p.id = pp.project_id
      where p.client_id = $1 and p.archived_at is null and pp.status in ('pending','overdue') and pp.amount_cents > 0
        and not ${stageAvailable('null', 'null', 'pp', true)}
     union all
     select p.name, coalesce(cs.name, nullif(ps.service_name, ''), 'Mensalidade') || ' ' || to_char(sp.competence, 'MM/YYYY'),
            sp.amount_cents, sp.due_date::text, ${inOpenLink('subscription_payment_id', 'sp.id')}
       from public.subscription_payments sp join public.projects p on p.id = sp.project_id
       left join public.client_services cs on cs.id = sp.client_service_id
       left join public.project_subscriptions ps on ps.id = sp.subscription_id
      where p.client_id = $1 and p.archived_at is null and sp.status in ('pending','overdue') and not ${monthAvailable('null', 'null', 'sp', true)}
      order by 4 nulls last, 1`, [clientId]);
  return rows.map((r) => ({ projectName: r.project_name, description: r.description, amountCents: Number(r.amount_cents),
    dueDate: r.due_date, reason: r.in_link ? 'O cliente já escolheu como pagar em outro link aberto (revogue em Financeiro para reagrupar)'
      : 'Já emitida no Asaas, no Mercado Pago ou numa cobrança consolidada' }));
}
