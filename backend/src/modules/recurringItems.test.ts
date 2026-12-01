import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify, { type FastifyRequest } from 'fastify';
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
vi.mock('../auth/middleware', () => ({ adminOnly: {} }));

import { recurringItemRoutes } from './recurringItems';
import { scheduleMonthlyCharge } from '../finance/monthlyScheduler';

let app: ReturnType<typeof Fastify>;
let projectId: string;

beforeAll(async () => {
  // @ts-ignore -- export map of PGlite is available at runtime.
  const { pgcrypto } = (await import('@electric-sql/pglite/contrib/pgcrypto')) as { pgcrypto: Extension };
  state.db = new PGlite({ extensions: { pgcrypto }, parsers: { 20: (v: string) => Number(v), 1082: (v: string) => v } });
  const dir = resolve(__dirname, '../../migrations');
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) {
    await state.db.exec(readFileSync(resolve(dir, file), 'utf8'));
  }
  const admin = await state.db.query<{ id: string }>(`insert into users (email, password_hash) values ('a@example.com', null) returning id`);
  app = Fastify();
  app.addHook('preHandler', async (req: FastifyRequest) => { req.userId = admin.rows[0]!.id; });
  await app.register(recurringItemRoutes);
  const client = await state.db.query<{ id: string }>(`insert into clients(name, cpf_cnpj) values ('Cliente', '52998224725') returning id`);
  const project = await state.db.query<{ id: string }>(
    `insert into projects(name,due_date,client_id,value_cents,monthly_fee_cents) values ('Site','2099-01-01',$1,1000,10000) returning id`,
    [client.rows[0]!.id]);
  projectId = project.rows[0]!.id;
  await state.db.query(`insert into project_subscriptions (project_id, amount_cents, due_day, next_due_date, status,
      app_managed, hosting_status, service_name, frequency, external_reference)
    values ($1, 10000, 10, current_date, 'inactive', true, 'legacy', 'Hospedagem', 'monthly', $2)`,
  [projectId, `project-subscription:${projectId}`]);
  await state.db.query(`insert into client_services (project_id, name, amount_cents, frequency, billing_type, due_day,
      next_due_date, status, tracking_only) values ($1, 'Domínio', 8000, 'annual', 'PIX', 10, current_date, 'active', true)`, [projectId]);
}, 60_000);

afterAll(async () => { await app.close(); await state.db.close(); });

describe('ativar mensalidade item a item, só acompanhamento', () => {
  it('ativa sem cobrança automática: o agendador ignora mensalidade e serviço só acompanhados', async () => {
    const res = await app.inject({ method: 'POST', url: `/projects/${projectId}/subscription/tracking`, payload: { active: true } });
    expect(res.statusCode, res.body).toBe(200);
    const sub = await state.db.query<{ status: string; tracking_only: boolean; first_due_date: string | null }>(
      'select status, tracking_only, first_due_date::text from project_subscriptions where project_id = $1', [projectId]);
    expect(sub.rows[0]).toMatchObject({ status: 'active', tracking_only: true });
    expect(sub.rows[0]!.first_due_date).not.toBeNull();
    // Vence em até 7 dias: o link do mês já sai, com as cobranças lançadas nele (envio manual).
    const count = async () => (await state.db.query<{ total: number }>(
      'select count(*)::int as total from subscription_payments where project_id = $1', [projectId])).rows[0]!.total;
    const link = await state.db.query<{ auto: boolean }>(
      `select l.auto from finance_client_links l join projects p on p.client_id = l.client_id where p.id = $1`, [projectId]);
    expect(link.rows).toEqual([{ auto: true }]);
    const before = await count();
    // Pode haver outros clientes de exemplo; o que importa é o agendador não lançar nada para este projeto.
    while (await scheduleMonthlyCharge()) { /* drena */ }
    expect(await count()).toBe(before);
  });

  it('link aberto aparece ao lado do item, e o ícone devolve o mesmo link sem duplicar', async () => {
    const list = await app.inject({ method: 'GET', url: '/projects/monthly-links' });
    const mine = list.json().links.filter((l: { project_id: string }) => l.project_id === projectId);
    expect(mine).toHaveLength(1);
    expect(mine[0].url).toMatch(/\/pagar\//);
    const again = await app.inject({ method: 'POST', url: `/projects/${projectId}/monthly-link` });
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json().link.id).toBe(mine[0].id);
  });

  it('mensalidade cobrada pelo provedor segue pela gestão própria', async () => {
    await state.db.query(`update project_subscriptions set asaas_subscription_id = 'sub_x' where project_id = $1`, [projectId]);
    const res = await app.inject({ method: 'POST', url: `/projects/${projectId}/subscription/tracking`, payload: { active: false } });
    expect(res.json().error).toBe('mensalidade-gerenciada');
  });
});
