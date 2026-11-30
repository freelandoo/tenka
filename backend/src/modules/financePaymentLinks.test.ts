import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { PGlite, type Extension } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  createPreference: vi.fn(async (_payload: Record<string, unknown>, _key: string) => ({
    id: 'mp-pref-1', init_point: 'https://mp.test/checkout/1',
  })),
  kick: vi.fn(),
}));
vi.mock('../db/pool', () => ({
  getPool: () => ({ query: async (sql: string, values?: unknown[]) => {
    const result = await state.db.query(sql, values);
    return { ...result, rowCount: result.affectedRows ?? result.rows.length };
  } }),
  withActor: async (_actor: unknown, fn: (db: unknown) => Promise<unknown>) => fn({
    query: async (sql: string, values?: unknown[]) => {
      const result = await state.db.query(sql, values);
      return { ...result, rowCount: result.affectedRows ?? result.rows.length };
    },
  }),
}));
vi.mock('../auth/middleware', () => ({ adminOnly: {} }));
vi.mock('../env', () => ({ hasAsaas: true }));
vi.mock('../finance/worker', () => ({ financeWorker: { kick: state.kick } }));
vi.mock('../payments/mercadopago', async () => {
  const original = await vi.importActual<typeof import('../payments/mercadopago')>('../payments/mercadopago');
  return { ...original, createPreference: state.createPreference };
});

import { financePaymentLinkRoutes } from './financePaymentLinks';

let app: ReturnType<typeof Fastify>;
let projectId: string;
let paymentId: string;

beforeAll(async () => {
  // PGlite exposes this extension at runtime; this project's legacy TS resolution cannot read its export map.
  // @ts-ignore -- runtime import is exercised by this integration test.
  const { pgcrypto } = (await import('@electric-sql/pglite/contrib/pgcrypto')) as { pgcrypto: Extension };
  state.db = new PGlite({ extensions: { pgcrypto }, parsers: { 20: (v: string) => Number(v) } });
  const dir = resolve(__dirname, '../../migrations');
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) {
    await state.db.exec(readFileSync(resolve(dir, file), 'utf8'));
  }
  process.env.MERCADOPAGO_ACCESS_TOKEN = 'TEST-link';
  app = Fastify();
  await app.register(financePaymentLinkRoutes);
}, 60_000);

afterAll(async () => {
  delete process.env.MERCADOPAGO_ACCESS_TOKEN;
  await app.close();
  await state.db.close();
});

beforeEach(async () => {
  state.createPreference.mockClear();
  state.kick.mockClear();
  await state.db.exec('delete from finance_project_payment_links; delete from asaas_operations; delete from project_payments; delete from projects; delete from clients;');
  const client = await state.db.query<{ id: string }>(
    `insert into clients(name,email,cpf_cnpj) values ('Cliente','cli@example.com','12345678901') returning id`);
  const project = await state.db.query<{ id: string }>(
    `insert into projects(name,due_date,client_id,value_cents,financial_plan_status)
      values ('Site','2026-12-20',$1,10000,'active') returning id`, [client.rows[0]!.id]);
  projectId = project.rows[0]!.id;
  const payment = await state.db.query<{ id: string }>(
    `insert into project_payments(project_id,name,description,amount_cents,due_date,status,position)
      values ($1,'Entrega','Criação e entrega do site',10000,'2026-12-20','pending',0) returning id`, [projectId]);
  paymentId = payment.rows[0]!.id;
});

async function link() {
  const issued = await app.inject({ method: 'POST', url: `/project-payments/${paymentId}/tenka-link` });
  expect(issued.statusCode).toBe(200);
  return (issued.json() as { url: string }).url.split('/').at(-1)!;
}

