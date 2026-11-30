-- Link publico de cobranca de etapa de projeto. O token apenas apresenta uma
-- obrigacao existente; a escolha do metodo e o webhook usam o mesmo pagamento.
create table if not exists public.finance_project_payment_links (
  id uuid primary key default gen_random_uuid(),
  project_payment_id uuid not null references public.project_payments(id) on delete cascade,
  token text not null unique default encode(gen_random_bytes(24), 'hex'),
  method text check (method in ('pix', 'card')),
  checkout_state text not null default 'open'
    check (checkout_state in ('open', 'creating', 'ready', 'uncertain')),
  mp_preference_id text,
  mp_checkout_url text not null default '',
  revoked_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists finance_project_payment_links_active_uniq
  on public.finance_project_payment_links(project_payment_id)
  where revoked_at is null;
create unique index if not exists finance_project_payment_links_mp_uniq
  on public.finance_project_payment_links(mp_preference_id)
  where mp_preference_id is not null;

alter table public.project_payments
  add column if not exists mp_payment_id text;
create unique index if not exists project_payments_mp_payment_uniq
  on public.project_payments(mp_payment_id) where mp_payment_id is not null;

drop trigger if exists finance_project_payment_links_touch on public.finance_project_payment_links;
create trigger finance_project_payment_links_touch
  before update on public.finance_project_payment_links
  for each row execute function public.touch_updated_at();
