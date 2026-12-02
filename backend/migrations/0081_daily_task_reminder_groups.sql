-- ============================================================================
-- TENKA Backend — 0081: avisos dos post-its também em grupos do WhatsApp
--
-- Qualquer grupo da instância pode receber aviso. Grupo vinculado a cliente
-- (wa_conversations.project_id) exige confirmação explícita ao salvar; os
-- confirmados ficam em `reminder_confirmed_groups`. Um grupo que passe a ser
-- de cliente depois não recebe nada até alguém salvar e confirmar de novo.
--
-- O destino entra na chave da entrega: 'pessoal' ou o JID do grupo.
-- ============================================================================

alter table public.daily_tasks
  add column reminder_notify_assignee boolean not null default true,
  add column reminder_groups text[] not null default '{}',
  add column reminder_confirmed_groups text[] not null default '{}',
  add constraint daily_tasks_reminder_groups check (cardinality(reminder_groups) <= 100);

alter table public.daily_task_series
  add column reminder_notify_assignee boolean not null default true,
  add column reminder_groups text[] not null default '{}',
  add column reminder_confirmed_groups text[] not null default '{}',
  add constraint daily_task_series_reminder_groups check (cardinality(reminder_groups) <= 100);

alter table public.daily_task_reminders
  add column target text not null default 'pessoal',
  add column group_name text,
  drop constraint daily_task_reminders_task_id_offset_minutes_due_at_key,
  add constraint daily_task_reminders_target_key unique (task_id, offset_minutes, due_at, target);

-- Mesma função da 0079, agora copiando também os destinos.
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
         assignee_id, created_by, start_time, series_id, series_day, reminder_offsets,
         reminder_notify_assignee, reminder_groups, reminder_confirmed_groups)
      select s.title, s.description, s.color_key, v_day, 'planejamento',
             coalesce(max(t.position) + 1, 0), s.project_id, s.assignee_id,
             s.created_by, s.start_time, s.id, v_day, s.reminder_offsets,
             s.reminder_notify_assignee, s.reminder_groups, s.reminder_confirmed_groups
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
