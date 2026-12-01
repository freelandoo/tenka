-- Link de cobrança do cliente: várias cobranças de um mesmo cliente num link
-- só. O cliente escolhe Pix (cobrança consolidada no Asaas) ou cartão
-- (checkout do Mercado Pago com os itens). Fica aberto até ser revogado.
create table if not exists public.finance_client_links (
  id uuid primary key default gen_random_uuid(),
  token text not null unique default encode(gen_random_bytes(24), 'hex'),
  client_id uuid not null references public.clients(id),
  status text not null default 'open' check (status in ('open','paid','revoked')),
  method text check (method in ('pix','card')),
  checkout_state text not null default 'open' check (checkout_state in ('open','creating','ready','uncertain')),
  billing_batch_id uuid references public.client_billing_batches(id),
  mp_preference_id text,
  mp_checkout_url text,
  mp_payment_id text unique,
  contact_email text,
  total_cents bigint not null check (total_cents > 0),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  chosen_at timestamptz,
  paid_at timestamptz,
  revoked_at timestamptz
);
create index if not exists finance_client_links_client_idx on public.finance_client_links (client_id, status);

-- Cada item aponta para uma etapa de projeto ou uma cobrança mensal (mensalidade/serviço).
create table if not exists public.finance_client_link_items (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.finance_client_links(id) on delete cascade,
  project_id uuid not null references public.projects(id),
  project_payment_id uuid references public.project_payments(id),
  subscription_payment_id uuid references public.subscription_payments(id),
  description text not null,
  amount_cents bigint not null check (amount_cents > 0),
  check ((project_payment_id is null) <> (subscription_payment_id is null))
);
create index if not exists finance_client_link_items_link_idx on public.finance_client_link_items (link_id);
create index if not exists finance_client_link_items_pp_idx on public.finance_client_link_items (project_payment_id);
create index if not exists finance_client_link_items_sp_idx on public.finance_client_link_items (subscription_payment_id);

-- Linha do tempo do link: criado, aberto, escolha, Pix pronto, pago, revogado.
create table if not exists public.finance_client_link_events (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.finance_client_links(id) on delete cascade,
  kind text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists finance_client_link_events_link_idx on public.finance_client_link_events (link_id, created_at);
