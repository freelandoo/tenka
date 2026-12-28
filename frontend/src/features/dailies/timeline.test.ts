import { describe, expect, it } from 'vitest';
import type { DailyTaskRow } from '../../lib/supabase/database.types';
import { dayLabel, dayWidth, doneDay, groupOverdue, isMine, isOverdue, isReviewTime, nextMonday, reminderMissed, summarize, weekPhase } from './timeline';

const TODAY = '2026-12-30'; // quarta, semana de 28/12 a 03/01
const WEEK = { start: '2026-12-28', end: '2027-01-03' };
const task = (id: string, day: string, extra: Partial<DailyTaskRow> = {}) =>
  ({ id, day, row_key: 'planejamento', position: 0, series_id: null, ...extra }) as DailyTaskRow;

describe('linha do tempo das diárias', () => {
  it('revisão vai de sexta a domingo e empurra para a segunda seguinte', () => {
    const week = ['2026-12-28', '2026-12-29', TODAY, '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'];
    expect(week.map(isReviewTime)).toEqual([false, false, false, false, true, true, true]);
    expect(new Set(week.map(nextMonday))).toEqual(new Set(['2027-01-04']));
  });

  it('hoje ganha largura mesmo vazio; só fim de semana vazio encolhe', () => {
    const plain = dayWidth({ isToday: false, isWeekend: false, isEmpty: true });
    expect(dayWidth({ isToday: false, isWeekend: true, isEmpty: false })).toBe(plain);
    expect(dayWidth({ isToday: false, isWeekend: true, isEmpty: true })).not.toBe(plain);
    expect(dayWidth({ isToday: true, isWeekend: true, isEmpty: true })).toBe('minmax(0, 1.4fr)');
  });

  it('separa semana passada, atual (nas duas pontas) e futura', () => {
    expect(weekPhase({ start: '2026-12-21', end: '2026-12-27' }, TODAY)).toBe('past');
    expect(weekPhase(WEEK, WEEK.start)).toBe('current');
    expect(weekPhase(WEEK, WEEK.end)).toBe('current');
    expect(weekPhase({ start: '2027-01-04', end: '2027-01-10' }, TODAY)).toBe('future');
  });

  it('atrasada = planejada em dia que já passou, mesmo dentro da semana atual', () => {
    expect(isOverdue(task('a', '2026-12-29'), TODAY)).toBe(true);
    expect(isOverdue(task('a', TODAY), TODAY)).toBe(false);
    expect(isOverdue(task('a', '2026-12-29', { row_key: 'execucao' }), TODAY)).toBe(false);
  });

  it('resume só o que está dentro da semana', () => {
    expect(summarize([
      task('a', '2026-12-29'), task('b', TODAY), task('c', '2026-12-28', { row_key: 'execucao' }),
      task('fora', '2026-12-16'),
    ], WEEK, TODAY)).toEqual({ total: 3, done: 1, open: 2, late: 1 });
  });

  it('agrupa a repetição sem registro num item só, da mais antiga para a mais nova', () => {
    const groups = groupOverdue([
      task('s2', '2026-12-17', { series_id: 's' }), task('x', '2026-12-16'), task('s1', '2026-12-15', { series_id: 's' }),
    ]);
    expect(groups.map((g) => g.tasks.map((t) => t.id))).toEqual([['s1', 's2'], ['x']]);
  });

  it('feito: avulsa em hoje, repetição atrasada no próprio dia', () => {
    expect(doneDay(task('a', '2026-12-16'), TODAY)).toBe(TODAY);
    expect(doneDay(task('a', '2026-12-16', { series_id: 's' }), TODAY)).toBe('2026-12-16');
    expect(doneDay(task('a', '2027-01-02', { series_id: 's' }), TODAY)).toBe(TODAY);
  });

  it('avisa quando o lembrete não tem mais como sair hoje', () => {
    const at = { start_time: '14:00:00', reminder_offsets: [60, 10] };
    expect(reminderMissed(at, TODAY, TODAY, new Date(2026, 11, 30, 13, 30))).toBe(false);
    expect(reminderMissed(at, TODAY, TODAY, new Date(2026, 11, 30, 13, 51))).toBe(true);
    expect(reminderMissed(at, '2026-12-31', TODAY, new Date(2026, 11, 30, 20, 0))).toBe(false);
    expect(reminderMissed({ start_time: '14:00:00', reminder_offsets: [] }, TODAY, TODAY, new Date(2026, 11, 30, 20))).toBe(false);
  });

  it('"Minhas" inclui a equipe; rótulo do dia não escorrega de fuso', () => {
    expect(isMine({ assignee_id: null, assigned_to_team: true }, null)).toBe(true);
    expect(isMine({ assignee_id: null, assigned_to_team: false }, null)).toBe(false);
    expect(dayLabel('2026-12-16')).toBe('qua 16/12');
  });
});
