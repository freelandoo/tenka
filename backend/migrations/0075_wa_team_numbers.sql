-- Números da equipe dentro dos grupos de clientes (docs/ACOMPANHAMENTO-CLIENTES.md).
--
-- Em grupo, quem responde o cliente muitas vezes é alguém da equipe pelo
-- próprio celular, não o número da Tenka. Sem saber quem é equipe, essa
-- resposta contava como mensagem do cliente ("cliente aguardando").
--
-- `member_key` = DDD + últimos 8 dígitos (mesma chave estrita do vínculo de
-- grupo; o 9º dígito fica de fora porque o WhatsApp às vezes o omite).
-- Números verificados no resumo pessoal já contam como equipe sem linha aqui.
create table if not exists public.wa_team_numbers (
  member_key text primary key check (member_key ~ '^[0-9]{10}$'),
  phone      text not null,
  profile_id uuid references public.profiles (id) on delete set null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

-- Telefone de quem escreveu no grupo (vazio em 1:1 e em @lid sem número).
-- Mensagens antigas ficam vazias: não há como recuperar o autor.
alter table public.wa_messages
  add column if not exists sender_phone text not null default '';
