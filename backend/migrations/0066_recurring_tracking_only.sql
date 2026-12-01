-- Item recorrente "só acompanhamento": aparece todo mês como a receber, mas o
-- agendador não gera cobrança no provedor. Ativar pela lista de Mensalidades
-- usa este modo; cobrança automática continua só para quem já estava nela.
alter table public.client_services add column if not exists tracking_only boolean not null default false;
alter table public.project_subscriptions add column if not exists tracking_only boolean not null default false;

-- Serviços criados pela conciliação de Pix (ex.: domínio anual) não devem ser
-- cobrados sozinhos no ano seguinte.
update public.client_services set tracking_only = true
 where id in (select sp.client_service_id from public.external_payment_allocations a
                join public.subscription_payments sp on sp.id = a.subscription_payment_id
               where a.kind = 'created' and sp.client_service_id is not null);
