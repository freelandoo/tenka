import type { Pool } from 'pg';
import { localDate } from '../reminders/preview';
import { MEMBER_KEY_SQL, REPRESENTATIVE_KEYS_SQL, TEAM_KEYS_SQL } from '../whatsapp/memberKey';

/** Regras em docs/ACOMPANHAMENTO-CLIENTES.md. */
export type Phase = 'producao' | 'entregue';
export type Band = 'sem_conversa' | 'em_dia' | 'chegando' | 'contatar' | 'urgente' | 'agora' | 'critico';

const TZ = 'America/Sao_Paulo';
const PRODUCAO: Band[] = ['em_dia', 'contatar', 'urgente', 'critico'];
const ENTREGUE: Band[] = ['em_dia', 'chegando', 'contatar', 'urgente', 'agora', 'critico'];
const RANK: Record<Band, number> = {
  em_dia: 0, chegando: 1, sem_conversa: 2, contatar: 3, urgente: 4, agora: 5, critico: 6,
};

function dayNumber(date: string): number {
  return Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) / 86_400_000;
}

/** Dias úteis (seg–sex) depois de `from` até `to`, inclusive. Feriados não contam na v1. */
export function businessDaysBetween(from: string, to: string): number {
  let count = 0;
  for (let d = dayNumber(from) + 1; d <= dayNumber(to); d += 1) {
    const weekday = new Date(d * 86_400_000).getUTCDay();
    if (weekday !== 0 && weekday !== 6) count += 1;
  }
  return count;
}

export function bandFor(phase: Phase, elapsed: number, clientWaiting: boolean): Band {
  const scale = phase === 'producao' ? PRODUCAO : ENTREGUE;
  let index = phase === 'producao'
    ? Math.min(elapsed, 3)
    // Entregue: a cada 2 semanas (13 = amanhã; 14–20 contatar; 21–27 urgente; 28–34 agora; 35+ crítico).
    : elapsed >= 35 ? 5 : elapsed >= 28 ? 4 : elapsed >= 21 ? 3 : elapsed >= 14 ? 2 : elapsed >= 13 ? 1 : 0;
  // Cliente esperando resposta: no mínimo "contatar", e sobe uma faixa se já estava nela.
  if (clientWaiting) index = Math.max(index + 1, scale.indexOf('contatar'));
  return scale[Math.min(index, scale.length - 1)]!;
}

export interface FollowupRow {
  project_id: string;
  project_name: string;
  client_id: string | null;
  client_key: string;
  client_name: string;
  status: string;
  paused: boolean;
  // pg devolve timestamptz como Date.
  created_at: Date | string;
  finished_at: Date | string | null;
  manual_at: Date | string | null;
  last_out_at: Date | string | null;
  last_direction: 'in' | 'out' | null;
  conversation_id: string | null;
  conversation_count: number;
  /** Responsável principal do projeto (recebe o "avisar o status"). */
  lead_id: string | null;
  lead_name: string | null;
}

export interface FollowupItem {
  projectId: string;
  projectName: string;
  /** Cliente cadastrado: é a quem se adicionam representantes. */
  clientId: string | null;
  clientName: string;
  phase: Phase;
  band: Band;
  /** Dias corridos (entregue) ou úteis (produção) desde o último contato nosso. */
  elapsed: number;
  lastContactAt: string | null;
  clientWaiting: boolean;
  conversationId: string | null;
  paused: boolean;
  leadId: string | null;
  leadName: string | null;
}

function latest(...values: (Date | string | null)[]): string | null {
  const times = values.filter((v) => v !== null).map((v) => new Date(v!).getTime());
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}

