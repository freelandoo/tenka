-- ============================================================================
-- TENKA Backend — 0078: horário e repetição dos post-its da diária
--
-- A série guarda a regra; cada ocorrência continua sendo um post-it comum em
-- daily_tasks (series_id + series_day = dia previsto pela regra). Mover o
-- post-it muda `day`, nunca `series_day`, então a ocorrência não renasce no
-- dia original.
--
-- `generated_until` só avança: o gerador nunca volta a um dia já gerado. Por
-- isso remover uma ocorrência isolada basta para ela não voltar, sem tabela
-- de exceções.
--
-- "Diária" é a semanal com todos os dias (ou só os úteis); não existe uma
-- frequência separada para isso.
-- ============================================================================

create table public.daily_task_series (
  id              uuid primary key default gen_random_uuid(),
  title           text not null check (char_length(trim(title)) > 0),
  description     text not null default '',
  color_key       text not null default 'amarelo'
                  check (color_key in ('amarelo', 'azul', 'verde', 'rosa',
                                       'laranja', 'roxo', 'ciano', 'coral')),
  project_id      uuid references public.projects (id) on delete set null,
  assignee_id     uuid references public.profiles (id) on delete set null,
  start_time      time without time zone,
  frequency       text not null check (frequency in ('weekly', 'monthly')),
  -- Dias ISO: segunda = 1 … domingo = 7.
  weekdays        smallint[] not null default '{}',
  -- 29–31 caem no último dia dos meses mais curtos.
  month_day       smallint check (month_day between 1 and 31),
  starts_on       date not null,
  ends_on         date,
  generated_until date not null,
  created_by      uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint daily_task_series_rule check (
    (frequency = 'weekly' and month_day is null
       and cardinality(weekdays) between 1 and 7
       and weekdays <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[])
    or (frequency = 'monthly' and month_day is not null and weekdays = '{}')
  ),
  constraint daily_task_series_period check (ends_on is null or ends_on >= starts_on)
);

create trigger daily_task_series_touch
  before update on public.daily_task_series
  for each row execute function public.touch_updated_at();

alter table public.daily_tasks
  add column start_time time without time zone,
  add column series_id  uuid references public.daily_task_series (id) on delete set null,
  add column series_day date;

create unique index daily_tasks_series_day_uidx
  on public.daily_tasks (series_id, series_day) where series_id is not null;

-- ---------------------------------------------------------------------------
-- daily_task_series_matches — a regra cai neste dia?
-- ---------------------------------------------------------------------------
create or replace function public.daily_task_series_matches(
  p_frequency text,
  p_weekdays  smallint[],
  p_month_day smallint,
  p_day       date
)
returns boolean
language sql immutable
as $$
  select case p_frequency
    when 'weekly' then extract(isodow from p_day)::smallint = any(p_weekdays)
    when 'monthly' then extract(day from p_day)::int = least(
      p_month_day::int,
      extract(day from (date_trunc('month', p_day) + interval '1 month - 1 day'))::int)
    else false
  end;
$$;

-- ---------------------------------------------------------------------------
-- generate_daily_task_occurrences — cria as ocorrências até p_until (inclusive).
-- Idempotente: o índice único (series_id, series_day) segura corrida entre
-- réplicas e o `skip locked` evita duas transações na mesma série.
-- ---------------------------------------------------------------------------
create or replace function public.generate_daily_task_occurrences(p_until date)
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  s       public.daily_task_series%rowtype;
  v_to    date;
  v_day   date;
  v_count integer := 0;
  v_rows  integer;
begin
  for s in
    select * from public.daily_task_series
     where generated_until < p_until
       and (ends_on is null or generated_until < ends_on)
     for update skip locked
  loop
    v_to := least(p_until, coalesce(s.ends_on, p_until));
    for v_day in
      select g::date from generate_series(
        greatest(s.generated_until + 1, s.starts_on), v_to, interval '1 day') g
    loop
      continue when not public.daily_task_series_matches(
        s.frequency, s.weekdays, s.month_day, v_day);

      perform 1 from public.daily_tasks
       where day = v_day and row_key = 'planejamento'
       for update;

      insert into public.daily_tasks
        (title, description, color_key, day, row_key, position, project_id,
         assignee_id, created_by, start_time, series_id, series_day)
      select s.title, s.description, s.color_key, v_day, 'planejamento',
             coalesce(max(t.position) + 1, 0), s.project_id, s.assignee_id,
             s.created_by, s.start_time, s.id, v_day
        from public.daily_tasks t
       where t.day = v_day and t.row_key = 'planejamento'
      on conflict (series_id, series_day) where series_id is not null do nothing;

      get diagnostics v_rows = row_count;
      v_count := v_count + v_rows;
    end loop;

    update public.daily_task_series set generated_until = v_to where id = s.id;
  end loop;

  return v_count;
end;
$$;
