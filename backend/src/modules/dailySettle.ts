import type { PoolClient } from 'pg';
import { z } from 'zod';
import { isoDay } from './dailySeries';

// Decisão sobre post-its em Planejamento: feito, remarcar ou descartar.
// Vale para um ou vários (repetição sem registro), sempre numa transação só.

const ids = z.array(z.string().uuid()).min(1).max(200);

export const settleSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('done'), ids }),
  z.object({ action: z.literal('reschedule'), ids, day: isoDay }),
  z.object({ action: z.literal('discard'), ids }),
]);

export type SettleInput = z.infer<typeof settleSchema>;

export interface PlannedTask { id: string; day: string; series_id: string | null }

/**
 * Em que dia o "feito" fica registrado. Avulso: hoje, que é quando aconteceu
 * de fato. Repetido e atrasado: no próprio dia, porque cada ocorrência é o
 * registro daquele dia e juntar todas em hoje falsearia a semana.
 */
export function doneDay(task: PlannedTask, today: string): string {
  return task.series_id && task.day < today ? task.day : today;
}

/** Devolve os ids resolvidos; quem já saiu de Planejamento é ignorado. */
export async function settleTasks(db: PoolClient, input: SettleInput): Promise<string[]> {
  const today = (await db.query<{ today: string }>(
    "select timezone('America/Sao_Paulo', now())::date::text as today")).rows[0]!.today;
  if (input.action === 'reschedule' && input.day < today) {
    throw new Error('Escolha hoje ou uma data futura.');
  }
  const { rows } = await db.query<PlannedTask>(
    `select id, day::text as day, series_id from public.daily_tasks
      where id = any($1::uuid[]) and row_key = 'planejamento'
      order by day, position, id for update`, [input.ids]);

  if (input.action === 'discard') {
    await db.query('delete from public.daily_tasks where id = any($1::uuid[])', [rows.map((r) => r.id)]);
  } else {
    for (const task of rows) {
      const day = input.action === 'reschedule' ? input.day : doneDay(task, today);
      const row = input.action === 'reschedule' ? 'planejamento' : 'execucao';
      await db.query('select public.move_daily_task($1, $2, $3, 2147483647)', [task.id, day, row]);
    }
  }
  return rows.map((r) => r.id);
}
