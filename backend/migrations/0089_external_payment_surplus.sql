-- Sobra de pagamento externo: crédito não utilizado ou diferença desconsiderada.
-- Nenhuma das duas opções é receita avulsa; o crédito só pode ser consumido por fluxo explícito posterior.
alter table public.external_payment_allocations drop constraint if exists external_payment_allocations_kind_check;
alter table public.external_payment_allocations add constraint external_payment_allocations_kind_check
  check (kind in ('existing','settled','created','other','credit','ignored'));
alter table public.external_payment_allocations drop constraint if exists external_payment_allocations_check;
alter table public.external_payment_allocations add constraint external_payment_allocations_check
  check (kind in ('other','credit','ignored') or (project_payment_id is null) <> (subscription_payment_id is null));
