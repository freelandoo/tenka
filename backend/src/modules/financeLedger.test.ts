import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { PGlite, type Extension } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ db: null as unknown as PGlite }));
vi.mock('../db/pool', () => ({ getPool: () => state.db,
  withActor: async (_actor: unknown, fn: (db: PGlite) => Promise<unknown>) => fn(state.db) }));
vi.mock('../auth/middleware', () => ({
  adminOnly: {},
  clientOnly: { preHandler: async (req: { profile?: unknown }) => {
    req.profile = { client_id: '3a8c701f-73f4-448c-87aa-981007a35f51' };
  } },
}));
import { portalRoutes } from './portal';
import { financeLedgerRoutes } from './financeLedger';
import { storeAdminRoutes } from './storeAdmin';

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
  await app.register(financeLedgerRoutes);
  await app.register(portalRoutes);
  await app.register(storeAdminRoutes);
}, 60_000);
afterAll(async () => { await app.close(); await state.db.close(); });

describe('fatos financeiros consolidados', () => {
  it('soma cada fonte uma vez, preserva arquivados e mantém método antigo desconhecido', async () => {
    await state.db.exec('delete from cost_occurrence_exceptions; delete from costs;');
    const client = await state.db.query<{ id: string }>(
      "insert into clients(name,email) values ('Cliente Etapa 3','etapa3@example.com') returning id");
    const clientId = client.rows[0]!.id;
    const project = await state.db.query<{ id: string }>(
      `insert into projects(name,due_date,client_id,value_cents,archived_at)
        values ('Site etapa 3','2026-11-10',$1,10000,now()) returning id`, [clientId]);
    const projectId = project.rows[0]!.id;
    await state.db.query(
      `insert into project_payments(project_id,name,description,amount_cents,status,position,due_date,paid_at)
        values ($1,'Etapa','Projeto entregue',10000,'paid',1,'2026-11-10','2026-11-11T10:00:00Z')`, [projectId]);
    await state.db.query(
      `insert into subscription_payments(project_id,competence,amount_cents,status,source,due_date,paid_at)
        values ($1,'2026-11-01',3000,'received','manual','2026-11-15','2026-11-16T10:00:00Z')`, [projectId]);
    const order = await state.db.query<{ id: string }>(
      `insert into store_orders(status,customer_name,customer_email,items,total_cents)
        values ('pending','Cliente Etapa 3','etapa3@example.com','[]',5000) returning id`);
    const charge = await state.db.query<{ id: string }>(
      `insert into store_charges(order_id,kind,status,amount_cents,description)
        values ($1,'payment','paid',5000,'Produto da Loja') returning id`, [order.rows[0]!.id]);
    await state.db.query(
      `insert into store_charge_payments(charge_id,provider_payment_id,status,amount_cents,approved_at,payment_type_id)
        values ($1,'mp-stage3-1','approved',5000,'2026-12-01T01:30:00Z','credit_card')`, [charge.rows[0]!.id]);
    await state.db.query(
      `insert into costs(description,amount_cents,kind,incurred_on)
        values ('Custo etapa 3',1000,'unico','2026-11-05')`);

    const response = await app.inject({ url: '/admin/finance/ledger?month=2026-11' });
    expect(response.statusCode, response.body).toBe(200);
    const body = response.json() as { total: number; rows: Array<Record<string, unknown>>;
      summary: Record<string, number> };
    expect(body.total).toBe(3);
    expect(body.rows.map((row) => row.origin).sort()).toEqual(['project', 'store', 'subscription']);
    expect(body.rows.find((row) => row.origin === 'store')).toMatchObject({
      provider: 'mercadopago', method: 'CREDIT_CARD', archived_at: null,
      client_id: clientId,
    });
    expect(body.rows.find((row) => row.origin === 'project')?.archived_at).not.toBeNull();
    expect(body.rows.find((row) => row.origin === 'subscription')?.method).toBeNull();
    expect(body.summary).toMatchObject({ received_cents: 18000, store_received_cents: 5000,
      cost_cents: 1000 });
    const filtered = await app.inject({ url: '/admin/finance/ledger?month=2026-11&origin=store&client=Etapa' });
    expect(filtered.json().total).toBe(1);
    const december = await app.inject({ url: '/admin/finance/ledger?month=2026-12&origin=store&client=Etapa' });
    expect(december.json().total).toBe(0);
    await state.db.query(
      `update project_payments set net_amount_cents = 9000, refunded_amount_cents = 1000
        where project_id = $1`, [projectId]);
    const partial = await app.inject({ url: '/admin/finance/ledger?month=2026-11' });
    expect(partial.json().summary.received_cents).toBe(17000);
  });
});

