-- Chamadas WhatsApp iniciadas pelo número conectado e observadas no webhook CALL.
create table public.wa_sales_calls (
  id uuid primary key default gen_random_uuid(),
  instance_id uuid not null references public.wa_instances (id) on delete cascade,
  call_id text not null,
  phone text not null,
  started_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (instance_id, call_id)
);

create index wa_sales_calls_day_idx on public.wa_sales_calls (started_at);
