-- Cobranças: "Abrir no WhatsApp" registra o clique (opened_at). O envio é
-- confirmado sozinho quando o Evolution recebe a mensagem que saiu para o
-- telefone do cliente depois do clique (sent_via = 'whatsapp'); sem essa
-- confirmação, a equipe confirma na mão (sent_via = 'manual').
alter table public.collection_contacts
  alter column sent_at drop not null,
  alter column sent_at drop default,
  add column if not exists opened_at timestamptz,
  add column if not exists sent_via text not null default 'manual' check (sent_via in ('manual', 'whatsapp'));
