import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { adminOnly, clientOnly } from '../auth/middleware';
import { getPool, withActor } from '../db/pool';

const id = z.string().uuid();
const routeId = z.object({ id });
const text = (max: number) => z.string().trim().min(1).max(max);
const conversion = z.object({
  name: text(120), clientId: id.nullable(), newClientName: z.string().trim().max(120),
  valueCents: z.number().int().nonnegative().max(10_000_000_000),
  ownerId: id, task: text(120), taskDay: z.string().date(), dueDate: z.string().date(),
  accepted: z.literal(true),
}).refine(input => (input.clientId || input.newClientName) && input.taskDay <= input.dueDate);
const release = z.object({
  title: text(120), description: text(3000),
  link: z.union([z.literal(''), z.string().url().max(2048).refine(url => {
    if (!URL.canParse(url)) return false;
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
  })]),
  clientId: id, previousVersion: z.number().int().nonnegative(),
});
const decision = z.object({
  decision: z.enum(['approved', 'changes']), feedback: z.string().trim().max(2000),
}).refine(data => data.decision !== 'changes' || data.feedback.length > 0);

class Conflict extends Error {}
function failure(error: unknown, reply: FastifyReply) {
  if (error instanceof Conflict) return reply.code(409).send({ error: error.message });
  reply.log.error({ err: error }, 'management');
  return reply.code(500).send({ error: 'Não foi possível concluir. Atualize a lista antes de tentar novamente.' });
}

