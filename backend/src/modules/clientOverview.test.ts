import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { PGlite, type Extension } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ db: null as unknown as PGlite }));
vi.mock('../db/pool', () => ({ getPool: () => state.db,
  withActor: async (_actor: unknown, fn: (db: PGlite) => Promise<unknown>) => fn(state.db) }));
vi.mock('../auth/middleware', () => ({ adminOnly: {} }));
import { clientOverviewRoutes } from './clientOverview';

let app: ReturnType<typeof Fastify>;
const one = async (sql: string, values: unknown[] = []) =>
  (await state.db.query<{ id: string }>(sql + ' returning id', values)).rows[0]!.id;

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
  await app.register(clientOverviewRoutes);
}, 60_000);
afterAll(async () => { await app.close(); await state.db.close(); });

async function seed(name: string, email: string, phone: string) {
  const client = await one('insert into clients(name,email,phone) values ($1,$2,$3)', [name, email, phone]);
  const project = await one(
    `insert into projects(name,due_date,client_id,value_cents,client_name,client_phone)
      values ($1,current_date + 10,$2,10000,$3,$4)`, ['Site ' + name, client, name, phone]);
  await state.db.query(
    `insert into project_payments(project_id,name,amount_cents,status,position,due_date,paid_at) values
      ($1,'Entrada',4000,'paid',1,current_date - 40, now() - interval '41 days'),
      ($1,'Vencida',3000,'pending',2,current_date - 5, null),
      ($1,'Futura',2000,'pending',3,current_date + 20, null)`, [project]);
  await one("insert into daily_tasks(title,day,project_id) values ($1,current_date,$2)", ['Diária ' + name, project]);
  return { client, project };
}

it('cruza os dados do cliente sem trazer os de outro', async () => {
  const ana = await seed('Ana', 'ana@example.com', '(11) 98888-0001');
  await seed('Bruno', 'bruno@example.com', '(11) 97777-0002');
  const instance = await one("insert into wa_instances(evolution_instance) values ('teste')");
  const talk = (jid: string, phone: string, project: string | null) => one(
    `insert into wa_conversations(instance_id,remote_jid,phone,push_name,project_id) values ($1,$2,$3,$2,$4)`,
    [instance, jid, phone, project]);
  await talk('da-ana', '5511988880001', null);
  await talk('do-bruno', '5511977770002', null);
  await one("insert into site_leads(source,name,email,message) values ('contato','Ana','ANA@example.com','Quero um site')");
  // Compra só com o e-mail (antes do vínculo) e assinatura em dia.
  const order = await one(`insert into store_orders(status,customer_name,customer_email,items,total_cents)
    values ('paid','Ana','Ana@example.com','[]',5000)`);
  const charge = await one(`insert into store_charges(order_id,kind,interval_months,status,subscription_status,amount_cents,description)
    values ($1,'subscription',1,'paid','authorized',5000,'Hospedagem')`, [order]);
  await state.db.query(`insert into store_charge_payments(charge_id,provider_payment_id,status,amount_cents,approved_at)
    values ($1,'mp-ana','approved',5000,now())`, [charge]);
  // Mensal há dois meses = três ocorrências, menos uma excluída; mais um único.
  const cost = await one(`insert into costs(description,amount_cents,kind,incurred_on,client_id)
    values ('Servidor',100,'mensal',(date_trunc('month', now()) - interval '2 months')::date,$1)`, [ana.client]);
  await state.db.query(`insert into cost_occurrence_exceptions(cost_id,competence,operation_id)
    values ($1,(date_trunc('month', now()) - interval '1 month')::date,gen_random_uuid())`, [cost]);
  await one("insert into costs(description,amount_cents,kind,incurred_on,client_id) values ('Fonte',50,'unico',current_date,$1)", [ana.client]);

  const response = await app.inject({ url: `/admin/clients/${ana.client}/overview` });
  expect(response.statusCode, response.body).toBe(200);
  const body = response.json();
  expect(response.body).not.toMatch(/bruno/i);
  expect(response.body).not.toContain('public_token');
  expect(body.client).toMatchObject({ name: 'Ana', project_count: 1 });
  expect(body.money).toMatchObject({ received_cents: 9000, receivable_cents: 5000, overdue_cents: 3000,
    due_paid_count: 1, on_time_count: 1, cost_cents: 250, cost_month_cents: 150 });
  expect(body.dailies).toHaveLength(1);
  expect(body.conversations.map((c: { push_name: string }) => c.push_name)).toEqual(['da-ana']);
  expect(body.leads[0].message).toBe('Quero um site');
  expect(body.orders[0].charges[0]).toMatchObject({ subscription_status: 'authorized' });
  expect(body.orders[0].charges[0].last_paid_at).toBeTruthy();
  expect(body.collection).toMatchObject({ sentAt: null, lastSentAt: null });
  await state.db.query(`insert into collection_contacts(client_id,due_date,stage,sent_at) values ($1,current_date - 5,'d0',now())`, [ana.client]);
  const again = (await app.inject({ url: `/admin/clients/${ana.client}/overview` })).json();
  expect(again.collection.lastSentAt).toBeTruthy();
  expect(body.followup).toMatchObject({ clientId: ana.client });
  expect(body.audit.length).toBeGreaterThan(0);
});

it('responde a cliente sem nada, inexistente e id inválido', async () => {
  const empty = await one("insert into clients(name) values ('Só cadastro')");
  const response = await app.inject({ url: `/admin/clients/${empty}/overview` });
  expect(response.json()).toMatchObject({ projects: [], movements: [], conversations: [], leads: [], orders: [],
    money: { received_cents: 0, cost_cents: 0 }, collection: null, followup: null });
  expect((await app.inject({ url: '/admin/clients/3a8c701f-73f4-448c-87aa-981007a35f51/overview' })).statusCode).toBe(404);
  expect((await app.inject({ url: '/admin/clients/x/overview' })).statusCode).toBe(400);
});
