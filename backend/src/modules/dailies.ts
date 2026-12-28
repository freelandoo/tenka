import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { getPool, withActor } from '../db/pool';
import { staffOnly } from '../auth/middleware';
import { buildPatch } from './patch';
import { sendDbError } from './dbError';
import {
  ClientGroupsNeedConfirmation,
  confirmGroupSelection,
  listReminderGroups,
} from '../dailyReminders/groups';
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
import { settleSchema, settleTasks } from './dailySettle';

// Mural interno da equipe: toda rota exige conta da TENKA (staffOnly) — a
// agenda da semana é operação, não some no portal do cliente por acidente.
const DAILY_PATCH_COLS = [
  'title', 'description', 'color_key', 'project_id', 'assignee_id', 'start_time',
  'reminder_offsets', 'reminder_notify_assignee', 'reminder_groups', 'reminder_confirmed_groups',
  'reminder_personal_user_id', 'assigned_to_team',
] as const;

const groupsSchema = z.array(z.string()).max(100).default([]);

/** 409 lista os grupos de cliente que a tela precisa confirmar. */
function sendSaveError(err: unknown, reply: FastifyReply): FastifyReply {
  if (err instanceof ClientGroupsNeedConfirmation) {
    return reply.code(409).send({ error: 'confirmar-grupos-de-cliente', groups: err.groups });
  }
  return sendDbError(err, reply);
}

const createSchema = z.object({
  title: z.string().min(1),
  description: z.string().default(''),
  colorKey: z.string(),
  day: isoDay,
  rowKey: z.enum(['planejamento', 'execucao']),
  projectId: z.string().uuid().nullable().default(null),
  assigneeId: z.string().uuid().nullable().default(null),
  assignedToTeam: z.boolean().default(false),
  startTime: timeSchema,
  reminderOffsets: reminderOffsetsSchema,
  reminderNotifyAssignee: z.boolean().default(true),
  reminderPersonalUserId: z.string().uuid().nullable().default(null),
  reminderGroups: groupsSchema,
  /** Quem salva confirmou os grupos de cliente da seleção. */
  confirmClientGroups: z.boolean().default(false),
  /** Com regra, o post-it vira série: as ocorrências vão sempre para Planejamento. */
  repeat: repeatSchema.nullable().default(null),
});

const seriesSchema = createSchema.omit({ day: true, rowKey: true }).extend({ repeat: repeatSchema });

const moveSchema = z.object({
  day: z.string(),
  rowKey: z.enum(['planejamento', 'execucao']),
  index: z.number().int().min(0).max(2147483647).default(2147483647),
});

const rangeSchema = z.object({
  start: z.string(),
  end: z.string(),
  includeOverduePlanning: z.literal('true').optional(),
});

async function assertPersonalRecipient(db: PoolClient, userId: string | null): Promise<void> {
  if (!userId) return;
  const { rowCount } = await db.query(
    `select 1 from public.profiles p
       join public.personal_report_settings s on s.user_id = p.id
      where p.id = $1 and p.active and p.role in ('admin', 'staff')
        and s.verified_at is not null and s.phone is not null`,
    [userId],
  );
  if (!rowCount) throw new Error('Escolha uma pessoa com WhatsApp verificado.');
}

