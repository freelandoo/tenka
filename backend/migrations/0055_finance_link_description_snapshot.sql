-- O texto apresentado ao cliente fica fixo após ele escolher o método.
-- Links antigos continuam legíveis pela descrição derivada dos dados atuais.
alter table public.finance_project_payment_links
  add column if not exists billing_description text;
