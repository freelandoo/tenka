-- E-mail informado pelo cliente num link público vale só para aquela cobrança.
-- O e-mail do cadastro liga comprador da Loja ao portal do cliente, então ele
-- só muda com aprovação da equipe (aba Pendências).
alter table public.finance_project_payment_links add column if not exists contact_email text;
alter table public.finance_subscription_links add column if not exists contact_email text;

create table if not exists public.client_contact_suggestions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  email text not null,
  source text not null,
  resolution text check (resolution in ('saved','discarded')),
  resolved_by uuid references public.profiles(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (client_id, email)
);
