-- Nota fiscal enviada junto da cobrança (docs/COBRANCAS-NF-EMAIL.md, passo 3).
--
-- Registro de fundo: fica no histórico do cliente, não na lista. O PDF mora no
-- próprio banco (mesmo padrão das miniaturas da loja), até 5 MB.
-- `due_date`/`stage` amarram a nota à cobrança da régua em que foi enviada.

alter table public.clients
  add column if not exists requires_invoice boolean not null default false;

create table if not exists public.billing_invoices (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null references public.clients (id) on delete cascade,
  due_date    date not null,
  stage       text not null,
  number      text not null default '' check (char_length(number) <= 60),
  file_name   text not null check (char_length(file_name) between 1 and 200),
  size_bytes  integer not null check (size_bytes between 1 and 5242880),
  content     bytea not null,
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now()
);

create index if not exists billing_invoices_client_idx
  on public.billing_invoices (client_id, due_date desc);
