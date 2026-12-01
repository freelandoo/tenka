-- Relatórios internos: seções novas (projetos, leads, recorrência) e semanal
-- com várias seções.
--
-- 1) O resumo da manhã (diário com agenda ou a receber) ganha as seções que
--    faltam: cobranças, projetos, diárias, acompanhamento, recorrência e leads.
--    O resumo só de vendas (17h) fica como está.
update public.internal_reminders r
   set section_keys = r.section_keys || array(
         select k from unnest(array['billing_links','projects','agenda','followup','recurring','leads']) k
          where not k = any(r.section_keys)),
       updated_at = now()
 where r.cadence = 'daily'
   and ('agenda' = any(r.section_keys) or 'receivables' = any(r.section_keys));

-- 2) Semanais que já existirem ganham as seções da semana.
update public.internal_reminders r
   set section_keys = r.section_keys || array(
         select k from unnest(array['billing_links','projects','agenda','sales','leads','recurring']) k
          where not k = any(r.section_keys)),
       updated_at = now()
 where r.cadence = 'weekly';

-- 3) Sem semanal nenhum: cria "Resumo semanal" (segunda, 08:00) no mesmo grupo
--    e fuso do resumo da manhã, ligado se ele estiver ligado.
insert into public.internal_reminders
  (name, cadence, weekdays, local_time, time_zone, section_keys, target_conversation_id, enabled, enabled_at)
select 'Resumo semanal', 'weekly', array[1]::smallint[], '08:00', r.time_zone,
       array['weekly_growth','billing_links','projects','agenda','sales','leads','recurring'],
       r.target_conversation_id, r.enabled and r.target_conversation_id is not null,
       case when r.enabled and r.target_conversation_id is not null then now() end
  from public.internal_reminders r
 where r.cadence = 'daily' and 'agenda' = any(r.section_keys)
   and not exists (select 1 from public.internal_reminders w where w.cadence = 'weekly')
 order by r.created_at
 limit 1;
