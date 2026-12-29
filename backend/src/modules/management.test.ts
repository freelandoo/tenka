import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { PGlite, type Extension } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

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
      await state.db.query("select set_config('app.user_id',$1,true)", [_id]);
      try { const out = await run({ query }); await state.db.exec('commit'); return out; }
      catch (error) { await state.db.exec('rollback'); throw error; }
    },
  };
});
const session = vi.hoisted(() => ({ user: '', client: '' }));
vi.mock('../auth/middleware', () => {
  const auth = { preHandler: async (req: { userId: string; profile: unknown }) => {
    req.userId = session.user;
    req.profile = { client_id: session.client };
  } };
  return { adminOnly: auth, clientOnly: auth };
});
import { managementRoutes } from './management';

const post = (url: string, payload: object) => app.inject({ method: 'POST', url, payload });
const account = async (name: string) => (await state.db.query<{ id: string }>(
  'insert into clients(name) values ($1) returning id', [name])).rows[0]!.id;

let app: ReturnType<typeof Fastify>;
beforeAll(async () => {
  // @ts-ignore -- caminho de extensão disponível no runtime de teste.
  const { pgcrypto } = (await import('@electric-sql/pglite/contrib/pgcrypto')) as { pgcrypto: Extension };
  state.db = new PGlite({ extensions: { pgcrypto }, parsers: {
    20: (value: string) => Number(value), 1082: (value: string) => value,
  } });
  const dir = resolve(__dirname, '../../migrations');
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) {
    await state.db.exec(readFileSync(resolve(dir, file), 'utf8'));
  }
  app = Fastify();
  await app.register(managementRoutes);
  session.user = (await state.db.query<{ id: string }>(
    "insert into users(email) values ('admin@example.test') returning id")).rows[0]!.id;
  await state.db.query("update profiles set role='admin' where id=$1", [session.user]);
}, 60_000);
afterAll(async () => { await app.close(); await state.db.close(); });

it('exige aceite, registra uma venda e devolve o mesmo projeto e diária ao repetir', async () => {
  const lead = (await state.db.query<{ id: string }>(
    "insert into site_leads(name,source,status) values ('Teste','site','proposta') returning id")).rows[0]!.id;
  const url = '/admin/leads/' + lead + '/convert';
  const payload = { name: 'Projeto QA', newClientName: 'Conta QA', clientId: null, ownerId: session.user,
    task: 'Briefing', taskDay: '2027-01-01', dueDate: '2027-01-12', valueCents: 23000, accepted: true };
  expect((await post(url, { ...payload, accepted: false })).statusCode).toBe(400);
  expect((await post(url, { ...payload, taskDay: '2027-01-13' })).statusCode).toBe(400);
  const first = await post(url, payload);
  expect(first.statusCode, first.body).toBe(201);
  const retry = await post(url, payload);
  expect(retry.json()).toEqual({ ...first.json(), reused: true });
  const result = await state.db.query(
    `select p.value_cents, d.title, l.status, p.subscription_active from site_leads l
      join projects p on p.id=l.converted_project_id join daily_tasks d on d.id=l.first_daily_id
      where d.project_id=p.id and l.id=$1`, [lead]);
  expect(result.rows).toEqual([{ value_cents: 23000, title: 'Briefing', status: 'venda', subscription_active: false }]);
});

it('preserva a versão, isola contas, exige comentário e recusa decisões repetidas', async () => {
  const clientId = await account('Conta A');
  const other = await account('Conta B');
  const project = (await state.db.query<{ id: string }>(
    "insert into projects(name,client_id,due_date) values ('Marca',$1,current_date) returning id", [clientId])).rows[0]!.id;
  const url = '/admin/projects/' + project + '/reviews';
  const data = { title: 'Marca', description: 'Confira o símbolo', clientId, previousVersion: 0, link: '' };
  expect((await post(url, { ...data, link: 'http://example.test' })).statusCode).toBe(400);
  expect((await post(url, { ...data, clientId: other })).statusCode).toBe(409);
  const release = await post(url, data);
  expect(release.statusCode, release.body).toBe(201);
  expect((await post(url, data)).statusCode).toBe(409);
  const decision = '/me/reviews/' + release.json().id + '/decision';
  const requested = { decision: 'changes', feedback: 'Aumentar o texto' };
  session.client = other;
  expect((await app.inject('/me/reviews')).json().reviews).toHaveLength(0);
  expect((await post(decision, requested)).statusCode).toBe(409);
  session.client = clientId;
  expect((await post(decision, { ...requested, feedback: ' ' })).statusCode).toBe(400);
  expect((await post(decision, requested)).statusCode).toBe(200);
  expect((await post(decision, requested)).statusCode).toBe(409);
  const next = await post(url, { ...data, previousVersion: 1 });
  expect(next.json().version).toBe(2);
  expect((await post('/me/reviews/' + next.json().id + '/decision', { decision: 'approved', feedback: '' })).statusCode).toBe(200);
  expect((await app.inject('/me/reviews')).json().reviews.map((r: {decision: string}) => r.decision)).toEqual(['approved','changes']);
  await state.db.query('update projects set client_id=$2 where id=$1', [project, other]);
  session.client = other;
  expect((await app.inject('/me/reviews')).json().reviews).toHaveLength(0);
});
