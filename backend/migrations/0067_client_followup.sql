-- Acompanhamento de clientes (docs/ACOMPANHAMENTO-CLIENTES.md).
-- O relógio vem de wa_messages e project_activity; só a pausa precisa de coluna.
-- Contato manual e pausa/retomada ficam registrados em project_activity
-- (`contato_registrado`, `acompanhamento_pausado`, `acompanhamento_retomado`).
alter table public.projects
  add column if not exists followup_paused boolean not null default false;

create index if not exists project_activity_followup_idx
  on public.project_activity (project_id, action, created_at desc)
  where action in ('projeto_finalizado', 'contato_registrado');
