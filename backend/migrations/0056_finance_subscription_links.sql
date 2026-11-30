-- Um link representa o contrato e trava a escolha do meio de pagamento.
-- Os ciclos quitados continuam no histórico de subscription_payments.
create table if not exists public.finance_subscription_links (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.project_subscriptions(id) on delete cascade,
  token text not null unique default encode(gen_random_bytes(24), 'hex'),
  method text check (method in ('pix', 'card')),
  checkout_state text not null default 'open'
    check (checkout_state in ('open', 'creating', 'ready', 'uncertain')),
  description text not null,
  amount_cents bigint not null check (amount_cents > 0),
  first_due_date date not null,
  mp_preapproval_id text,
  checkout_url text not null default '',
  first_payment_id uuid references public.subscription_payments(id) on delete set null,
  revoked_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists finance_subscription_links_active_uniq
  on public.finance_subscription_links(subscription_id) where revoked_at is null;
create unique index if not exists finance_subscription_links_mp_uniq
  on public.finance_subscription_links(mp_preapproval_id) where mp_preapproval_id is not null;
create index if not exists finance_subscription_links_reconcile_idx
  on public.finance_subscription_links(updated_at)
  where mp_preapproval_id is not null and revoked_at is null;
drop trigger if exists finance_subscription_links_touch on public.finance_subscription_links;
create trigger finance_subscription_links_touch
  before update on public.finance_subscription_links
  for each row execute function public.touch_updated_at();

alter table public.subscription_payments
  add column if not exists mp_authorized_payment_id text,
  add column if not exists mp_payment_id text,
  add column if not exists mp_preapproval_id text;
create unique index if not exists subscription_payments_mp_authorized_uniq
  on public.subscription_payments(mp_authorized_payment_id)
  where mp_authorized_payment_id is not null;
create unique index if not exists subscription_payments_mp_payment_uniq
  on public.subscription_payments(mp_payment_id)
  where mp_payment_id is not null;

create table if not exists public.finance_subscription_payment_conflicts (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.project_subscriptions(id) on delete cascade,
  mp_authorized_payment_id text not null unique,
  competence date not null,
  reason text not null,
  created_at timestamptz not null default now()
);
