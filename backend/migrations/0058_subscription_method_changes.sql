alter table public.finance_subscription_links
  add column if not exists allowed_method text check (allowed_method in ('pix','card')),
  add column if not exists method_change_pending boolean not null default false;

create table if not exists public.finance_subscription_method_changes (
  id uuid primary key default gen_random_uuid(),
  old_link_id uuid not null unique references public.finance_subscription_links(id),
  new_link_id uuid references public.finance_subscription_links(id),
  target_method text not null check (target_method in ('pix','card')),
  effective_due_date date not null,
  status text not null default 'verifying' check (status in ('verifying','review','ready')),
  reason text not null,
  last_error text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.store_charge_payments
  add column if not exists refunded_amount_cents bigint not null default 0
    check (refunded_amount_cents >= 0);
