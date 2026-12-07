import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite, type Extension } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ db: null as unknown as PGlite }));
vi.mock('../db/pool', () => {
  const db = { query: async (sql: string, args?: unknown[]) => {
    const result = await state.db.query(sql, args);
    return { ...result, rowCount: result.affectedRows ?? result.rows.length };
  } };
  return { getPool: () => db, withActor: async (_actor: unknown, fn: (client: typeof db) => Promise<unknown>) => fn(db) };
});

import { createSeries, generateOccurrences, updateSeriesFrom } from './dailySeries';
import { withActor } from '../db/pool';

const fields = (title: string) => ({
  title, description: '', colorKey: 'azul', projectId: null, assigneeId: null, startTime: '18:30',
  reminderOffsets: [60, 10], reminderNotifyAssignee: false, reminderPersonalUserId: null as string | null,
  reminderGroups: [] as string[], reminderConfirmedGroups: [] as string[],
});
const days = async (seriesId: string) => (await state.db.query<{ day: string }>(
  'select day::text from public.daily_tasks where series_id = $1 order by day', [seriesId])).rows.map((r) => r.day);

beforeAll(async () => {
  // @ts-ignore -- export map of PGlite is available at runtime.
  const { pgcrypto } = (await import('@electric-sql/pglite/contrib/pgcrypto')) as { pgcrypto: Extension };
  state.db = new PGlite({ extensions: { pgcrypto }, parsers: { 20: (v: string) => Number(v), 1082: (v: string) => v } });
  const dir = resolve(__dirname, '../../migrations');
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) {
    await state.db.exec(readFileSync(resolve(dir, file), 'utf8'));
  }
}, 60_000);

afterAll(async () => { await state.db.close(); });

describe('repetição: "esta e as próximas" trocando o dia da semana', () => {
  it('quinta trocada para segunda no meio da semana gera a segunda daquela semana', async () => {
    // 2027-01-07 é quinta. A partir da quinta 14/01 a reunião vira segunda.
    const id = await withActor(null, (db) => createSeries(db as never, fields('Reunião semanal'),
      { frequency: 'weekly', weekdays: [4], endsOn: null }, '2027-01-07')) as string;
    await generateOccurrences('2027-01-31');
    expect(await days(id)).toEqual(['2027-01-07', '2027-01-14', '2027-01-21', '2027-01-28']);
    const task = await state.db.query<{ id: string }>(
      "select id from public.daily_tasks where series_id = $1 and day = '2027-01-14'", [id]);
    await withActor(null, (db) => updateSeriesFrom(db as never, task.rows[0]!.id, fields('Reunião semanal'),
      { frequency: 'weekly', weekdays: [1], endsOn: null }));
    await generateOccurrences('2027-01-31');
    // Antes da correção a segunda 11/01 ficava de fora (a regra só valia de 14/01).
    expect(await days(id)).toEqual(['2027-01-07', '2027-01-11', '2027-01-18', '2027-01-25']);
  });

  it('segunda, quarta e sexta: a semana da edição já sai com os três dias', async () => {
    const id = await withActor(null, (db) => createSeries(db as never, fields('Alinhamento'),
      { frequency: 'weekly', weekdays: [4], endsOn: null }, '2027-02-04')) as string;
    await generateOccurrences('2027-02-21');
    const task = await state.db.query<{ id: string }>(
      "select id from public.daily_tasks where series_id = $1 and day = '2027-02-11'", [id]);
    await withActor(null, (db) => updateSeriesFrom(db as never, task.rows[0]!.id, fields('Alinhamento'),
      { frequency: 'weekly', weekdays: [1, 3, 5], endsOn: null }));
    await generateOccurrences('2027-02-21');
    expect(await days(id)).toEqual(['2027-02-04', '2027-02-08', '2027-02-10', '2027-02-12',
      '2027-02-15', '2027-02-17', '2027-02-19']);
  });

  it('mudar só o título não mexe nos dias antes da ocorrência editada', async () => {
    const id = await withActor(null, (db) => createSeries(db as never, fields('Daily'),
      { frequency: 'weekly', weekdays: [1, 4], endsOn: null }, '2027-03-01')) as string;
    await generateOccurrences('2027-03-14');
    const task = await state.db.query<{ id: string }>(
      "select id from public.daily_tasks where series_id = $1 and day = '2027-03-11'", [id]);
    await withActor(null, (db) => updateSeriesFrom(db as never, task.rows[0]!.id, fields('Daily v2'),
      { frequency: 'weekly', weekdays: [1, 4], endsOn: null }));
    await generateOccurrences('2027-03-14');
    const titles = await state.db.query<{ day: string; title: string }>(
      'select day::text, title from public.daily_tasks where series_id = $1 order by day', [id]);
    expect(titles.rows).toEqual([
      { day: '2027-03-01', title: 'Daily' }, { day: '2027-03-04', title: 'Daily' },
      { day: '2027-03-08', title: 'Daily' }, { day: '2027-03-11', title: 'Daily v2' },
    ]);
  });
});
