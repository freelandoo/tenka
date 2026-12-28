import type { DailyTaskRow } from '../../lib/supabase/database.types';
import { formatDayShort, parseISODate, type DailyWeek } from './weeks';

/**
 * Regras de tempo das Diárias. Uma definição só de "atrasada", igual à do
 * relatório do WhatsApp (backend/src/reminders/sections): em Planejamento com
 * o dia já passado — inclusive os dias anteriores da própria semana.
 */

export type WeekPhase = 'past' | 'current' | 'future';

export function weekPhase(week: Pick<DailyWeek, 'start' | 'end'>, today: string): WeekPhase {
  if (week.end < today) return 'past';
  return week.start > today ? 'future' : 'current';
}

type Placed = Pick<DailyTaskRow, 'day' | 'row_key'>;
type Owned = Pick<DailyTaskRow, 'assignee_id' | 'assigned_to_team'>;

export function isOverdue(task: Placed, today: string): boolean {
  return task.row_key === 'planejamento' && task.day < today;
}

/** O filtro "Minhas" inclui o que é da equipe toda. */
export function isMine(task: Owned, userId: string | null): boolean {
  return task.assigned_to_team || (userId !== null && task.assignee_id === userId);
}

export interface WeekSummary { total: number; done: number; open: number; late: number }

export function summarize(tasks: Iterable<Placed>, week: Pick<DailyWeek, 'start' | 'end'>, today: string): WeekSummary {
  const sum: WeekSummary = { total: 0, done: 0, open: 0, late: 0 };
  for (const task of tasks) {
    if (task.day < week.start || task.day > week.end) continue;
    sum.total += 1;
    if (task.row_key === 'execucao') sum.done += 1;
    else sum.open += 1;
    if (isOverdue(task, today)) sum.late += 1;
  }
  return sum;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((parseISODate(to).getTime() - parseISODate(from).getTime()) / 86_400_000);
}

const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/** "qua 16/12" */
export function dayLabel(iso: string): string {
  return `${WEEKDAYS[parseISODate(iso).getUTCDay()]} ${formatDayShort(iso)}`;
}

export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** Hoje ganha espaço; fim de semana sem nada encolhe. Assim a semana cabe sem rolar de lado. */
export function dayWidth({ isToday, isWeekend, isEmpty }: { isToday: boolean; isWeekend: boolean; isEmpty: boolean }): string {
  if (isToday) return 'minmax(0, 1.4fr)';
  return isWeekend && isEmpty ? 'minmax(0, 0.62fr)' : 'minmax(0, 1fr)';
}

/** De sexta a domingo a semana atual pede revisão do que ficou para trás. */
export function isReviewTime(today: string): boolean {
  return [5, 6, 0].includes(parseISODate(today).getUTCDay());
}

export function nextMonday(today: string): string {
  const date = parseISODate(today);
  date.setUTCDate(date.getUTCDate() + ((8 - date.getUTCDay()) % 7 || 7));
  return date.toISOString().slice(0, 10);
}

export interface OverdueGroup {
  key: string;
  /** Da mais antiga para a mais recente. */
  tasks: DailyTaskRow[];
}

/**
 * Pendências da mais antiga para a mais nova. Ocorrências da mesma repetição
 * viram um item só: cinco dias sem registro não são cinco assuntos.
 */
export function groupOverdue(tasks: DailyTaskRow[]): OverdueGroup[] {
  const groups = new Map<string, DailyTaskRow[]>();
  for (const task of [...tasks].sort((a, b) => a.day.localeCompare(b.day) || a.position - b.position)) {
    const key = task.series_id ?? task.id;
    groups.set(key, [...(groups.get(key) ?? []), task]);
  }
  return [...groups].map(([key, list]) => ({ key, tasks: list }));
}

/** Dia em que o servidor registra o "feito" (espelha `doneDay` do backend). */
export function doneDay(task: Pick<DailyTaskRow, 'day' | 'series_id'>, today: string): string {
  return task.series_id && task.day < today ? task.day : today;
}

/** true quando o post-it tem aviso, mas todos os horários dele já passaram hoje. */
export function reminderMissed(
  task: Pick<DailyTaskRow, 'start_time' | 'reminder_offsets'>,
  day: string,
  today: string,
  now: Date = new Date(),
): boolean {
  if (day !== today || !task.start_time || !task.reminder_offsets?.length) return false;
  const [hours, minutes] = task.start_time.split(':').map(Number);
  const lastNotice = hours * 60 + minutes - Math.min(...task.reminder_offsets);
  return lastNotice < now.getHours() * 60 + now.getMinutes();
}
