-- Responsável principal do projeto (docs/ACOMPANHAMENTO-CLIENTES.md).
--
-- O formulário já tinha "Responsável principal", mas ele era só o primeiro da
-- lista de atribuídos (lida sem ordem) e trocar entre dois atribuídos não
-- gravava nada. Agora é um campo próprio; é quem recebe o "avisar o status do
-- projeto" do Acompanhamento.
alter table public.projects
  add column if not exists lead_user_id uuid references public.profiles (id) on delete set null;

-- Projetos atuais: o primeiro atribuído (o que o formulário já mostrava).
update public.projects p
   set lead_user_id = (select pa.user_id from public.project_assignees pa
                        where pa.project_id = p.id order by pa.assigned_at, pa.user_id limit 1)
 where p.lead_user_id is null;

-- O principal acompanha a lista de atribuídos, venha a mudança de onde vier:
--   * entrou alguém num projeto sem principal → vira o principal;
--   * saiu o principal → o próximo atribuído assume (ou fica sem).
create or replace function public.project_lead_follow_assignees() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    update public.projects set lead_user_id = new.user_id
     where id = new.project_id and lead_user_id is null;
    return new;
  end if;
  update public.projects p
     set lead_user_id = (select pa.user_id from public.project_assignees pa
                          where pa.project_id = p.id order by pa.assigned_at, pa.user_id limit 1)
   where p.id = old.project_id and p.lead_user_id = old.user_id;
  return old;
end $$;

drop trigger if exists project_assignees_lead on public.project_assignees;
create trigger project_assignees_lead
  after insert or delete on public.project_assignees
  for each row execute function public.project_lead_follow_assignees();
