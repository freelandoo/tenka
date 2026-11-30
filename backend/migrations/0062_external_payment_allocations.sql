-- Conciliação de pagamento recebido fora da Tenka (Pix direto, cobrança
-- manual no Asaas). O valor é dividido em linhas:
--   existing: comprovante de uma baixa que já estava registrada;
--   settled:  quitou uma etapa ou mensalidade em aberto, com a data do Pix;
--   created:  registrou uma competência de mensalidade que ainda não existia;
--   other:    receita avulsa (fica no próprio pagamento externo).
-- Cada registro da Tenka só pode ser comprovado por um pagamento externo.
create table if not exists public.external_payment_allocations (
  id uuid primary key default gen_random_uuid(),
  asaas_payment_id text not null references public.asaas_external_payments(asaas_payment_id) on delete cascade,
  kind text not null check (kind in ('existing','settled','created','other')),
  project_payment_id uuid references public.project_payments(id) on delete set null,
  subscription_payment_id uuid references public.subscription_payments(id) on delete set null,
  project_id uuid references public.projects(id) on delete set null,
  amount_cents bigint not null check (amount_cents > 0),
  note text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check (kind = 'other' or (project_payment_id is null) <> (subscription_payment_id is null))
);

create unique index if not exists external_payment_allocations_project_payment_uidx
  on public.external_payment_allocations (project_payment_id) where project_payment_id is not null;
create unique index if not exists external_payment_allocations_subscription_payment_uidx
  on public.external_payment_allocations (subscription_payment_id) where subscription_payment_id is not null;
create index if not exists external_payment_allocations_payment_idx
  on public.external_payment_allocations (asaas_payment_id);

-- "Confirmar cliente" de Pix direto passa a ser conciliação. O que foi
-- confirmado antes, sem divisão do valor, volta a "a conciliar" (o cliente
-- escolhido é mantido) para não somar de novo o que já tinha baixa manual.
update public.asaas_external_payments e
   set resolution = 'pending', resolved_at = null, resolved_by = null, updated_at = now()
 where e.kind = 'pix_direct' and e.resolution = 'linked'
   and not exists (select 1 from public.external_payment_allocations a
                    where a.asaas_payment_id = e.asaas_payment_id);
