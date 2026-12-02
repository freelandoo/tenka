-- Pix parcelado escolhido pelo cliente no link de cobrança: cada parcela guarda
-- o link onde a escolha foi feita. Parcela assim nunca é parcelada de novo e
-- entra no link do mês junto com a mensalidade.
alter table public.project_payments
  add column if not exists installment_link_id uuid references public.finance_client_links (id) on delete set null;
create index if not exists project_payments_installment_link_idx
  on public.project_payments (installment_link_id) where installment_link_id is not null;
