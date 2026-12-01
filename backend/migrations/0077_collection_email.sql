-- Cobrança por e-mail semi-automática (docs/COBRANCAS-NF-EMAIL.md): a equipe
-- copia assunto e corpo, envia pelo próprio e-mail e marca "Enviei por e-mail".
-- O envio pelo WhatsApp continua sendo pelo wa.me; nada é enviado sozinho.
alter table public.collection_contacts drop constraint if exists collection_contacts_sent_via_check;
alter table public.collection_contacts add constraint collection_contacts_sent_via_check
  check (sent_via in ('manual', 'whatsapp', 'email'));
