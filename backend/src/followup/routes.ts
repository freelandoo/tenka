import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getPool, withActor } from '../db/pool';
import { staffOnly } from '../auth/middleware';
import { buildList, fetchFollowupRows } from './followup';

const idParams = z.object({ projectId: z.string().uuid() });
const pauseBody = z.object({ paused: z.boolean() });
const contactBody = z.object({ note: z.string().trim().max(300).default('') });

function scopeUser(req: FastifyRequest): string | null {
  return req.profile?.role === 'admin' ? null : req.userId!;
}

async function visible(req: FastifyRequest, projectId: string): Promise<boolean> {
  const { rows } = await getPool().query(
    `select 1 from public.projects p
      where p.id = $1 and p.archived_at is null
        and ($2::uuid is null or exists (
          select 1 from public.project_assignees pa where pa.project_id = p.id and pa.user_id = $2))`,
    [projectId, scopeUser(req)],
  );
  return rows.length > 0;
}

export async function followupRoutes(app: FastifyInstance): Promise<void> {
  app.get('/followup', staffOnly, async (req) => {
    return { items: buildList(await fetchFollowupRows(getPool(), scopeUser(req)), new Date()) };
  });

  // Ligação, reunião ou qualquer contato fora do WhatsApp: zera o relógio.
  app.post('/followup/:projectId/contact', staffOnly, async (req, reply) => {
    const params = idParams.safeParse(req.params);
    const body = contactBody.safeParse(req.body ?? {});
    if (!params.success || !body.success) return reply.code(400).send({ error: 'dados-invalidos' });
    if (!(await visible(req, params.data.projectId))) return reply.code(404).send({ error: 'projeto-nao-encontrado' });
    await getPool().query(
      `insert into public.project_activity (project_id, actor_id, action, metadata)
       values ($1, $2, 'contato_registrado', jsonb_build_object('note', $3::text))`,
      [params.data.projectId, req.userId, body.data.note],
    );
    return reply.code(204).send();
  });

  app.post('/followup/:projectId/pause', staffOnly, async (req, reply) => {
    const params = idParams.safeParse(req.params);
    const body = pauseBody.safeParse(req.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: 'dados-invalidos' });
    if (!(await visible(req, params.data.projectId))) return reply.code(404).send({ error: 'projeto-nao-encontrado' });
    await withActor(req.userId!, async (client) => {
      const { rowCount } = await client.query(
        'update public.projects set followup_paused = $2 where id = $1 and followup_paused <> $2',
        [params.data.projectId, body.data.paused],
      );
      if (rowCount) {
        await client.query(
          `insert into public.project_activity (project_id, actor_id, action)
           values ($1, $2, $3)`,
          [params.data.projectId, req.userId,
            body.data.paused ? 'acompanhamento_pausado' : 'acompanhamento_retomado'],
        );
      }
    });
    return reply.code(204).send();
  });
}
