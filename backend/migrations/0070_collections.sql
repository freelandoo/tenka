-- Cobranças (Atendimento → Cobranças): o envio ao cliente é manual. Cada
-- "Marcar enviado" guarda a etapa da régua (7 dias antes, véspera, dia,
-- 1 dia de atraso, 7+ dias) para a linha só voltar na etapa seguinte.
create table if not exists public.collection_contacts (
  client_id  uuid not null references public.clients (id) on delete cascade,
  due_date   date not null,
  stage      text not null,
  sent_by    uuid,
  sent_at    timestamptz not null default now(),
  primary key (client_id, due_date, stage)
);

-- Avisos do Asaas ao cliente: só o recibo fica ligado. Cada cliente do Asaas
-- é configurado uma vez (novos e os que já existiam).
create table if not exists public.asaas_customer_notifications (
  customer_id   text primary key,
  configured_at timestamptz not null default now()
);
