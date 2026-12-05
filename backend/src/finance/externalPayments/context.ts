import type { Db } from './model';

/**
 * Tudo do cliente que um pagamento externo pode explicar: projetos, o que está
 * em aberto e as baixas manuais próximas da data que ainda não têm comprovante.
 */
export async function reconcileContext(db: Db, paymentId: string, clientId: string) {
  const external = await db.query<{ payment_date: string | null }>(
    `select coalesce(payment_date, due_date)::text as payment_date
       from public.asaas_external_payments where asaas_payment_id = $1`, [paymentId]);
  const date = external.rows[0]?.payment_date ?? null;
  const [projects, openStages, openMonths, paidStages, paidMonths, subscriptions, services] = await Promise.all([
    // Resumo do projeto para o operador ver o que já existe antes de criar outro.
    db.query(`select id, name, archived_at is not null as archived, value_cents,
         not exists (select 1 from public.project_payments pp where pp.project_id = projects.id) as without_stages,
         coalesce((select sum(pp.amount_cents) from public.project_payments pp
           where pp.project_id = projects.id and pp.status = 'paid'), 0)::bigint as paid_cents,
         coalesce((select sum(pp.amount_cents) from public.project_payments pp
           where pp.project_id = projects.id and pp.status in ('pending','overdue')), 0)::bigint as open_cents
       from public.projects
       where client_id = $1 order by archived_at nulls first, created_at desc`, [clientId]),
    db.query(`select pp.id, pp.project_id, p.name as project_name, pp.name, pp.amount_cents,
         pp.due_date::text as due_date, pp.status,
         -- Cancelada no Asaas não cobra mais: pode ser marcada como paga por fora.
         case when pp.status = 'cancelled' then false else
         ((pp.asaas_payment_id is not null and pp.asaas_payment_id <> $3) or pp.mp_payment_id is not null or exists (
           select 1 from public.finance_project_payment_links l where l.project_payment_id = pp.id
              and l.revoked_at is null and l.method is not null and pp.asaas_payment_id is distinct from $3)) end as issued,
         -- Etapa cancelada com outro Pix de mesmo valor nas pendências: provavelmente é dele.
         case when pp.status = 'cancelled' then (select min(coalesce(e.payment_date, e.due_date))::text
           from public.asaas_external_payments e where e.kind = 'pix_direct' and e.resolution = 'pending'
            and e.asaas_payment_id <> $3 and e.value_cents = pp.amount_cents
            and abs(coalesce(e.payment_date, e.due_date) - coalesce(pp.due_date, e.payment_date)) <= 60) end as matching_pix_date
       from public.project_payments pp join public.projects p on p.id = pp.project_id
      where p.client_id = $1 and (pp.status in ('pending','overdue')
        or (pp.status = 'cancelled' and p.archived_at is null
            -- Etapa trocada por parcelas do Pix parcelado não é pagamento pendente.
            and pp.provider_status is distinct from 'REPLACED_BY_INSTALLMENTS'
            and ($2::date is null or coalesce(pp.due_date, pp.updated_at::date) >= $2::date - 180)))
      order by pp.due_date nulls last`, [clientId, date, paymentId]),
    db.query(`select sp.id, sp.project_id, p.name as project_name, sp.competence::text as competence,
         sp.amount_cents, sp.due_date::text as due_date, sp.status,
         coalesce(cs.name, nullif(ps.service_name, ''), 'Mensalidade') as item_name,
         ((sp.asaas_payment_id is not null and sp.asaas_payment_id <> $2) or sp.mp_payment_id is not null or exists (
           select 1 from public.finance_subscription_links l where l.first_payment_id = sp.id and sp.asaas_payment_id is distinct from $2)) as issued
       from public.subscription_payments sp join public.projects p on p.id = sp.project_id
       left join public.client_services cs on cs.id = sp.client_service_id
       left join public.project_subscriptions ps on ps.id = sp.subscription_id
      where p.client_id = $1 and sp.status in ('pending','overdue') order by sp.competence`, [clientId, paymentId]),
    db.query(`select pp.id, pp.project_id, p.name as project_name, pp.name, pp.amount_cents,
         coalesce(pp.payment_date, pp.paid_at::date)::text as paid_on
       from public.project_payments pp join public.projects p on p.id = pp.project_id
      where p.client_id = $1 and pp.status = 'paid' and pp.asaas_payment_id is null and pp.mp_payment_id is null
        and not exists (select 1 from public.external_payment_allocations a where a.project_payment_id = pp.id)
        and not exists (select 1 from public.external_credit_applications ca where ca.project_payment_id = pp.id)
        and ($2::date is null or abs(coalesce(pp.payment_date, pp.paid_at::date) - $2::date) <= 60)
      order by paid_on desc`, [clientId, date]),
    db.query(`select sp.id, sp.project_id, p.name as project_name, sp.competence::text as competence,
         sp.amount_cents, coalesce(sp.payment_date, sp.client_payment_date, sp.paid_at::date)::text as paid_on,
         coalesce(cs.name, nullif(ps.service_name, ''), 'Mensalidade') as item_name
       from public.subscription_payments sp join public.projects p on p.id = sp.project_id
       left join public.client_services cs on cs.id = sp.client_service_id
       left join public.project_subscriptions ps on ps.id = sp.subscription_id
      where p.client_id = $1 and sp.status in ('legacy_paid','received','confirmed') and sp.source in ('manual','service')
        and sp.asaas_payment_id is null
        and not exists (select 1 from public.external_payment_allocations a where a.subscription_payment_id = sp.id)
        and not exists (select 1 from public.external_credit_applications ca where ca.subscription_payment_id = sp.id)
        and ($2::date is null or abs(coalesce(sp.payment_date, sp.client_payment_date, sp.paid_at::date) - $2::date) <= 60)
      order by paid_on desc`, [clientId, date]),
    // managed: cobrança automática no provedor (assinatura Asaas ou cartão MP);
    // o valor dela só muda pela gestão da mensalidade.
    db.query(`select ps.id, ps.project_id, p.name as project_name, ps.amount_cents, ps.service_name,
         (ps.asaas_subscription_id is not null or exists (select 1 from public.finance_subscription_links l
           where l.subscription_id = ps.id and l.method = 'card' and l.revoked_at is null)) as managed
       from public.project_subscriptions ps join public.projects p on p.id = ps.project_id
      where p.client_id = $1 and p.archived_at is null`, [clientId]),
    // Serviços recorrentes que já existem, para não cadastrar o mesmo de novo.
    db.query(`select cs.id, cs.project_id, cs.name, cs.amount_cents, cs.frequency, cs.next_due_date::text as next_due_date
       from public.client_services cs join public.projects p on p.id = cs.project_id
      where p.client_id = $1 and cs.status = 'active' order by cs.name`, [clientId]),
  ]);
  return { paymentDate: date, projects: projects.rows, openStages: openStages.rows, openMonths: openMonths.rows,
    paidStages: paidStages.rows, paidMonths: paidMonths.rows, subscriptions: subscriptions.rows,
    services: services.rows };
}
