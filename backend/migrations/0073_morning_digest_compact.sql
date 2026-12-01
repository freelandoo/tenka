-- Resumo da manhã curto (pedido em 01/12/2026: "umas 6 linhas no máximo"):
-- só o que pede ação hoje — cobranças, tarefas por pessoa e o vencido.
-- Projetos, leads, recorrência e o resto ficam no resumo semanal.
update public.internal_reminders
   set section_keys = array['billing_links', 'agenda', 'receivables'], updated_at = now()
 where cadence = 'daily' and 'agenda' = any(section_keys);
