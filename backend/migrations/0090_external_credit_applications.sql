-- Explicit application of reconciled external-payment credit; never mutate the source allocation.
create table public.external_credit_applications (
  id uuid primary key default gen_random_uuid(),
  credit_allocation_id uuid not null references public.external_payment_allocations(id) on delete restrict,
  project_payment_id uuid references public.project_payments(id) on delete restrict,
  subscription_payment_id uuid references public.subscription_payments(id) on delete restrict,
  amount_cents bigint not null check (amount_cents > 0),
  undo jsonb not null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check ((project_payment_id is null) <> (subscription_payment_id is null))
);
create unique index external_credit_applications_project_uidx on public.external_credit_applications(project_payment_id) where project_payment_id is not null;
create unique index external_credit_applications_subscription_uidx on public.external_credit_applications(subscription_payment_id) where subscription_payment_id is not null;