describe('vínculo operacional da Loja', () => {
  it('exige projeto do mesmo cliente e impede uma mensalidade concorrente', async () => {
    const buyer = await state.db.query<{ id: string }>(
      "insert into clients(name,email) values ('Comprador','comprador-stage3@example.com') returning id");
    const other = await state.db.query<{ id: string }>(
      "insert into clients(name,email) values ('Outro','outro-stage3@example.com') returning id");
    const project = await state.db.query<{ id: string }>(
      "insert into projects(name,due_date,client_id) values ('Projeto do comprador','2026-12-10',$1) returning id",
      [buyer.rows[0]!.id]);
    const wrongProject = await state.db.query<{ id: string }>(
      "insert into projects(name,due_date,client_id) values ('Outro projeto','2026-12-10',$1) returning id",
      [other.rows[0]!.id]);
    const order = await state.db.query<{ id: string }>(
      `insert into store_orders(status,customer_name,customer_email,items,total_cents)
        values ('pending','Comprador','comprador-stage3@example.com','[]',6000) returning id`);
    const charge = await state.db.query<{ id: string }>(
      `insert into store_charges(order_id,kind,status,amount_cents,interval_months,
        description,product_slug,subscription_status)
        values ($1,'subscription','paid',6000,1,'Hospedagem','hospedagem','authorized') returning id`,
      [order.rows[0]!.id]);
    const path = `/admin/store/subscriptions/${charge.rows[0]!.id}/project`;
    const mismatch = await app.inject({ method: 'POST', url: path,
      payload: { projectId: wrongProject.rows[0]!.id } });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json().error).toBe('project-mismatch');
    await state.db.query(
      `insert into project_subscriptions(project_id,amount_cents,due_day,next_due_date,
        status,external_reference,service_name)
        values ($1,6000,10,'2026-12-10','active',$2,'Hospedagem')`,
      [project.rows[0]!.id, `project-subscription:${project.rows[0]!.id}`]);
    const conflict = await app.inject({ method: 'POST', url: path,
      payload: { projectId: project.rows[0]!.id } });
    expect(conflict.json().error).toBe('finance-active');
    await state.db.query("update project_subscriptions set status = 'inactive' where project_id = $1",
      [project.rows[0]!.id]);
    const linked = await app.inject({ method: 'POST', url: path,
      payload: { projectId: project.rows[0]!.id } });
    expect(linked.statusCode, linked.body).toBe(200);
    const list = await app.inject({ url: '/admin/store/subscriptions' });
    expect(list.json().subscriptions).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: charge.rows[0]!.id, project_id: project.rows[0]!.id }),
    ]));
    const repeatedOrder = await state.db.query<{ id: string }>(
      `insert into store_orders(status,customer_name,customer_email,items,total_cents)
        values ('pending','Comprador','comprador-stage3@example.com','[]',6000) returning id`);
    const repeated = await state.db.query<{ id: string }>(
      `insert into store_charges(order_id,kind,status,amount_cents,interval_months,
        description,product_slug,subscription_status)
        values ($1,'subscription','paid',6000,1,'Hospedagem','hospedagem','authorized') returning id`,
      [repeatedOrder.rows[0]!.id]);
    const duplicate = await app.inject({ method: 'POST',
      url: `/admin/store/subscriptions/${repeated.rows[0]!.id}/project`,
      payload: { projectId: project.rows[0]!.id } });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error).toBe('produto-ja-vinculado-ao-projeto');
  });
});

it('separa pendências do histórico confirmado e da contagem de projetos em produção', async () => {
  const clientId = '3a8c701f-73f4-448c-87aa-981007a35f51';
  await state.db.query("insert into clients(id,name) values ($1,'Portal QA')", [clientId]);
  const project = await state.db.query<{ id: string }>(
    "insert into projects(name,due_date,status,client_id) values ('Marca',current_date,'finalizado',$1) returning id",
    [clientId]);
  await state.db.query(
    `insert into subscription_payments(project_id,competence,amount_cents,status,source,due_date,paid_at)
     select $1, month_start, 10000, status, 'manual', month_start,
            case when status = 'received' then month_start end
     from (values (0,'pending'),(1,'received'),(2,'overdue'),(3,'refunded')) as v(n,status),
     lateral (select (date_trunc('month',now() at time zone 'America/Sao_Paulo') - n*interval '1 month')::date month_start) d`,
    [project.rows[0]!.id]);
  const client = await app.inject({ url: '/me/client' });
  expect(client.json().client).toMatchObject({ active_projects: 0, finished_projects: 1 });
  const payments = await app.inject({ url: '/me/payments' });
  expect(payments.json().payments).toEqual([expect.objectContaining({
    project_id: project.rows[0]!.id, paid_at: expect.any(String),
  })]);
  const ledger = await app.inject({ url: '/admin/finance/ledger?status=receivable&client=Portal%20QA' });
  expect(ledger.statusCode, ledger.body).toBe(200);
  expect(ledger.json().rows).toEqual([expect.objectContaining({ status: 'pending', amount_cents: 10000 })]);
});
