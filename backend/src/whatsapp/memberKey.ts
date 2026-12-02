import { onlyDigits } from './phone';

/**
 * Chave estrita para vincular GRUPO: DDD + últimos 8 dígitos. Grupo é criado
 * por qualquer um, então os 8 dígitos sozinhos (que bastam para a conversa
 * individual) colidiriam entre DDDs. O 9º dígito fica de fora porque o
 * WhatsApp às vezes o omite no JID de números brasileiros.
 */
export function memberKey(phone: string | null | undefined): string {
  const d = onlyDigits(phone);
  if (d.length === 10 || d.length === 11) return d.slice(0, 2) + d.slice(-8);
  if (d.length >= 12 && d.startsWith('55')) return d.slice(2, 4) + d.slice(-8);
  return '';
}

export const MEMBER_KEY_SQL = (col: string) => `(select case
    when length(d) in (10, 11) then substr(d, 1, 2) || right(d, 8)
    when length(d) >= 12 and left(d, 2) = '55' then substr(d, 3, 2) || right(d, 8)
  end from (select regexp_replace(coalesce(${col}, ''), '[^0-9]', '', 'g') as d) n)`;

/**
 * Representantes que vinculam sozinhos: (client_id, member_key) de números
 * cadastrados em um cliente só. Número em dois clientes é ambíguo e fica
 * de fora — o vínculo dele é manual. Subconsulta SQL.
 */
export const REPRESENTATIVE_KEYS_SQL = `select r.client_id, r.member_key from public.client_representatives r
  where not exists (select 1 from public.client_representatives o
                     where o.member_key = r.member_key and o.client_id <> r.client_id)`;

/**
 * Chaves (DDD + 8) de quem é da Tenka: números marcados como equipe, números
 * verificados no resumo pessoal e o próprio número conectado. Subconsulta SQL.
 */
export const TEAM_KEYS_SQL = `select member_key from public.wa_team_numbers
  union select ${MEMBER_KEY_SQL('prs.phone')} from public.personal_report_settings prs
   where prs.verified_at is not null
  union select ${MEMBER_KEY_SQL('i.connected_number')} from public.wa_instances i`;
