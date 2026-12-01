-- O que cada linha da conciliação mudou (status anterior, saldo criado,
-- serviço criado, mensalidade reajustada), para desfazer a conciliação.
alter table public.external_payment_allocations add column if not exists undo jsonb;
