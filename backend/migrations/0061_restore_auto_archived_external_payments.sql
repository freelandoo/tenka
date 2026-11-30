-- Corrige 0059: o arquivamento automático de uma cobrança removida no Asaas
-- foi copiado para as demais cobranças da mesma assinatura, que continuam
-- ativas. Só decisões da equipe (resolved_by preenchido) se propagam; o que
-- foi arquivado sem decisão e não está removido volta para as Pendências.
update public.asaas_external_payments
   set resolution = 'pending', resolution_note = null, resolved_at = null, updated_at = now()
 where resolution = 'archived' and resolved_by is null and provider_status <> 'DELETED';
