-- Dados observados no pagamento, sem inferir o meio de pagamentos antigos.
alter table public.store_charge_payments
  add column if not exists approved_at timestamptz,
  add column if not exists payment_type_id text;

-- Associação operacional explícita: a venda continua sendo cobrada apenas na Loja.
alter table public.store_charges
  add column if not exists product_slug text,
  add column if not exists project_id uuid references public.projects(id) on delete set null;

create index if not exists store_charge_payments_approved_idx
  on public.store_charge_payments (approved_at desc, id)
  where status = 'approved';
create index if not exists store_charges_project_idx
  on public.store_charges (project_id) where project_id is not null;
create unique index if not exists store_charges_project_product_live_uniq
  on public.store_charges (project_id, coalesce(product_slug, 'legacy:' || lower(description)))
  where project_id is not null
    and status = 'paid' and coalesce(subscription_status, '') <> 'cancelled';
create index if not exists store_orders_client_idx
  on public.store_orders (client_id) where client_id is not null;

drop trigger if exists store_charge_payments_notify on public.store_charge_payments;
create trigger store_charge_payments_notify
  after insert or update or delete on public.store_charge_payments
  for each statement execute function public.notify_change('store_charge_payments');
