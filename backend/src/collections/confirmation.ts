import type { Db } from '../finance/clientLinks/model';
import { syncGroupLinks } from '../whatsapp/groupLinks';

/**
 * Confirmação do envio de uma cobrança: depois do clique em "Abrir no
 * WhatsApp", vale a primeira mensagem nossa que chega ao Evolution em uma das
 * conversas do cliente:
 *   - a conversa individual com o telefone dele (últimos 8 dígitos);
 *   - um grupo vinculado a projeto dele (ex.: "Enzo x Tenka Tech").
 * Sem confirmação, a equipe responde Enviei / Não enviei.
 */
const CONFIRM_SQL = `update public.collection_contacts cc set sent_at = m.sent_at, sent_via = 'whatsapp'
   from (select cc2.client_id, cc2.due_date, cc2.stage, min(wm.sent_at) as sent_at
           from public.collection_contacts cc2
           join public.clients c on c.id = cc2.client_id
           join public.wa_conversations w on not w.is_internal and (
                  (not w.is_group and length(right(w.phone, 8)) = 8
                    and right(w.phone, 8) = right(regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g'), 8))
               or (w.is_group and w.project_id in (select p.id from public.projects p where p.client_id = c.id)))
           join public.wa_messages wm on wm.conversation_id = w.id and wm.direction = 'out'
            and wm.error is null and wm.sent_at >= cc2.opened_at
          where cc2.client_id = any($1::uuid[]) and cc2.sent_at is null and cc2.opened_at is not null
          group by 1, 2, 3) m
  where cc.client_id = m.client_id and cc.due_date = m.due_date and cc.stage = m.stage`;

const pendingCount = async (db: Db, clientIds: string[]) => (await db.query<{ total: number }>(
  `select count(*)::int as total from public.collection_contacts
    where client_id = any($1::uuid[]) and sent_at is null and opened_at is not null`, [clientIds])).rows[0]!.total;

let lastGroupSync = 0;

export async function confirmCollectionsSent(db: Db, clientIds: string[]): Promise<void> {
  if (!clientIds.length || !(await pendingCount(db, clientIds))) return;
  await db.query(CONFIRM_SQL, [clientIds]);
  // Ainda pendente: talvez a mensagem tenha ido num grupo que o vínculo
  // automático (a cada 3 h) ainda não ligou ao cliente. Revê os grupos agora,
  // no máximo a cada 5 minutos, e tenta de novo.
  if (!(await pendingCount(db, clientIds)) || Date.now() - lastGroupSync < 5 * 60_000) return;
  lastGroupSync = Date.now();
  if (await syncGroupLinks().catch(() => 0)) await db.query(CONFIRM_SQL, [clientIds]);
}
