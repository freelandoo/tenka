import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getPool, withActor } from '../db/pool';

// Repetição dos post-its da diária (migration 0078). A regra mora em
// daily_task_series; as ocorrências são post-its comuns gerados sob demanda
// quando alguém abre a semana — não há worker só para isso.

/** Até onde o mural gera ocorrências à frente, por mais longe que se navegue. */
const MAX_AHEAD_DAYS = 180;
/** Ocorrências mais antigas que isto não são geradas ao criar a série. */
const MAX_BEHIND_DAYS = 31;

export const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Minutos antes do horário; até 4 avisos, no máximo 1 dia antes. */
export const reminderOffsetsSchema = z.array(z.number().int().min(1).max(1440)).max(4).default([]);
export const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().default(null);

export const repeatSchema = z.discriminatedUnion('frequency', [
  z.object({
    frequency: z.literal('weekly'),
    weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    endsOn: isoDay.nullable().default(null),
  }),
  z.object({
    frequency: z.literal('monthly'),
    monthDay: z.number().int().min(1).max(31),
    endsOn: isoDay.nullable().default(null),
  }),
]);

export type RepeatRule = z.infer<typeof repeatSchema>;

export interface SeriesFields {
  title: string;
  description: string;
  colorKey: string;
  projectId: string | null;
  assigneeId: string | null;
  assignedToTeam?: boolean;
  startTime: string | null;
  reminderOffsets: number[];
  reminderNotifyAssignee: boolean;
  reminderPersonalUserId: string | null;
  reminderGroups: string[];
  /** Calculado no servidor (confirmGroupSelection), nunca vindo da tela. */
  reminderConfirmedGroups: string[];
}

function ruleColumns(rule: RepeatRule) {
  return {
    weekdays: rule.frequency === 'weekly' ? [...new Set(rule.weekdays)].sort((a, b) => a - b) : [],
    monthDay: rule.frequency === 'monthly' ? rule.monthDay : null,
  };
}

/** Sem repetidos e do mais distante para o mais próximo (60, 10). */
export function uniqueOffsets(offsets: number[]): number[] {
  return [...new Set(offsets)].sort((a, b) => b - a);
}

/** Gera ocorrências até `until`, limitado a hoje + MAX_AHEAD_DAYS (fuso de SP). */
export async function generateOccurrences(until: string): Promise<void> {
  const runId = randomUUID();
  try {
    await withActor(null, async (db) => {
      await db.query("select set_config('app.audit_run_id', $1, true)", [runId]);
      const { rows } = await db.query<{ count: number }>(
        `select public.generate_daily_task_occurrences(
           least($1::date, timezone('America/Sao_Paulo', now())::date + $2::int)) as count`,
        [until, MAX_AHEAD_DAYS],
      );
      const count = rows[0]?.count ?? 0;
      if (count > 0) {
        await db.query(
          `insert into public.audit_events
             (area, action, entity_type, origin, status, quantity, correlation_id, metadata)
           values ('diarias', 'generation_run', 'daily_task_series', 'system', 'success', $1, $2,
             jsonb_build_object('until', $3::date))`, [count, runId, until]);
      }
    });
  } catch (error) {
    await getPool().query(
      `insert into public.audit_events
         (area, action, entity_type, origin, status, quantity, correlation_id, error_code, metadata)
       values ('diarias', 'generation_run', 'daily_task_series', 'system', 'failed', 0, $1,
         'generation-failed', jsonb_build_object('until', $2::date))`, [runId, until],
    ).catch(() => {});
    throw error;
  }
}

async function assertAssignee(db: PoolClient, assigneeId: string | null): Promise<void> {
  if (!assigneeId) return;
  const { rowCount } = await db.query(
    'select 1 from public.profiles where id = $1 and active',
    [assigneeId],
  );
  if (!rowCount) throw new Error('Responsável inválido ou inativo.');
}

function assertEnd(rule: RepeatRule, from: string): void {
  if (rule.endsOn && rule.endsOn < from) {
    throw new Error('A data final da repetição precisa ser depois do primeiro dia.');
  }
}

/** Cria a série a partir de `startsOn`; as ocorrências nascem no próximo GET. */
export async function createSeries(
  db: PoolClient,
  fields: SeriesFields,
  rule: RepeatRule,
  startsOn: string,
): Promise<string> {
  const assigneeId = fields.assignedToTeam ? null : fields.assigneeId;
  await assertAssignee(db, assigneeId);
  assertEnd(rule, startsOn);
  const { weekdays, monthDay } = ruleColumns(rule);
  const { rows } = await db.query<{ id: string }>(
    `insert into public.daily_task_series
       (title, description, color_key, project_id, assignee_id, start_time,
        frequency, weekdays, month_day, starts_on, ends_on, generated_until, created_by,
        reminder_offsets, reminder_notify_assignee, reminder_groups, reminder_confirmed_groups,
        reminder_personal_user_id, assigned_to_team)
     values (trim($1), $2, $3, $4, case when $18 then null else coalesce($5, public.current_user_id()) end, $6,
             $7, $8::smallint[], $9, $10::date, $11,
             -- Não gera passado distante: uma data antiga criaria milhares de post-its.
             greatest($10::date - 1, timezone('America/Sao_Paulo', now())::date - $12::int),
             public.current_user_id(), $13::smallint[], $14, $15::text[], $16::text[], $17, $18)
     returning id`,
    [fields.title, fields.description, fields.colorKey, fields.projectId, assigneeId,
     fields.startTime, rule.frequency, weekdays, monthDay, startsOn, rule.endsOn, MAX_BEHIND_DAYS,
     uniqueOffsets(fields.reminderOffsets), fields.reminderNotifyAssignee, fields.reminderGroups,
     fields.reminderConfirmedGroups, fields.reminderPersonalUserId, fields.assignedToTeam ?? false],
  );
  return rows[0]!.id;
}

