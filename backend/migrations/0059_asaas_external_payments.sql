-- Cobranças do Asaas que não nasceram na Tenka: Pix recebido direto na chave,
-- cobrança criada à mão no painel do Asaas e assinatura criada fora da Tenka.
-- Antes, cada aviso dessas cobranças parava a fila como "sem alvo
-- reconhecido". Agora vira um registro com o estado atual do Asaas e uma
-- pendência para o operador decidir (vincular, criar cliente, cancelar ou
-- arquivar).
create table if not exists public.asaas_external_payments (
  asaas_payment_id text primary key,
  kind text not null check (kind in ('pix_direct','manual_charge','external_subscription')),
  asaas_subscription_id text,
  asaas_customer_id text,
  payer_name text not null default '',
  payer_document text not null default '',
  payer_email text not null default '',
  client_id uuid references public.clients(id) on delete set null,
  client_match text check (client_match in ('asaas_customer','document')),
  project_id uuid references public.projects(id) on delete set null,
  description text not null default '',
  value_cents bigint not null default 0 check (value_cents >= 0),
  billing_type text,
  provider_status text not null,
  due_date date,
  payment_date date,
  invoice_url text,
  last_event_at timestamptz not null,
  resolution text not null default 'pending'
    check (resolution in ('pending','linked','archived','cancelled')),
  resolution_note text,
  resolved_by uuid references public.profiles(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists asaas_external_payments_resolution_idx
  on public.asaas_external_payments (resolution);
create index if not exists asaas_external_payments_subscription_idx
  on public.asaas_external_payments (asaas_subscription_id);

-- Os avisos que ficaram parados por falta de alvo voltam para a fila uma vez;
-- o worker agora os registra como cobranças fora da Tenka.
update public.asaas_webhook_events
   set status = 'failed', attempts = 0, run_after = now(), last_error = null
 where status = 'needs_review'
   and (last_error like 'Cobrança sem referência reconhecida%'
     or last_error like 'Assinatura do webhook ainda não vinculada%');
