-- Representantes do cliente (docs/ACOMPANHAMENTO-CLIENTES.md).
--
-- Números que falam pelo cliente além do telefone do cadastro (ex.: a dona da
-- empresa num grupo). Valem como "cliente" no atendimento e no
-- acompanhamento: vinculam conversa e grupo e geram "cliente aguardando".
-- Cobrança continua indo só para o telefone do cadastro.
--
-- `member_key` = DDD + últimos 8 dígitos (mesma chave de wa_team_numbers).
-- O mesmo número pode representar mais de um cliente; nesse caso ele não
-- vincula nada sozinho (ambíguo) e o vínculo fica manual.
create table if not exists public.client_representatives (
  id         uuid primary key default gen_random_uuid(),
  client_id  uuid not null references public.clients (id) on delete cascade,
  name       text not null default '',
  role       text not null default '',
  phone      text not null,
  member_key text not null check (member_key ~ '^[0-9]{10}$'),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (client_id, member_key)
);

create index if not exists client_representatives_member_key_idx
  on public.client_representatives (member_key);
