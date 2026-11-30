import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { PGlite, type Extension } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ db: null as unknown as PGlite }));
vi.mock('../db/pool', () => {
  const db = { query: async (sql: string, args?: unknown[]) => {
    const result = await state.db.query(sql, args);
    return { ...result, rowCount: result.affectedRows ?? result.rows.length };
  } };
  return { getPool: () => db,
    withActor: async (_actor: unknown, fn: (client: typeof db) => Promise<unknown>) => fn(db) };
});
vi.mock('../auth/middleware', () => ({ adminOnly: {}, staffOnly: {} }));
vi.mock('../env', () => ({ hasAsaas: false }));

import { projectRoutes } from './projects';

let app: ReturnType<typeof Fastify>;

beforeAll(async () => {
  // @ts-ignore -- export map of PGlite is available at runtime.
  const { pgcrypto } = (await import('@electric-sql/pglite/contrib/pgcrypto')) as { pgcrypto: Extension };
  state.db = new PGlite({ extensions: { pgcrypto }, parsers: { 20: (v: string) => Number(v), 1082: (v: string) => v } });
  const dir = resolve(__dirname, '../../migrations');
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) {
    await state.db.exec(readFileSync(resolve(dir, file), 'utf8'));
  }
  // create_project() confere no banco que quem cria é administrador.
  const admin = await state.db.query<{ id: string }>(
    `insert into users (email, password_hash) values ('admin@example.com', null) returning id`);
  await state.db.query(`update profiles set role = 'admin' where id = $1`, [admin.rows[0]!.id]);
  await state.db.query(`select set_config('app.user_id', $1, false)`, [admin.rows[0]!.id]);
  app = Fastify();
  await app.register(projectRoutes);
}, 60_000);

afterAll(async () => { await app.close(); await state.db.close(); });

describe('criação de projeto com cliente novo', () => {
  it('reaproveita o cliente que já tem o mesmo CPF em vez de duplicar', async () => {
    const existing = await state.db.query<{ id: string }>(
      `insert into clients(name, cpf_cnpj) values ('Rodrigo', '529.982.247-25') returning id`);
    const created = await app.inject({ method: 'POST', url: '/projects', payload: {
      name: 'Site', valueCents: 40000, dueDate: '2099-01-01', colorKey: 'amarelo',
      clientName: 'Rodrigo', clientCpfCnpj: '52998224725', clientId: null } });
    expect(created.statusCode, created.body).toBeLessThan(300);
    const clients = await state.db.query<{ total: number }>("select count(*)::int as total from clients where regexp_replace(cpf_cnpj, '[^0-9]', '', 'g') = '52998224725'");
    expect(clients.rows[0]!.total).toBe(1);
    const project = await state.db.query<{ client_id: string }>("select client_id from projects where name = 'Site'");
    expect(project.rows[0]!.client_id).toBe(existing.rows[0]!.id);
  });
});