interface Occurrence { series_id: string | null; series_day: string | null }

async function lockOccurrence(db: PoolClient, taskId: string): Promise<{ seriesId: string; from: string }> {
  const { rows } = await db.query<Occurrence>(
    'select series_id, series_day::text from public.daily_tasks where id = $1 for update',
    [taskId],
  );
  const task = rows[0];
  if (!task) throw new Error('Post-it não encontrado.');
  if (!task.series_id || !task.series_day) throw new Error('Este post-it não se repete.');
  await db.query('select 1 from public.daily_task_series where id = $1 for update', [task.series_id]);
  return { seriesId: task.series_id, from: task.series_day };
}

/**
 * "Esta e as próximas": regrava a regra a partir desta ocorrência. As
 * ocorrências ainda em Planejamento a partir daqui são recriadas com os dados
 * novos; as que já foram para Execução ficam como estão.
 *
 * Trocar os dias da semana vale a partir do começo da semana da ocorrência
 * (nunca antes de hoje): mudar a quinta 10/12 para segunda gera a segunda
 * 07/12, em vez de pular direto para 14/12.
 */
export async function updateSeriesFrom(
  db: PoolClient,
  taskId: string,
  fields: SeriesFields,
  rule: RepeatRule,
): Promise<void> {
  const { seriesId, from: occurrenceDay } = await lockOccurrence(db, taskId);
  const assigneeId = fields.assignedToTeam ? null : fields.assigneeId;
  await assertAssignee(db, assigneeId);
  assertEnd(rule, occurrenceDay);
  const { weekdays, monthDay } = ruleColumns(rule);
  const start = await db.query<{ from: string }>(
    `select (case when s.frequency = 'weekly' and $2 = 'weekly' and s.weekdays is distinct from $3::smallint[]
              then least($4::date, greatest(date_trunc('week', $4::date)::date,
                                            timezone('America/Sao_Paulo', now())::date))
              else $4::date end)::text as from
       from public.daily_task_series s where s.id = $1`,
    [seriesId, rule.frequency, weekdays, occurrenceDay]);
  const from = start.rows[0]?.from ?? occurrenceDay;
  await db.query(
    `delete from public.daily_tasks
      where series_id = $1 and series_day >= $2::date and row_key = 'planejamento'`,
    [seriesId, from],
  );
  await db.query(
    `update public.daily_task_series
        set title = trim($2), description = $3, color_key = $4, project_id = $5,
            assignee_id = $6, start_time = $7, frequency = $8, weekdays = $9::smallint[],
            month_day = $10, ends_on = $11, reminder_offsets = $13::smallint[],
            reminder_notify_assignee = $14, reminder_groups = $15::text[],
            reminder_confirmed_groups = $16::text[], reminder_personal_user_id = $17,
            assigned_to_team = $18, generated_until = $12::date - 1
      where id = $1`,
    [seriesId, fields.title, fields.description, fields.colorKey, fields.projectId,
     assigneeId, fields.startTime, rule.frequency, weekdays, monthDay, rule.endsOn, from,
     uniqueOffsets(fields.reminderOffsets), fields.reminderNotifyAssignee, fields.reminderGroups,
     fields.reminderConfirmedGroups, fields.reminderPersonalUserId, fields.assignedToTeam ?? false],
  );
}

/** "Esta e as próximas" na remoção: encerra a série antes desta ocorrência. */
export async function endSeriesFrom(db: PoolClient, taskId: string): Promise<void> {
  const { seriesId, from } = await lockOccurrence(db, taskId);
  await db.query(
    `delete from public.daily_tasks
      where id = $1
         or (series_id = $2 and series_day >= $3::date and row_key = 'planejamento')`,
    [taskId, seriesId, from],
  );
  // Sem nenhum dia antes deste, a série inteira deixa de existir.
  await db.query(
    `with ended as (
       update public.daily_task_series set ends_on = $2::date - 1
        where id = $1 and starts_on < $2::date returning id)
     delete from public.daily_task_series
      where id = $1 and not exists (select 1 from ended)`,
    [seriesId, from],
  );
}