describe('link de etapa no Financeiro', () => {
  it('mantém a consulta geral do Financeiro válida com o indicador do link', async () => {
    const source = readFileSync(resolve(__dirname, 'finance.ts'), 'utf8');
    const sql = source.match(/`with listed as \([\s\S]*?limit 300`/)?.[0].slice(1, -1);
    expect(sql).toBeTruthy();
    const overview = await state.db.query<{ has_tenka_link: boolean }>(sql!);
    expect(overview.rows[0]?.has_tenka_link).toBe(false);
  });

  it('usa a descrição do projeto e mantém o link quando a etapa não tem texto próprio', async () => {
    await state.db.query('update project_payments set description = \'  \' where id = $1', [paymentId]);
    const token = await link();
    expect(await link()).toBe(token);
    const oldProject = await app.inject({ method: 'GET', url: `/finance/payment-links/${token}` });
    expect(oldProject.json()).toMatchObject({ description: 'Site — Entrega', amountCents: 10000, method: null });
    expect(oldProject.json()).not.toHaveProperty('client_email');
    await state.db.query('update projects set description = \'Criação do site\' where id = $1', [projectId]);
    const describedProject = await app.inject({ method: 'GET', url: `/finance/payment-links/${token}` });
    expect(describedProject.json()).toMatchObject({ description: 'Criação do site — Entrega' });
  });

  it('Pix enfileira só uma cobrança Asaas e bloqueia a troca para cartão', async () => {
    const token = await link();
    const first = await app.inject({ method: 'POST', url: `/finance/payment-links/${token}/choose`, payload: { method: 'pix' } });
    expect(first.statusCode, first.body).toBe(200);
    expect(state.kick).toHaveBeenCalledTimes(1);
    const again = await app.inject({ method: 'POST', url: `/finance/payment-links/${token}/choose`, payload: { method: 'pix' } });
    expect(again.statusCode).toBe(200);
    const switched = await app.inject({ method: 'POST', url: `/finance/payment-links/${token}/choose`, payload: { method: 'card' } });
    expect(switched.statusCode).toBe(409);
    const queued = await state.db.query<{ count: number }>(
      `select count(*)::int as count from asaas_operations where project_payment_id = $1 and kind = 'create_project_charge'`, [paymentId]);
    expect(queued.rows[0]?.count).toBe(1);
  });

  it('cartão cria preferência uma vez e não aciona a fila Asaas', async () => {
    await state.db.query('update project_payments set description = \'\' where id = $1', [paymentId]);
    await state.db.query('update projects set description = \'Criação do site\' where id = $1', [projectId]);
    const token = await link();
    const first = await app.inject({ method: 'POST', url: `/finance/payment-links/${token}/choose`, payload: { method: 'card' } });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ method: 'card', checkoutUrl: 'https://mp.test/checkout/1' });
    const second = await app.inject({ method: 'POST', url: `/finance/payment-links/${token}/choose`, payload: { method: 'card' } });
    expect(second.statusCode).toBe(200);
    expect(state.createPreference).toHaveBeenCalledTimes(1);
    expect(state.createPreference.mock.calls[0]?.[0]).toMatchObject({
      items: [{ title: 'Criação do site — Entrega', unit_price: 100 }],
    });
    await state.db.query('update projects set description = \'Outro serviço\' where id = $1', [projectId]);
    const publicView = await app.inject({ method: 'GET', url: `/finance/payment-links/${token}` });
    expect(publicView.json()).toMatchObject({ description: 'Criação do site — Entrega' });
    expect(state.kick).not.toHaveBeenCalled();
  });

  it('duas escolhas simultâneas de cartão criam uma preferência só', async () => {
    const token = await link();
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    state.createPreference.mockImplementationOnce(async () => {
      await held;
      return { id: 'mp-pref-concurrent', init_point: 'https://mp.test/checkout/concurrent' };
    });
    const first = app.inject({ method: 'POST', url: `/finance/payment-links/${token}/choose`, payload: { method: 'card' } });
    await vi.waitFor(() => expect(state.createPreference).toHaveBeenCalledTimes(1));
    const second = await app.inject({ method: 'POST', url: `/finance/payment-links/${token}/choose`, payload: { method: 'card' } });
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({ checkoutState: 'creating', checkoutUrl: null });
    release();
    expect((await first).statusCode).toBe(200);
    expect(state.createPreference).toHaveBeenCalledTimes(1);
  });

  it('resultado incerto no Mercado Pago bloqueia nova preferência automática', async () => {
    const token = await link();
    state.createPreference.mockRejectedValueOnce(new Error('timeout'));
    const first = await app.inject({ method: 'POST', url: `/finance/payment-links/${token}/choose`, payload: { method: 'card' } });
    expect(first.statusCode).toBe(502);
    const second = await app.inject({ method: 'POST', url: `/finance/payment-links/${token}/choose`, payload: { method: 'card' } });
    expect(second.statusCode).toBe(409);
    expect(second.json()).toMatchObject({ error: 'checkout-incerto-revisao-necessaria' });
    expect(state.createPreference).toHaveBeenCalledTimes(1);
  });
});
