-- ============================================================================
-- TENKA Backend — 0094: rastro das diárias que foram levadas adiante
--
-- Mover um post-it atrasado troca `day`, e a semana de origem perdia qualquer
-- sinal de que aquilo tinha sido planejado ali. Cada linha aqui diz "estava
-- planejado em from_day, não foi concluído e seguiu para to_day".
--
-- Só conta quando o dia já tinha passado (fuso de SP): replanejar antes da
-- data é planejamento normal, não adiamento. Fica num gatilho para valer em
-- qualquer caminho que mude o dia (arrastar, formulário, ação em lote).
-- Voltar o post-it para trás desfaz o rastro dali em diante.
-- ============================================================================

create table public.daily_task_carries (
  task_id    uuid not null references public.daily_tasks (id) on delete cascade,
  from_day   date not null,
  to_day     date not null,
  created_at timestamptz not null default now(),
  primary key (task_id, from_day),
  constraint daily_task_carries_forward check (to_day > from_day)
);

create index daily_task_carries_from_idx on public.daily_task_carries (from_day);

create or replace function public.track_daily_task_carry()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  delete from public.daily_task_carries where task_id = new.id and from_day >= new.day;
  if old.row_key = 'planejamento' and new.day > old.day
     and old.day < timezone('America/Sao_Paulo', now())::date then
    insert into public.daily_task_carries (task_id, from_day, to_day)
    values (new.id, old.day, new.day)
    on conflict (task_id, from_day) do update set to_day = excluded.to_day, created_at = now();
  end if;
  return null;
end;
$$;

create trigger daily_tasks_carry
  after update of day on public.daily_tasks
  for each row when (old.day is distinct from new.day)
  execute function public.track_daily_task_carry();