export function classify(row: FollowupRow, now: Date): FollowupItem {
  const phase: Phase = row.status === 'finalizado' ? 'entregue' : 'producao';
  const lastContactAt = latest(row.last_out_at, row.manual_at);
  // O relógio nunca começa antes da entrega (entregue) ou da criação (produção).
  // Projeto antigo pode não ter o registro de finalização: cai para a criação.
  const anchor = latest(lastContactAt, phase === 'entregue' ? row.finished_at ?? row.created_at : row.created_at)!;
  const today = localDate(now, TZ);
  const anchorDay = localDate(new Date(anchor), TZ);
  const elapsed = phase === 'entregue'
    ? Math.max(0, dayNumber(today) - dayNumber(anchorDay))
    : businessDaysBetween(anchorDay, today);
  const clientWaiting = row.last_direction === 'in';
  const band = row.conversation_count === 0 && !row.manual_at
    ? 'sem_conversa'
    : bandFor(phase, elapsed, clientWaiting);
  return {
    projectId: row.project_id, projectName: row.project_name, clientId: row.client_id, clientName: row.client_name,
    phase, band, elapsed, lastContactAt, clientWaiting,
    conversationId: row.conversation_id, paused: row.paused,
    leadId: row.lead_id, leadName: row.lead_name,
  };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function statusTask(item: FollowupItem): string {
  if (item.band === 'sem_conversa') return 'Contatar e vincular a conversa\nSem conversa vinculada';
  const delivered = item.phase === 'entregue';
  const action = delivered || item.clientWaiting ? 'Contatar' : 'Enviar atualização do projeto';
  const phase = delivered ? 'Projeto entregue' : 'Projeto em andamento';
  const elapsed = delivered ? plural(item.elapsed, 'dia', 'dias') : plural(item.elapsed, 'dia útil', 'dias úteis');
  const reason = item.elapsed
    ? ` · ${elapsed} sem ${delivered ? 'contato' : 'atualização'}`
    : item.clientWaiting ? ' · responder hoje' : ' · atualizar hoje';
  return `${action}\n${phase}${reason}`;
}

/** Um item por cliente (o mais urgente), mais urgente primeiro, produção antes de entregue. */
export function buildList(rows: FollowupRow[], now: Date): FollowupItem[] {
  const byClient = new Map<string, FollowupItem>();
  for (const row of rows) {
    const item = classify(row, now);
    const current = byClient.get(row.client_key);
    if (!current || (current.paused && !item.paused) || (current.paused === item.paused && compare(item, current) < 0)) {
      byClient.set(row.client_key, item);
    }
  }
  return [...byClient.values()].sort(compare);
}

function compare(a: FollowupItem, b: FollowupItem): number {
  return Number(a.paused) - Number(b.paused)
    || RANK[b.band] - RANK[a.band]
    || (a.phase === b.phase ? 0 : a.phase === 'producao' ? -1 : 1)
    || b.elapsed - a.elapsed;
}

/** Itens que pedem ação hoje (relatórios contam só estes). */
export function needsAction(item: FollowupItem): boolean {
  return !item.paused && RANK[item.band] >= RANK.sem_conversa;
}

/**
 * Mensagem "nossa": saiu do número da Tenka ou, em grupo, foi escrita por um
 * número da equipe. Sem isso, a resposta de um colaborador pelo próprio
 * celular contava como "cliente aguardando".
 */
const OURS = `(m.direction = 'out' or (m.sender_phone <> ''
  and ${MEMBER_KEY_SQL('m.sender_phone')} in (select member_key from team)))`;

export async function fetchFollowupRows(db: Pick<Pool, 'query'>, userId: string | null): Promise<FollowupRow[]> {
  // O contato é com o CLIENTE: conversas e contatos manuais de qualquer projeto
  // do mesmo cliente contam. Conversa vale por vínculo direto (inclui grupos)
  // ou pelo telefone do projeto/cadastro/representante (últimos 8 dígitos).
  // Cliente ou projeto arquivado não entra.
  const { rows } = await db.query<FollowupRow>(
    `with team as (${TEAM_KEYS_SQL}), visible as (
       select p.*, c.name as registered_name,
              right(regexp_replace(p.client_phone, '[^0-9]', '', 'g'), 8) as project_key,
              right(regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g'), 8) as client_key_phone,
              array(select right(rk.member_key, 8) from (${REPRESENTATIVE_KEYS_SQL}) rk
                     where rk.client_id = p.client_id) as rep_keys
         from public.projects p
         left join public.clients c on c.id = p.client_id
        where p.archived_at is null and c.archived_at is null
          and ($1::uuid is null or exists (
            select 1 from public.project_assignees pa where pa.project_id = p.id and pa.user_id = $1))
     ), family as (
       select v.id as project_id, s.id as sibling_id
         from visible v
         join public.projects s on s.id = v.id or (v.client_id is not null and s.client_id = v.client_id)
     ), links as (
       select distinct v.id as project_id, w.id as conversation_id, w.is_group, w.last_message_at
         from visible v
         join public.wa_conversations w
           on w.project_id in (select f.sibling_id from family f where f.project_id = v.id)
           or (not w.is_group and length(w.phone) >= 8
               and (right(w.phone, 8) in (nullif(v.project_key, ''), nullif(v.client_key_phone, ''))
                    or right(w.phone, 8) = any(v.rep_keys))
               and length(right(w.phone, 8)) = 8)
        where not w.is_internal
     )
     select v.id as project_id, v.name as project_name, v.client_id::text as client_id,
            coalesce(v.client_id::text, nullif(v.project_key, ''), v.id::text) as client_key,
            coalesce(v.registered_name, nullif(v.client_name, ''), v.name) as client_name,
            v.status, v.followup_paused as paused, v.created_at,
            v.lead_user_id::text as lead_id,
            (select pr.name from public.profiles pr where pr.id = v.lead_user_id) as lead_name,
            (select max(a.created_at) from public.project_activity a
              where a.project_id = v.id and a.action = 'projeto_finalizado') as finished_at,
            (select max(a.created_at) from public.project_activity a join family f on f.sibling_id = a.project_id
              where f.project_id = v.id and a.action = 'contato_registrado') as manual_at,
            (select max(m.sent_at) from links l join public.wa_messages m on m.conversation_id = l.conversation_id
              where l.project_id = v.id and m.error is null and ${OURS}) as last_out_at,
            (select count(*)::int from links l where l.project_id = v.id) as conversation_count,
            (select case when ${OURS} then 'out' else 'in' end
               from links l join public.wa_messages m on m.conversation_id = l.conversation_id
              where l.project_id = v.id and m.error is null
              order by m.sent_at desc limit 1) as last_direction,
            (select l.conversation_id::text from links l where l.project_id = v.id
              order by l.is_group, l.last_message_at desc limit 1) as conversation_id
       from visible v`,
    [userId],
  );
  return rows;
}

export interface FollowupSummary {
  production: number;
  delivered: number;
  /** Entregues com 3+ semanas sem contato (urgente, agora ou crítico). */
  deliveredLate: number;
  unlinked: number;
}

/** Contagens para os relatórios: só itens que pedem ação, sem nomes nem telefones. */
export function summarize(items: FollowupItem[]): FollowupSummary {
  const acting = items.filter(needsAction);
  const linked = acting.filter((item) => item.band !== 'sem_conversa');
  return {
    production: linked.filter((item) => item.phase === 'producao').length,
    delivered: linked.filter((item) => item.phase === 'entregue').length,
    deliveredLate: linked.filter((item) => item.phase === 'entregue' && RANK[item.band] >= RANK.urgente).length,
    unlinked: acting.length - linked.length,
  };
}

export async function followupSummary(db: Pick<Pool, 'query'>, userId: string | null, now: Date): Promise<FollowupSummary> {
  return summarize(buildList(await fetchFollowupRows(db, userId), now));
}

/** Linhas curtas para WhatsApp; vazio quando ninguém espera contato. */
export function followupLines(summary: FollowupSummary): string[] {
  const lines: string[] = [];
  if (summary.production) {
    lines.push(`${plural(summary.production, 'projeto em andamento', 'projetos em andamento')} sem atualização há pelo menos 1 dia útil`);
  }
  if (summary.delivered) {
    lines.push(`${plural(summary.delivered, 'cliente', 'clientes')} para contatar após a entrega`
      + (summary.deliveredLate ? ` (${summary.deliveredLate} há 3 semanas ou mais sem contato)` : ''));
  }
  if (summary.unlinked) {
    lines.push(`${plural(summary.unlinked, 'projeto', 'projetos')} sem conversa vinculada`);
  }
  return lines;
}

export function followupLink(panelUrl: string): string | null {
  const base = panelUrl.replace(/\/+$/, '');
  return /^https?:\/\//.test(base) ? `${base}/painel/atendimento?aba=acompanhamento` : null;
}
