-- Configuracoes dos resumos internos. Nenhuma linha e criada ou ativada aqui.
-- A conversa pode sumir ao desconectar a instancia; nesse caso o envio fica sem destino.
create table public.internal_reminders (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 120),
  cadence text not null check (cadence in ('daily', 'weekly')),
  weekdays smallint[] not null check (
    cardinality(weekdays) between 1 and 7
    and weekdays <@ array[1,2,3,4,5,6,7]::smallint[]
    and (cadence <> 'weekly' or cardinality(weekdays) = 1)
  ),
  local_time time without time zone not null,
  time_zone text not null default 'America/Sao_Paulo'
    check (char_length(trim(time_zone)) between 1 and 100),
  section_keys text[] not null check (cardinality(section_keys) > 0),
  target_conversation_id uuid references public.wa_conversations (id) on delete set null,
  enabled boolean not null default false,
  created_by uuid references public.profiles (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index internal_reminders_enabled_idx on public.internal_reminders (enabled)
  where enabled;

create trigger internal_reminders_touch before update on public.internal_reminders
  for each row execute function public.touch_updated_at();

-- O destino precisa ser um grupo da instancia atual no momento de ativar/enviar.
-- Essa verificacao pertence ao backend, pois o estado da conexao muda fora do banco.
