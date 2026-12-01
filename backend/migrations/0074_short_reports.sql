-- Relatórios curtos (01/12/2026): sem leads/formulários/clientes ativos.
-- Diário: cobrança urgente, tarefas por pessoa, projetos, a receber e recorrência.
-- Semanal: recebido, cobrança, projetos, diárias por pessoa, recorrência e vendas.
update public.internal_reminders
   set section_keys = array['billing_links', 'agenda', 'projects', 'receivables', 'recurring'], updated_at = now()
 where cadence = 'daily' and 'agenda' = any(section_keys);

update public.internal_reminders
   set section_keys = array['weekly_growth', 'billing_links', 'projects', 'agenda', 'recurring', 'sales'], updated_at = now()
 where cadence = 'weekly';
