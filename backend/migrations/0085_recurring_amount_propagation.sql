-- Valor da mensalidade ou do serviço recorrente: um lugar só.
-- A configuração (project_subscriptions / client_services) é a fonte. Quando o
-- valor muda, por qualquer tela ou rotina, o que ainda está em aberto e ninguém
-- está cobrando passa a ter o valor novo:
--   * meses lançados e não emitidos (sem Asaas, sem Mercado Pago, fora de
--     cobrança consolidada e de link em que o cliente já escolheu a forma);
--   * esses meses dentro de links do cliente ainda sem escolha (e o total do link);
--   * o link da mensalidade ainda sem escolha.
-- O que já foi emitido ou escolhido fica como está: mudar só aqui criaria
-- divergência com o provedor.

create or replace function public.propagate_recurring_amount(p_subscription uuid, p_service uuid, p_amount bigint)
returns void language plpgsql as $$
declare
  v_months uuid[];
begin
  select coalesce(array_agg(sp.id), '{}') into v_months
    from public.subscription_payments sp
   where ((p_subscription is not null and sp.subscription_id = p_subscription and sp.client_service_id is null)
       or (p_service is not null and sp.client_service_id = p_service))
     and sp.status in ('pending', 'overdue')
     and sp.amount_cents <> p_amount
     and sp.asaas_payment_id is null and sp.mp_payment_id is null
     and not exists (select 1 from public.client_billing_batch_items bi
                      where bi.subscription_payment_id = sp.id and bi.status = 'active')
     and not exists (select 1 from public.finance_client_link_items i
                       join public.finance_client_links l on l.id = i.link_id
                      where i.subscription_payment_id = sp.id and l.status = 'open' and l.method is not null);

  if cardinality(v_months) > 0 then
    update public.subscription_payments set amount_cents = p_amount where id = any(v_months);
    update public.finance_client_link_items i set amount_cents = p_amount
      from public.finance_client_links l
     where l.id = i.link_id and l.status = 'open' and l.method is null and i.subscription_payment_id = any(v_months);
    update public.finance_client_links l
       set total_cents = (select sum(i.amount_cents) from public.finance_client_link_items i where i.link_id = l.id)
     where l.status = 'open' and l.method is null
       and exists (select 1 from public.finance_client_link_items i
                    where i.link_id = l.id and i.subscription_payment_id = any(v_months));
  end if;

  if p_subscription is not null then
    update public.finance_subscription_links set amount_cents = p_amount
     where subscription_id = p_subscription and revoked_at is null and method is null and amount_cents <> p_amount;
  end if;
end $$;

create or replace function public.project_subscriptions_propagate_amount() returns trigger language plpgsql as $$
begin
  perform public.propagate_recurring_amount(new.id, null, new.amount_cents);
  return new;
end $$;

create or replace function public.client_services_propagate_amount() returns trigger language plpgsql as $$
begin
  perform public.propagate_recurring_amount(null, new.id, new.amount_cents);
  return new;
end $$;

create trigger project_subscriptions_propagate_amount
  after update of amount_cents on public.project_subscriptions
  for each row when (new.amount_cents is distinct from old.amount_cents)
  execute function public.project_subscriptions_propagate_amount();

create trigger client_services_propagate_amount
  after update of amount_cents on public.client_services
  for each row when (new.amount_cents is distinct from old.amount_cents)
  execute function public.client_services_propagate_amount();
