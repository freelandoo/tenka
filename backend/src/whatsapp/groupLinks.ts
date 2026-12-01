import { withActor } from '../db/pool';
import { evolutionConfig, listGroupMembers, type GroupMembers } from './evolution';
import { phoneKey } from './phone';
import { currentInstance, ensureConversation, isTeamPhone, linkConversationIfFree, projectForGroupMember, type MemberMatch } from './repo';

/**
 * Vincula grupos aos projetos pelos participantes: se o telefone de um cliente
 * está no grupo, o grupo é dele. Cobre o grupo em que o cliente ainda não
 * escreveu (a ingestão só vê quem fala). Nunca troca um vínculo existente nem
 * mexe no grupo interno. Lê a Evolution, não envia nada.
 */
export async function linkGroupsByMembers(groups: GroupMembers[], ownNumber: string, instanceId: string): Promise<number> {
  const own = phoneKey(ownNumber);
  let linked = 0;
  await withActor(null, async (client) => {
    for (const group of groups) {
      const matches: MemberMatch[] = [];
      for (const phone of group.phones) {
        if (phoneKey(phone) === own || await isTeamPhone(client, phone)) continue;
        const match = await projectForGroupMember(client, phone);
        if (match) matches.push(match);
      }
      // Grupo com membros de clientes diferentes é ambíguo (ou forjado): não vincula.
      const owners = new Set(matches.map((m) => m.owner));
      if (owners.size !== 1) continue;
      const projectId = matches[0]!.projectId;
      const conversation = await ensureConversation(client, { instanceId, remoteJid: group.jid });
      if (group.subject && conversation.push_name !== group.subject) {
        await client.query('update public.wa_conversations set push_name = $2 where id = $1', [conversation.id, group.subject]);
      }
      if (await linkConversationIfFree(client, conversation.id, projectId)) linked += 1;
    }
  });
  return linked;
}

export async function syncGroupLinks(): Promise<number> {
  const cfg = evolutionConfig();
  const instance = await currentInstance();
  if (!cfg || !instance || instance.status !== 'connected') return 0;
  return linkGroupsByMembers(await listGroupMembers(cfg, instance.evolution_instance),
    instance.connected_number, instance.id);
}

let timer: NodeJS.Timeout | null = null;
let running = false;

/** A cada 3 h (e 2 min após o boot): grupo novo de cliente entra sozinho no acompanhamento. */
export const groupLinkJob = {
  start(onError: (error: unknown) => void): void {
    if (timer || !evolutionConfig()) return;
    const tick = () => {
      if (running) return;
      running = true;
      void syncGroupLinks().catch(onError).finally(() => { running = false; });
    };
    setTimeout(tick, 120_000).unref();
    timer = setInterval(tick, 3 * 3_600_000);
    timer.unref();
  },
  stop(): void {
    if (timer) clearInterval(timer);
    timer = null;
  },
};
