import type { PoolClient } from 'pg';

/**
 * Código de origem que o site põe no fim da mensagem do WhatsApp: "[N01-B]".
 * N01 = página (mapa em frontend/src/config/waOrigin.ts); B = canal, opcional.
 */
const ORIGIN = /\[([A-Z]\d{2})(?:-([BASIRD]))?\]/;

export function parseSiteOrigin(body: string): { code: string; channel: string } | null {
  const match = ORIGIN.exec(body);
  return match ? { code: match[1]!, channel: match[2] ?? '' } : null;
}

/** Só leitura da mensagem recebida: cria o lead, nunca responde. O primeiro código da conversa vale. */
export async function recordSiteLead(
  db: Pick<PoolClient, 'query'>,
  input: { conversationId: string; name: string; body: string; sentAt: Date },
): Promise<void> {
  const origin = parseSiteOrigin(input.body);
  if (!origin) return;
  await db.query(
    `insert into public.site_leads
       (source, name, message, conversation_id, origin_code, channel, created_at)
     values ('whatsapp', $1, $2, $3, $4, $5, $6)
     on conflict (conversation_id) where conversation_id is not null do nothing`,
    [input.name.slice(0, 120) || 'Contato do WhatsApp', input.body.slice(0, 5_000),
      input.conversationId, origin.code, origin.channel, input.sentAt],
  );
}
