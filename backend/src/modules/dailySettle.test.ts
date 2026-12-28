import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { PGlite, type Extension } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ db: null as unknown as PGlite }));
vi.mock('../db/pool', () => {
  const query = async (sql: string, values?: unknown[]) => {
    const result = await state.db.query(sql, values);
    return { rows: result.rows, rowCount: result.rows.length || result.affectedRows || 0 };
  };
  return {
    getPool: () => ({ query }),
    withActor: async (_id: string | null, run: (db: { query: typeof query }) => Promise<unknown>) => {
      await state.db.exec('begin');
      try { const out = await run({ query }); await state.db.exec('commit'); return out; }
      catch (error) { await state.db.exec('rollback'); throw error; }
    },
  };
});
vi.mock('../auth/middleware', () => ({ staffOnly: {} }));
import { dailyRoutes } from './dailies';
import { doneDay } from './dailySettle';

let app: ReturnType<typeof Fastify>;
let today: string;
/** Dia relativo a hoje (SP), em ISO. */
const at = (offset: number) => new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
const add = async (title: string, day: string, series: string | null = null) => (await state.db.query<{ id: string }>(
  `insert into daily_tasks (title, day, series_id, series_day) values ($1, $2, $3, case when $3::uuid is null then null else $2::date end) returning id`,
  [title, day, series])).rows[0]!.id;
const find = async (id: string) => (await state.db.query<{ day: string; row_key: string }>(
  'select day::text, row_key from daily_tasks where id = $1', [id])).rows[0];
const settle = (payload: object) => app.inject({ method: 'POST', url: '/dailies/settle', payload });
const week = async (start: string, end: string, overdue = false) => (await app.inject({
  method: 'GET', url: `/dailies?start=${start}&end=${end}${overdue ? '&includeOverduePlanning=true' : ''}` })).json();

beforeAll(async () => {
  // @ts-ignore -- export map da contribuição existe em runtime.
  const { pgcrypto } = (await import('@electric-sql/pglite/contrib/pgcrypto')) as { pgcrypto: Extension };
  state.db = new PGlite({ extensions: { pgcrypto }, parsers: { 20: (v: string) => Number(v), 1082: (v: string) => v } });
  const dir = resolve(__dirname, '../../migrations');
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) {
    await state.db.exec(readFileSync(resolve(dir, file), 'utf8'));
  }
  today = (await state.db.query<{ d: string }>("select timezone('America/Sao_Paulo', now())::date::text as d")).rows[0]!.d;
  app = Fastify();
  await app.register(dailyRoutes);
}, 60_000);
beforeEach(async () => { await state.db.exec('truncate daily_tasks, daily_task_series cascade'); });
afterAll(async () => { await app.close(); await state.db.close(); });

describe('rastro do que foi levado adiante', () => {
  it('a semana de origem mostra para onde foi, e o post-it sabe quantas vezes foi adiado', async () => {
    const id = await add('Proposta', at(-14));
    expect((await week(at(-16), at(-10))).carried).toEqual([]);
    expect((await settle({ action: 'reschedule', ids: [id], day: today })).json()).toEqual({ settled: [id] });
    const past = await week(at(-16), at(-10));
    expect(past.tasks).toEqual([]);
    expect(past.carried).toMatchObject([{ task_id: id, from_day: at(-14), day: today, row_key: 'planejamento' }]);
    expect((await week(today, at(6))).tasks[0]).toMatchObject({ id, carry_count: 1 });
  });

  it('replanejar antes da data não é adiamento e voltar para trás desfaz o rastro', async () => {
    const future = await add('Futura', at(2));
    await settle({ action: 'reschedule', ids: [future], day: at(9) });
    const late = await add('Atrasada', at(-3));
    await settle({ action: 'reschedule', ids: [late], day: today });
    await app.inject({ method: 'POST', url: `/dailies/${late}/move`, payload: { day: at(-3), rowKey: 'planejamento' } });
    expect((await state.db.query('select 1 from daily_task_carries')).rows).toEqual([]);
  });
});

describe('decisão sobre pendências', () => {
  it('avulsa feita entra em hoje; repetição atrasada fica no próprio dia', async () => {
    const series = (await state.db.query<{ id: string }>(
      `insert into daily_task_series (title, frequency, weekdays, starts_on, generated_until)
       values ('Stories', 'weekly', '{1}', $1, $2) returning id`, [at(-30), at(400)])).rows[0]!.id;
    const single = await add('Avulsa', at(-5));
    const repeated = await add('Stories', at(-7), series);
    await settle({ action: 'done', ids: [single, repeated] });
    expect(await find(single)).toEqual({ day: today, row_key: 'execucao' });
    expect(await find(repeated)).toEqual({ day: at(-7), row_key: 'execucao' });
    expect(doneDay({ id: 'x', day: at(3), series_id: series }, today)).toBe(today);
  });

  it('ignora o que já foi feito, descarta em lote e recusa remarcar para o passado', async () => {
    const id = await add('Um', at(-1));
    await settle({ action: 'done', ids: [id] });
    expect((await settle({ action: 'discard', ids: [id] })).json()).toEqual({ settled: [] });
    expect(await find(id)).toBeDefined();
    const other = await add('Dois', at(-1));
    expect((await settle({ action: 'reschedule', ids: [other], day: at(-1) })).statusCode).toBe(400);
    expect((await settle({ action: 'reschedule', ids: [other] })).statusCode).toBe(400);
    await settle({ action: 'discard', ids: [other] });
    expect(await find(other)).toBeUndefined();
  });

  it('só traz pendências antigas quando a semana atual pede', async () => {
    const id = await add('Antiga', at(-20));
    expect((await week(today, at(6))).tasks).toEqual([]);
    expect((await week(today, at(6), true)).tasks).toMatchObject([{ id, day: at(-20) }]);
  });
});
