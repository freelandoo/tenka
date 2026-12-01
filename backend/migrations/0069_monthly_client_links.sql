-- Link do mês: gerado sozinho 7 dias antes do vencimento para mensalidades e
-- serviços "só acompanhamento". O envio ao cliente é manual (a equipe copia e
-- manda), então o link guarda quando foi marcado como enviado.
alter table public.finance_client_links
  add column if not exists auto boolean not null default false,
  add column if not exists sent_at timestamptz;

-- Cada cobrança entra em no máximo um link automático: revogar não faz o
-- sistema gerar outro sozinho.
create table if not exists public.finance_auto_link_keys (
  item_key text primary key,
  link_id uuid not null references public.finance_client_links(id) on delete cascade,
  created_at timestamptz not null default now()
);