export async function managementRoutes(app: FastifyInstance) {
  app.post('/admin/leads/:id/convert', adminOnly, async (req, reply) => {
    const params = routeId.safeParse(req.params);
    const parsed = conversion.safeParse(req.body);
    if (!params.success || !parsed.success) return reply.code(400).send({ error: 'Confira os dados e o aceite.' });
    const input = parsed.data;
    try {
      const result = await withActor(req.userId!, async db => {
        const lead = (await db.query(
          'select * from public.site_leads where id=$1 for update', [params.data.id])).rows[0];
        if (!lead) throw new Conflict('Oportunidade indisponível.');
        if (lead.converted_project_id) return {
          projectId: lead.converted_project_id, dailyId: lead.first_daily_id, reused: true,
        };
        if (!['proposta', 'venda'].includes(lead.status)) throw new Conflict('Confira a etapa da proposta.');
        const owner = await db.query(
          "select id from profiles where id=$1 and active and role in ('admin','staff') for share", [input.ownerId]);
        if (!owner.rowCount) throw new Conflict('Escolha um responsável ativo.');
        const customer = input.clientId ? (await db.query(
          'select * from clients where id=$1 and archived_at is null for share', [input.clientId])).rows[0] :
          (await db.query(
            "insert into clients(name, email, created_by) values($1,$2,$3) returning *",
            [input.newClientName, lead.email ?? '', req.userId])).rows[0];
        if (!customer) throw new Conflict('Escolha um cliente ativo.');
        const projectId = (await db.query(
          "select public.create_project($1,'',$2,$3,'ciano',$4::uuid[]) as id",
          [input.name, input.valueCents, input.dueDate, [input.ownerId]])).rows[0].id;
        await db.query(
          `update projects set lead_user_id=$2, client_id=$3, client_name=$4, client_email=$5,
             client_phone=$6, company='tenka', subscription_active=false where id=$1`,
          [projectId, input.ownerId, customer.id, customer.name, customer.email, customer.phone]);
        const dailyId = (await db.query(
          "select public.create_daily_task($1,$2,'planejamento','ciano','',$3,$4) as id",
          [input.task, input.taskDay, projectId, input.ownerId])).rows[0].id;
        await db.query(
          `update site_leads set status='venda', value_cents=$2, converted_project_id=$3,
             first_daily_id=$4, accepted_by=$5, accepted_at=now() where id=$1`,
          [lead.id, input.valueCents, projectId, dailyId, req.userId]);
        return { projectId, dailyId, reused: false };
      });
      return reply.code(result.reused ? 200 : 201).send(result);
    } catch (error) { return failure(error, reply); }
  });

  // Cada versão pertence ao cliente do momento da publicação. Uma transferência
  // de projeto nunca expõe material anterior ao novo titular.
  const columns = `r.id, r.project_id, r.version, r.title, r.description, r.link,
                   r.created_at, r.decision, r.feedback, r.reviewed_at, p.name as project_name`;
  app.get('/me/reviews', clientOnly, async req => {
    const result = await getPool().query(
      `select ${columns} from project_reviews r join projects p on p.id=r.project_id
         join clients c on c.id=p.client_id where p.archived_at is null and c.archived_at is null
         and r.client_id=c.id and c.id=$1 order by r.created_at desc`, [req.profile!.client_id]);
    return { reviews: result.rows };
  });
  app.get('/admin/reviews', adminOnly, async () => {
    const result = await getPool().query(
      `select ${columns}, r.client_id, c.name as client_name, author.name as author_name, reviewer.name as reviewer_name
         from project_reviews r join projects p on p.id=r.project_id join clients c on c.id=r.client_id
         left join profiles author on author.id=r.created_by left join profiles reviewer on reviewer.id=r.reviewed_by
        where p.archived_at is null and p.client_id=r.client_id and c.archived_at is null
        order by r.created_at desc`);
    return { reviews: result.rows };
  });
  app.post('/admin/projects/:id/reviews', adminOnly, async (req, reply) => {
    const params = routeId.safeParse(req.params);
    const parsed = release.safeParse(req.body);
    if (!params.success || !parsed.success) return reply.code(400).send({ error: 'Revise título, descrição e link HTTPS.' });
    const data = parsed.data;
    try {
      const created = await withActor(req.userId!, async db => {
        const locked = await db.query(
          `select p.id from projects p join clients c on p.client_id=c.id where p.id=$1 and c.id=$2
             and p.archived_at is null and c.archived_at is null for update of p`, [params.data.id, data.clientId]);
        if (!locked.rowCount) throw new Conflict('O vínculo com o cliente mudou. Atualize os projetos.');
        const previous = (await db.query(
          'select version,decision,client_id from project_reviews where project_id=$1 order by version desc',
          [params.data.id])).rows;
        const last = previous.find(item => item.client_id === data.clientId);
        if ((last?.version ?? 0) !== data.previousVersion || (last && !last.decision))
          throw new Conflict('Essa entrega já tem uma nova versão. Atualize a lista.');
        return (await db.query(
          `insert into project_reviews(project_id,client_id,version,title,description,link,created_by)
           values($1,$2,$3,$4,$5,$6,$7) returning id,version`,
          [params.data.id, data.clientId, (previous[0]?.version ?? 0) + 1,
            data.title, data.description, data.link, req.userId])).rows[0];
      });
      return reply.code(201).send(created);
    } catch (error) { return failure(error, reply); }
  });

  app.post('/me/reviews/:id/decision', clientOnly, async (req, reply) => {
    const params = routeId.safeParse(req.params);
    const parsed = decision.safeParse(req.body);
    if (!params.success || !parsed.success) return reply.code(400).send({ error: 'Descreva os ajustes solicitados.' });
    const result = await getPool().query(
      `update project_reviews r set decision=$3, feedback=$4, reviewed_by=$5, reviewed_at=now()
         from projects p join clients c on p.client_id=c.id
        where r.id=$1 and r.project_id=p.id and r.client_id=$2 and p.client_id=$2
          and p.archived_at is null and c.archived_at is null and r.decision is null returning r.id`,
      [params.data.id, req.profile!.client_id, parsed.data.decision, parsed.data.feedback, req.userId]);
    if (!result.rowCount) return reply.code(409).send({ error: 'Versão indisponível ou já respondida.' });
    return { ok: true };
  });
}