export async function dailyRoutes(app: FastifyInstance): Promise<void> {
  app.get('/dailies', staffOnly, async (req, reply) => {
    const q = rangeSchema.safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: 'invalid-query' });
    const includeOverduePlanning = q.data.includeOverduePlanning === 'true';
    // A semana aberta já nasce com as ocorrências das séries; falhar aqui não
    // pode esconder os post-its que já existem.
    await generateOccurrences(q.data.end).catch((err) =>
      req.log.error({ err }, 'Falha ao gerar ocorrências das diárias'));
    const [{ rows }, carried] = await Promise.all([getPool().query(
      // `repeat` volta no mesmo formato que o POST aceita, para o formulário
      // reenviar a regra ao editar "esta e as próximas".
      `select t.*,
              case when s.id is null then null else json_build_object(
                'frequency', s.frequency, 'weekdays', s.weekdays,
                'monthDay', s.month_day, 'endsOn', s.ends_on) end as repeat,
              (select count(*)::int from public.daily_task_carries c where c.task_id = t.id) as carry_count
         from public.daily_tasks t
         left join public.daily_task_series s on s.id = t.series_id
        where (t.day >= $1 and t.day <= $2)
           or ($3::boolean and t.row_key = 'planejamento' and t.day < $1)
        order by t.day, t.row_key, t.position`,
      [q.data.start, q.data.end, includeOverduePlanning],
    ),
    // O que era deste período, não foi concluído e seguiu para depois dele.
    getPool().query(
      `select t.id as task_id, c.from_day, t.title, t.color_key, t.day, t.row_key,
              t.assignee_id, t.assigned_to_team
         from public.daily_task_carries c
         join public.daily_tasks t on t.id = c.task_id
        where c.from_day >= $1 and c.from_day <= $2 and t.day > $2
        order by c.from_day, c.created_at`,
      [q.data.start, q.data.end],
    )]);
    return reply.send({ tasks: rows, carried: carried.rows });
  });

  app.post('/dailies', staffOnly, async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const i = parsed.data;
    try {
      const id = await withActor(req.userId!, async (client) => {
        await assertPersonalRecipient(client, i.reminderPersonalUserId);
        const confirmed = await confirmGroupSelection(client, i.reminderGroups, i.confirmClientGroups);
        const fields = { ...i, reminderConfirmedGroups: confirmed };
        if (i.repeat) return createSeries(client, fields, i.repeat, i.day);
        const { rows } = await client.query(
          'select public.create_daily_task($1,$2,$3,$4,$5,$6,$7) as id',
          [i.title, i.day, i.rowKey, i.colorKey, i.description, i.projectId, i.assigneeId],
        );
        const created = (rows[0] as { id: string }).id;
        if (i.startTime || i.reminderOffsets.length || i.assignedToTeam) {
          await client.query(
            `update public.daily_tasks
                set start_time = $2, reminder_offsets = $3::smallint[], reminder_notify_assignee = $4,
                    reminder_groups = $5::text[], reminder_confirmed_groups = $6::text[],
                    reminder_personal_user_id = $7, assigned_to_team = $8,
                    assignee_id = case when $8 then null else assignee_id end
              where id = $1`,
            [created, i.startTime, uniqueOffsets(i.reminderOffsets), i.reminderNotifyAssignee,
             i.reminderGroups, confirmed, i.reminderPersonalUserId, i.assignedToTeam],
          );
        }
        return created;
      });
      return reply.code(201).send({ id, series: Boolean(i.repeat) });
    } catch (err) {
      return sendSaveError(err, reply);
    }
  });

  app.patch('/dailies/:id', staffOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = { ...((req.body ?? {}) as Record<string, unknown>) };
    if (body.assigned_to_team !== undefined && typeof body.assigned_to_team !== 'boolean') {
      return reply.code(400).send({ error: 'invalid-body' });
    }
    if (body.assigned_to_team === true) body.assignee_id = null;
    else if (typeof body.assignee_id === 'string') body.assigned_to_team = false;
    if (body.reminder_offsets !== undefined) {
      const offsets = reminderOffsetsSchema.safeParse(body.reminder_offsets);
      if (!offsets.success) return reply.code(400).send({ error: 'invalid-body' });
      body.reminder_offsets = uniqueOffsets(offsets.data);
    }
    // Só o servidor decide quais grupos de cliente estão confirmados.
    const confirm = body.confirm_client_groups === true;
    delete body.confirm_client_groups;
    delete body.reminder_confirmed_groups;
    let groups: string[] | null = null;
    if (body.reminder_groups !== undefined) {
      const parsedGroups = groupsSchema.safeParse(body.reminder_groups);
      if (!parsedGroups.success) return reply.code(400).send({ error: 'invalid-body' });
      groups = parsedGroups.data;
    }
    if (body.reminder_notify_assignee !== undefined && typeof body.reminder_notify_assignee !== 'boolean') {
      return reply.code(400).send({ error: 'invalid-body' });
    }
    if (body.reminder_personal_user_id !== undefined
      && !z.string().uuid().nullable().safeParse(body.reminder_personal_user_id).success) {
      return reply.code(400).send({ error: 'invalid-body' });
    }
    if (!buildPatch(DAILY_PATCH_COLS, body)) return reply.code(400).send({ error: 'nada-a-atualizar' });
    try {
      await withActor(req.userId!, async (client) => {
        if (body.reminder_personal_user_id !== undefined) {
          await assertPersonalRecipient(client, body.reminder_personal_user_id as string | null);
        }
        if (groups) body.reminder_confirmed_groups = await confirmGroupSelection(client, groups, confirm);
        const patch = buildPatch(DAILY_PATCH_COLS, body)!;
        await client.query(`update public.daily_tasks set ${patch.set} where id = $1`, [
          id,
          ...patch.values,
        ]);
      });
      return reply.send({ ok: true });
    } catch (err) {
      return sendSaveError(err, reply);
    }
  });

  // "Esta e as próximas" de uma ocorrência repetida.
  app.put('/dailies/:id/series', staffOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = seriesSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    try {
      await withActor(req.userId!, async (client) => {
        await assertPersonalRecipient(client, parsed.data.reminderPersonalUserId);
        const confirmed = await confirmGroupSelection(
          client, parsed.data.reminderGroups, parsed.data.confirmClientGroups);
        await updateSeriesFrom(client, id, { ...parsed.data, reminderConfirmedGroups: confirmed },
          parsed.data.repeat);
      });
      return reply.send({ ok: true });
    } catch (err) {
      return sendSaveError(err, reply);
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

  // Feito, remarcar ou descartar: um post-it ou vários de uma vez.
  app.post('/dailies/settle', staffOnly, async (req, reply) => {
    const parsed = settleSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    try {
      const settled = await withActor(req.userId!, (client) => settleTasks(client, parsed.data));
      return reply.send({ settled });
    } catch (err) {
      return sendSaveError(err, reply);
    }
  });

  // Grupos da instância para os avisos, com o cliente de cada um quando houver.
  app.get('/dailies/reminder-groups', staffOnly, async (_req, reply) => {
    try {
      return reply.send({ groups: await listReminderGroups() });
    } catch (err) {
      const status = (err as { status?: number }).status === 503 ? 503 : 502;
      return reply.code(status).send({ error: err instanceof Error ? err.message : 'WhatsApp indisponível.' });
    }
  });

  // Quem pode receber aviso: só ids de quem tem número verificado (sem expor o número).
  app.get('/dailies/reminder-recipients', staffOnly, async (_req, reply) => {
    const { rows } = await getPool().query<{ user_id: string }>(
      `select s.user_id from public.personal_report_settings s
         join public.profiles p on p.id = s.user_id
        where p.active and p.role in ('admin', 'staff')
          and s.verified_at is not null and s.phone is not null`);
    return reply.send({ userIds: rows.map((r) => r.user_id) });
  });

  // Estatísticas do mês (a agregação em si roda no frontend — teamService).
  app.get('/dailies/stats', staffOnly, async (req, reply) => {
    const q = rangeSchema.safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: 'invalid-query' });
    // Semana futura nunca aberta ainda não tem as repetições: gerar antes de contar.
    await generateOccurrences(q.data.end).catch((err) =>
      req.log.error({ err }, 'Falha ao gerar ocorrências das diárias'));
    const { rows } = await getPool().query(
      `select day, assignee_id, assigned_to_team, project_id, row_key from public.daily_tasks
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
