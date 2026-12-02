-- ============================================================================
-- TENKA Backend — 0079: avisos dos post-its no WhatsApp pessoal do responsável
--
-- `reminder_offsets` = minutos antes do horário (ex.: {60,10}). A série guarda
-- os seus e cada ocorrência gerada herda uma cópia, que pode ser mudada só
-- naquele dia.
--
-- Cada envio é reservado em daily_task_reminders antes de falar com a
-- Evolution (mesmo padrão de personal_report_deliveries). `due_at` entra na
-- chave: mover o post-it de dia ou de horário gera um aviso novo, e o antigo
-- não sai mais porque o horário dele deixou de existir.
-- ============================================================================

alter table public.daily_tasks
  add column reminder_offsets smallint[] not null default '{}',
  add constraint daily_tasks_reminder_offsets check (
    cardinality(reminder_offsets) <= 4
    and 1 <= all(reminder_offsets) and 1440 >= all(reminder_offsets));

alter table public.daily_task_series
  add column reminder_offsets smallint[] not null default '{}',
  add constraint daily_task_series_reminder_offsets check (
    cardinality(reminder_offsets) <= 4
    and 1 <= all(reminder_offsets) and 1440 >= all(reminder_offsets));

create table public.daily_task_reminders (
  id             uuid primary key default gen_random_uuid(),
  task_id        uuid not null references public.daily_tasks (id) on delete cascade,
  offset_minutes smallint not null,
  due_at         timestamptz not null,
  user_id        uuid references public.profiles (id) on delete set null,
  -- null quando o responsável não tem número verificado (registrado como falha).
  phone          text,
  status         text not null default 'preparing'
                 check (status in ('preparing', 'sent', 'failed', 'uncertain')),
  error_code     text,
  claimed_at     timestamptz not null default now(),
  finished_at    timestamptz,
  unique (task_id, offset_minutes, due_at)
);

create index daily_task_reminders_preparing_idx
  on public.daily_task_reminders (claimed_at) where status = 'preparing';

-- Mesma função da 0078, agora copiando os avisos da série para a ocorrência.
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
         assignee_id, created_by, start_time, series_id, series_day, reminder_offsets)
      select s.title, s.description, s.color_key, v_day, 'planejamento',
             coalesce(max(t.position) + 1, 0), s.project_id, s.assignee_id,
             s.created_by, s.start_time, s.id, v_day, s.reminder_offsets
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
