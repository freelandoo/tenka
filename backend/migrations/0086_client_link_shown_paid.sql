-- Link do cliente: pagamentos já feitos (ex.: sinal de entrada) que a equipe
-- escolheu mostrar na página e na mensagem. Só exibição: não entram no total,
-- na baixa nem no checkout.
alter table public.finance_client_links
  add column if not exists shown_paid_ids uuid[] not null default '{}';
