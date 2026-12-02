/**
 * Vínculo manual de conversas com clientes (docs/ACOMPANHAMENTO-CLIENTES.md):
 * representantes do cliente (números que falam por ele além do cadastro) e a
 * escolha à mão do projeto de uma conversa ou grupo. O vínculo automático
 * continua em `whatsapp/repo.ts` e `whatsapp/groupLinks.ts`.
 */

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { adminOnly } from '../auth/middleware';
import { getPool, withActor } from '../db/pool';
import { syncGroupLinks } from '../whatsapp/groupLinks';
import { memberKey } from '../whatsapp/memberKey';
import { isTeamPhone, projectIdByPhone } from '../whatsapp/repo';

const uuid = z.string().uuid();

export async function conversationLinkRoutes(app: FastifyInstance): Promise<void> {
  app.get('/clients/:id/representatives', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!uuid.safeParse(id).success) return reply.code(400).send({ error: 'dados-invalidos' });
    const { rows } = await getPool().query(
      `select id, name, role, phone, member_key as "memberKey", created_at as "createdAt"
         from public.client_representatives where client_id = $1 order by created_at`, [id]);
    return { representatives: rows };
  });

  /**
   * Cadastra (ou atualiza nome/papel de) um representante e já vincula as
   * conversas individuais dele que estão sem projeto. Grupos entram pela
   * sincronização, disparada aqui sem esperar a próxima rodada de 3 h.
   */
  app.post('/clients/:id/representatives', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = z.object({
      phone: z.string().min(8).max(30),
      name: z.string().trim().max(120).default(''),
      role: z.string().trim().max(60).default(''),
    }).safeParse(req.body);
    if (!uuid.safeParse(id).success || !parsed.success) return reply.code(400).send({ error: 'dados-invalidos' });
    const key = memberKey(parsed.data.phone);
    if (!key) return reply.code(400).send({ error: 'telefone-invalido', message: 'Telefone inválido: use DDD + número.' });

    const result = await withActor(req.userId!, async (db) => {
      const client = await db.query('select 1 from public.clients where id = $1 and archived_at is null', [id]);
      if (!client.rows[0]) return 'cliente-inexistente' as const;
      if (await isTeamPhone(db, parsed.data.phone)) return 'numero-da-equipe' as const;
      const { rows } = await db.query<{ id: string }>(
        `insert into public.client_representatives (client_id, name, role, phone, member_key, created_by)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (client_id, member_key) do update set name = excluded.name, role = excluded.role,
           phone = excluded.phone
         returning id`,
        [id, parsed.data.name, parsed.data.role, parsed.data.phone.replace(/\D/g, ''), key, req.userId]);
      // Só vincula se o número aponta para um projeto deste cliente (número
      // ambíguo entre clientes não aponta para nenhum).
      const projectId = await projectIdByPhone(db, parsed.data.phone);
      const owner = projectId
        ? await db.query('select 1 from public.projects where id = $1 and client_id = $2', [projectId, id])
        : { rows: [] };
      const linked = owner.rows[0]
        ? await db.query(
          `update public.wa_conversations set project_id = $1
            where project_id is null and not is_group and not is_internal
              and length(phone) >= 8 and right(phone, 8) = right($2, 8)`,
          [projectId, key])
        : { rowCount: 0 };
      return { id: rows[0]!.id, linkedConversations: linked.rowCount ?? 0 };
    });
    if (result === 'cliente-inexistente') return reply.code(404).send({ error: result });
    if (result === 'numero-da-equipe') {
      return reply.code(409).send({ error: result, message: 'Esse número é da equipe e não pode representar cliente.' });
    }
    void syncGroupLinks().catch((e) => req.log.warn({ err: e }, 'sync de grupos após representante falhou'));
    return reply.code(201).send(result);
  });

  // Remover não desfaz vínculos já feitos: o histórico da conversa continua.
  app.delete('/clients/:id/representatives/:representativeId', adminOnly, async (req, reply) => {
    const { id, representativeId } = req.params as { id: string; representativeId: string };
    if (!uuid.safeParse(id).success || !uuid.safeParse(representativeId).success) {
      return reply.code(400).send({ error: 'dados-invalidos' });
    }
    await withActor(req.userId!, (db) => db.query(
      'delete from public.client_representatives where id = $1 and client_id = $2', [representativeId, id]));
    return reply.code(204).send();
  });

  /**
   * Vincula, troca ou desfaz (projectId null) o projeto de uma conversa. Troca
   * de vínculo só acontece por aqui — o automático nunca troca. A confirmação
   * de troca fica na tela.
   */
  app.put('/whatsapp/conversations/:id/project', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = z.object({ projectId: uuid.nullable() }).safeParse(req.body);
    if (!uuid.safeParse(id).success || !parsed.success) return reply.code(400).send({ error: 'dados-invalidos' });
    const result = await withActor(req.userId!, async (db) => {
      const conv = await db.query<{ is_internal: boolean }>(
        'select is_internal from public.wa_conversations where id = $1', [id]);
      if (!conv.rows[0]) return 'conversa-inexistente' as const;
      if (conv.rows[0].is_internal) return 'grupo-interno' as const;
      if (parsed.data.projectId) {
        const project = await db.query('select 1 from public.projects where id = $1 and archived_at is null',
          [parsed.data.projectId]);
        if (!project.rows[0]) return 'projeto-inexistente' as const;
      }
      await db.query('update public.wa_conversations set project_id = $2 where id = $1', [id, parsed.data.projectId]);
      return 'ok' as const;
    });
    if (result === 'conversa-inexistente' || result === 'projeto-inexistente') return reply.code(404).send({ error: result });
    if (result === 'grupo-interno') {
      return reply.code(409).send({ error: result, message: 'O grupo interno não pode ser vinculado a projeto.' });
    }
    return reply.code(204).send();
  });
}
