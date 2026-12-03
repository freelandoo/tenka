-- Segunda mensagem da manhã (pedido em 02/12/2026): "Projetos e diárias",
-- separada do resumo curto. Lista os projetos em aberto com etapa e prazo e as
-- diárias de cada pessoa (atrasadas e de hoje), com nomes — o grupo é só da equipe.
-- Sai às 08:01, no mesmo grupo, fuso e dias do resumo da manhã, ligada se ele estiver.
insert into public.internal_reminders
  (name, cadence, weekdays, local_time, time_zone, section_keys, target_conversation_id, enabled, enabled_at)
select 'Projetos e diárias', 'daily', r.weekdays, '08:01', r.time_zone,
       array['projects_list', 'agenda_list'],
       r.target_conversation_id, r.enabled and r.target_conversation_id is not null,
       case when r.enabled and r.target_conversation_id is not null then now() end
  from public.internal_reminders r
 where r.cadence = 'daily' and 'agenda' = any(r.section_keys)
   and not exists (select 1 from public.internal_reminders x where 'agenda_list' = any(x.section_keys))
 order by r.created_at
 limit 1;
