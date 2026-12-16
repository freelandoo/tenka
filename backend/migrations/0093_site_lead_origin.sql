-- ============================================================================
-- TENKA Backend — 0093: origem e etapas dos contatos que chegam pelo WhatsApp
--
-- O botão de WhatsApp do site põe um código curto no fim da mensagem
-- ("[N01-B]"): página e canal. A ingestão lê o código na mensagem RECEBIDA e
-- cria o lead aqui — clique sem mensagem não é contato.
-- ============================================================================

alter table public.site_leads
  add column if not exists conversation_id uuid references public.wa_conversations (id) on delete set null,
  -- Página que originou (mapa em frontend/src/config/waOrigin.ts).
  add column if not exists origin_code text not null default '',
  -- B busca | A anúncio | S social | I assistente de IA | R outro site | D direto | '' desconhecido
  add column if not exists channel text not null default '',
  add column if not exists value_cents bigint check (value_cents >= 0),
  add column if not exists loss_reason text not null default '';

-- Uma conversa é um contato: o primeiro código vale.
create unique index if not exists site_leads_conversation_uniq
  on public.site_leads (conversation_id) where conversation_id is not null;

alter table public.site_leads drop constraint if exists site_leads_status_check;
alter table public.site_leads add constraint site_leads_status_check
  check (status in ('novo', 'contatado', 'qualificado', 'proposta', 'venda', 'perdido', 'descartado'));
