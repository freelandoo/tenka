-- Pix parcelado no link do cliente: a equipe define o máximo de parcelas; o
-- cliente escolhe a quantidade e o dia do vencimento (5, 10, 15 ou 20). As
-- etapas escolhidas viram parcelas do projeto; cada Pix sai 7 dias antes.
alter table public.finance_client_links
  add column if not exists max_installments int not null default 6 check (max_installments between 1 and 12),
  add column if not exists installments int check (installments between 2 and 12),
  add column if not exists installment_day int check (installment_day in (5, 10, 15, 20));
