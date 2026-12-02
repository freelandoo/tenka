-- Destinatário pessoal opcional. Null conserva o comportamento anterior:
-- avisar o responsável pelo post-it.
alter table public.daily_tasks
  add column reminder_personal_user_id uuid references public.profiles (id) on delete set null;

alter table public.daily_task_series
  add column reminder_personal_user_id uuid references public.profiles (id) on delete set null;

-- Ao gerar uma ocorrência, copiar também a escolha da pessoa para avisar.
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
         reminder_notify_assignee, reminder_groups, reminder_confirmed_groups,
         reminder_personal_user_id)
      select s.title, s.description, s.color_key, v_day, 'planejamento',
             coalesce(max(t.position) + 1, 0), s.project_id, s.assignee_id,
             s.created_by, s.start_time, s.id, v_day, s.reminder_offsets,
             s.reminder_notify_assignee, s.reminder_groups, s.reminder_confirmed_groups,
             s.reminder_personal_user_id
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
