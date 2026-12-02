import type { Pool } from 'pg';
import { memberKey } from './memberKey';
import { formatPhone } from './phone';

/**
 * Quem está numa conversa e de que lado: Tenka (número conectado), equipe
 * (marcado à mão ou com telefone verificado no resumo pessoal) ou cliente
 * (telefone do projeto/cadastro vinculado). É o que o drawer da conversa
 * mostra e onde a equipe é marcada.
 */
export interface Participant {
  phone: string;
  label: string;
  memberKey: string;
  role: 'tenka' | 'equipe' | 'cliente' | 'desconhecido';
  /** Equipe: nome do usuário, se houver, e se foi marcado à mão. */
  teamName: string | null;
  teamSource: 'manual' | 'automatico' | null;
  /** Cliente: representante cadastrado (id para remover), se for. */
  representative: { id: string; role: string } | null;
}

export interface ConversationDetails {
  project: { id: string; name: string; status: string; clientId: string | null; clientName: string } | null;
  participants: Participant[];
  /** 'whatsapp' = lista completa da Evolution; 'mensagens' = só quem já escreveu. */
  source: 'whatsapp' | 'mensagens' | 'conversa';
}

interface Conv { id: string; is_group: boolean; phone: string; push_name: string; project_id: string | null }

export async function conversationDetails(
  db: Pick<Pool, 'query'>, conv: Conv, groupPhones: string[] | null,
): Promise<ConversationDetails> {
  const [names, team, tenka, project] = await Promise.all([
    db.query<{ sender_phone: string; sender_name: string }>(
      `select distinct on (sender_phone) sender_phone, sender_name from public.wa_messages
        where conversation_id = $1 and sender_phone <> ''
        order by sender_phone, sent_at desc`, [conv.id]),
    db.query<{ member_key: string; name: string | null; source: 'manual' | 'automatico' }>(
      `select t.member_key, p.name, 'manual' as source from public.wa_team_numbers t
         left join public.profiles p on p.id = t.profile_id
       union all
       select s.phone, p.name, 'automatico' from public.personal_report_settings s
         join public.profiles p on p.id = s.user_id where s.verified_at is not null`),
    db.query<{ connected_number: string }>('select connected_number from public.wa_instances'),
    conv.project_id
      ? db.query<{ id: string; name: string; status: string; client_id: string | null; client_name: string;
          phones: string[]; reps: { id: string; name: string; role: string; member_key: string }[] }>(
        `select p.id, p.name, p.status, p.client_id, coalesce(c.name, nullif(p.client_name, ''), p.name) as client_name,
                coalesce((select json_agg(json_build_object('id', r.id, 'name', r.name, 'role', r.role,
                                 'member_key', r.member_key))
                            from public.client_representatives r where r.client_id = c.id), '[]') as reps,
                array_remove(array[p.client_phone, c.phone] || array(
                  select s.client_phone from public.projects s
                   where c.id is not null and s.client_id = c.id), null) as phones
           from public.projects p left join public.clients c on c.id = p.client_id
          where p.id = $1`, [conv.project_id])
      : Promise.resolve({ rows: [] }),
  ]);

  // Manual ganha de automático quando o mesmo número aparece nos dois.
  const teamByKey = new Map<string, { name: string | null; source: 'manual' | 'automatico' }>();
  for (const row of team.rows) {
    const key = row.source === 'manual' ? row.member_key : memberKey(row.member_key);
    if (key && !(teamByKey.get(key)?.source === 'manual')) teamByKey.set(key, { name: row.name, source: row.source });
  }
  const tenkaKeys = new Set(tenka.rows.map((r) => memberKey(r.connected_number)).filter(Boolean));
  const linked = project.rows[0];
  const clientKeys = new Set((linked?.phones ?? []).map(memberKey).filter(Boolean));
  const repByKey = new Map((linked?.reps ?? []).map((r) => [r.member_key, r]));
  const nameByKey = new Map(names.rows.map((r) => [memberKey(r.sender_phone), r.sender_name]));

  const phones = conv.is_group ? (groupPhones ?? names.rows.map((r) => r.sender_phone)) : [conv.phone];
  const seen = new Set<string>();
  const participants: Participant[] = [];
  for (const phone of phones) {
    const key = memberKey(phone);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const teamEntry = teamByKey.get(key);
    const role: Participant['role'] = tenkaKeys.has(key) ? 'tenka'
      : teamEntry ? 'equipe' : clientKeys.has(key) || repByKey.has(key) ? 'cliente' : 'desconhecido';
    const rep = role === 'cliente' ? repByKey.get(key) : undefined;
    const name = conv.is_group ? nameByKey.get(key) : conv.push_name;
    participants.push({
      phone, memberKey: key, role,
      label: role === 'tenka' ? 'Número da Tenka' : teamEntry?.name || rep?.name || name || formatPhone(phone),
      teamName: teamEntry?.name ?? null,
      teamSource: teamEntry?.source ?? null,
      representative: rep ? { id: rep.id, role: rep.role } : null,
    });
  }
  const order = { tenka: 0, equipe: 1, cliente: 2, desconhecido: 3 };
  participants.sort((a, b) => order[a.role] - order[b.role] || a.label.localeCompare(b.label));

  return {
    project: linked ? {
      id: linked.id, name: linked.name, status: linked.status, clientId: linked.client_id, clientName: linked.client_name,
    } : null,
    participants,
    source: !conv.is_group ? 'conversa' : groupPhones ? 'whatsapp' : 'mensagens',
  };
}
