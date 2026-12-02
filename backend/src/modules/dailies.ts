import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getPool, withActor } from '../db/pool';
import { staffOnly } from '../auth/middleware';
import { buildPatch } from './patch';
import { sendDbError } from './dbError';
import {
  createSeries,
  endSeriesFrom,
  generateOccurrences,
  isoDay,
  reminderOffsetsSchema,
  uniqueOffsets,
  repeatSchema,
  timeSchema,
  updateSeriesFrom,
} from './dailySeries';

// Mural interno da equipe: toda rota exige conta da TENKA (staffOnly) — a
// agenda da semana é operação, não some no portal do cliente por acidente.
const DAILY_PATCH_COLS = [
  'title', 'description', 'color_key', 'project_id', 'assignee_id', 'start_time',
  'reminder_offsets',
] as const;

const createSchema = z.object({
  title: z.string().min(1),
  description: z.string().default(''),
  colorKey: z.string(),
  day: isoDay,
  rowKey: z.enum(['planejamento', 'execucao']),
  projectId: z.string().uuid().nullable().default(null),
  assigneeId: z.string().uuid().nullable().default(null),
  startTime: timeSchema,
  reminderOffsets: reminderOffsetsSchema,
  /** Com regra, o post-it vira série: as ocorrências vão sempre para Planejamento. */
  repeat: repeatSchema.nullable().default(null),
});

const seriesSchema = createSchema.omit({ day: true, rowKey: true }).extend({ repeat: repeatSchema });

const moveSchema = z.object({
  day: z.string(),
  rowKey: z.enum(['planejamento', 'execucao']),
  index: z.number().int().nonnegative(),
});

const rangeSchema = z.object({
  start: z.string(),
  end: z.string(),
  includeOverduePlanning: z.literal('true').optional(),
});

export async function dailyRoutes(app: FastifyInstance): Promise<void> {
  app.get('/dailies', staffOnly, async (req, reply) => {
    const q = rangeSchema.safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: 'invalid-query' });
    const includeOverduePlanning = q.data.includeOverduePlanning === 'true';
    // A semana aberta já nasce com as ocorrências das séries; falhar aqui não
    // pode esconder os post-its que já existem.
    await generateOccurrences(q.data.end).catch((err) =>
      req.log.error({ err }, 'Falha ao gerar ocorrências das diárias'));
    const { rows } = await getPool().query(
      // `repeat` volta no mesmo formato que o POST aceita, para o formulário
      // reenviar a regra ao editar "esta e as próximas".
      `select t.*,
              case when s.id is null then null else json_build_object(
                'frequency', s.frequency, 'weekdays', s.weekdays,
                'monthDay', s.month_day, 'endsOn', s.ends_on) end as repeat
         from public.daily_tasks t
         left join public.daily_task_series s on s.id = t.series_id
        where (t.day >= $1 and t.day <= $2)
           or ($3::boolean and t.row_key = 'planejamento' and t.day < $1)
        order by t.day, t.row_key, t.position`,
      [q.data.start, q.data.end, includeOverduePlanning],
    );
    return reply.send({ tasks: rows });
  });

  app.post('/dailies', staffOnly, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const i = parsed.data;
    try {
      const id = await withActor(req.userId!, async (client) => {
        if (i.repeat) return createSeries(client, i, i.repeat, i.day);
        const { rows } = await client.query(
          'select public.create_daily_task($1,$2,$3,$4,$5,$6,$7) as id',
          [i.title, i.day, i.rowKey, i.colorKey, i.description, i.projectId, i.assigneeId],
        );
        const created = (rows[0] as { id: string }).id;
        if (i.startTime || i.reminderOffsets.length) {
          await client.query(
            'update public.daily_tasks set start_time = $2, reminder_offsets = $3::smallint[] where id = $1',
            [created, i.startTime, uniqueOffsets(i.reminderOffsets)],
          );
        }
        return created;
      });
      return reply.code(201).send({ id, series: Boolean(i.repeat) });
    } catch (err) {
      return sendDbError(err, reply);
    }
  });

  app.patch('/dailies/:id', staffOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = { ...((req.body ?? {}) as Record<string, unknown>) };
    if (body.reminder_offsets !== undefined) {
      const offsets = reminderOffsetsSchema.safeParse(body.reminder_offsets);
      if (!offsets.success) return reply.code(400).send({ error: 'invalid-body' });
      body.reminder_offsets = uniqueOffsets(offsets.data);
    }
    const patch = buildPatch(DAILY_PATCH_COLS, body);
    if (!patch) return reply.code(400).send({ error: 'nada-a-atualizar' });
    try {
      await withActor(req.userId!, (client) =>
        client.query(`update public.daily_tasks set ${patch.set} where id = $1`, [
          id,
          ...patch.values,
        ]),
      );
      return reply.send({ ok: true });
    } catch (err) {
      return sendDbError(err, reply);
    }
  });

  // "Esta e as próximas" de uma ocorrência repetida.
  app.put('/dailies/:id/series', staffOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = seriesSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    try {
      await withActor(req.userId!, (client) =>
        updateSeriesFrom(client, id, parsed.data, parsed.data.repeat));
      return reply.send({ ok: true });
    } catch (err) {
      return sendDbError(err, reply);
    }
  });

  app.delete('/dailies/:id', staffOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    if ((req.query as { scope?: string }).scope === 'series') {
      try {
        await withActor(req.userId!, (client) => endSeriesFrom(client, id));
        return reply.send({ ok: true });
      } catch (err) {
        return sendDbError(err, reply);
      }
    }
    await withActor(req.userId!, (client) =>
      client.query('delete from public.daily_tasks where id = $1', [id]),
    );
    return reply.send({ ok: true });
  });

  app.post('/dailies/:id/move', staffOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = moveSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    try {
      await withActor(req.userId!, (client) =>
        client.query('select public.move_daily_task($1,$2,$3,$4)', [
          id,
          parsed.data.day,
          parsed.data.rowKey,
          parsed.data.index,
        ]),
      );
      return reply.send({ ok: true });
    } catch (err) {
      return sendDbError(err, reply);
    }
  });

  // Quem pode receber aviso: só ids de quem tem número verificado (sem expor o número).
  app.get('/dailies/reminder-recipients', staffOnly, async (_req, reply) => {
    const { rows } = await getPool().query<{ user_id: string }>(
      'select user_id from public.personal_report_settings where verified_at is not null and phone is not null');
    return reply.send({ userIds: rows.map((r) => r.user_id) });
  });

  // Estatísticas do mês (a agregação em si roda no frontend — teamService).
  app.get('/dailies/stats', staffOnly, async (req, reply) => {
    const q = rangeSchema.safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: 'invalid-query' });
    const { rows } = await getPool().query(
      `select assignee_id, project_id, row_key from public.daily_tasks
        where day >= $1 and day <= $2`,
      [q.data.start, q.data.end],
    );
    return reply.send({ rows });
  });

  // Acúmulo: planejadas cujo dia já passou (não recortado por mês).
  app.get('/dailies/backlog', staffOnly, async (req, reply) => {
    const q = z.object({ today: z.string() }).safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: 'invalid-query' });
    const { rows } = await getPool().query(
      `select project_id from public.daily_tasks
        where row_key = 'planejamento' and day < $1`,
      [q.data.today],
    );
    return reply.send({ rows });
  });
}
