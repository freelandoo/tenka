import type { PoolClient } from 'pg';
import { getPool } from '../db/pool';
import { listGroups } from '../whatsapp/evolution';
import { requireConnectedInstance } from '../whatsapp/outbound';

// Grupos que podem receber aviso de post-it. Qualquer grupo da instância vale,
// mas grupo de cliente só entra com confirmação explícita de quem salva.

export interface ReminderGroup {
  jid: string;
  subject: string;
  /** Nome do cliente (ou projeto) quando o grupo está vinculado a um. */
  client: string | null;
}

export class ClientGroupsNeedConfirmation extends Error {
  readonly status = 409;
  constructor(readonly groups: { jid: string; client: string }[]) {
    super('Grupos de cliente precisam de confirmação.');
    this.name = 'ClientGroupsNeedConfirmation';
  }
}

type Db = Pick<PoolClient, 'query'>;

/** jid → cliente, para os grupos vinculados a um projeto. */
export async function clientOfGroups(db: Db, jids: string[]): Promise<Map<string, string>> {
  if (!jids.length) return new Map();
  const { rows } = await db.query<{ jid: string; client: string }>(
    `select distinct on (c.remote_jid) c.remote_jid as jid, coalesce(cl.name, p.name) as client
       from public.wa_conversations c
       join public.projects p on p.id = c.project_id
       left join public.clients cl on cl.id = p.client_id
      where c.is_group and c.remote_jid = any($1::text[])
      order by c.remote_jid, c.last_message_at desc`,
    [jids],
  );
  return new Map(rows.map((r) => [r.jid, r.client]));
}

export async function listReminderGroups(): Promise<ReminderGroup[]> {
  const { cfg, instance } = await requireConnectedInstance();
  const groups = await listGroups(cfg, instance.evolution_instance);
  const clients = await clientOfGroups(getPool(), groups.map((g) => g.jid));
  return groups
    .map((g) => ({ jid: g.jid, subject: g.subject || 'Grupo sem nome', client: clients.get(g.jid) ?? null }))
    .sort((a, b) => a.subject.localeCompare(b.subject, 'pt-BR'));
}

/**
 * Confere a seleção e devolve quais grupos de cliente ficam confirmados.
 * Sem `confirm`, qualquer grupo de cliente na seleção barra o salvamento.
 */
export async function confirmGroupSelection(db: Db, jids: string[], confirm: boolean): Promise<string[]> {
  if (jids.some((jid) => !/^[\w.-]+@g\.us$/.test(jid))) throw new Error('Grupo inválido.');
  const clients = await clientOfGroups(db, jids);
  if (clients.size && !confirm) {
    throw new ClientGroupsNeedConfirmation([...clients].map(([jid, client]) => ({ jid, client })));
  }
  return [...clients.keys()];
}
