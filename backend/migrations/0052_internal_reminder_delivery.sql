-- A ativação começa a contar a partir do momento em que o admin a confirmou.
alter table public.internal_reminders add column enabled_at timestamptz;
update public.internal_reminders set enabled_at = now() where enabled;

-- Uma ocorrência por lembrete e data local. O registro é criado ANTES da chamada
-- externa; um resultado incerto nunca é reenviado automaticamente.
create table public.internal_reminder_deliveries (
  id uuid primary key default gen_random_uuid(),
  reminder_id uuid references public.internal_reminders (id) on delete set null,
  reminder_name text not null,
  local_date date not null,
  local_time time without time zone not null,
  time_zone text not null,
  group_jid text not null,
  group_name text not null,
  status text not null default 'preparing'
    check (status in ('preparing', 'sent', 'failed', 'uncertain')),
  snapshot jsonb,
  message_text text,
  error_code text,
  claimed_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (reminder_id, local_date)
);

create index internal_reminder_deliveries_history_idx
  on public.internal_reminder_deliveries (claimed_at desc);
