import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify, { type FastifyRequest } from 'fastify';
import { PGlite, type Extension } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  getCustomer: vi.fn(async (id: string) => ({ id, name: 'Pagador Teste', cpfCnpj: '529.982.247-25', email: '' })),
  deleteSubscription: vi.fn(async () => ({ deleted: true })),
  deletePayment: vi.fn(async () => ({ deleted: true })),
}));
vi.mock('../db/pool', () => {
  const db = { query: async (sql: string, args?: unknown[]) => {
    const result = await state.db.query(sql, args);
    return { ...result, rowCount: result.affectedRows ?? result.rows.length };
  } };
  return { getPool: () => db,
    withActor: async (_actor: unknown, fn: (client: typeof db) => Promise<unknown>) => fn(db) };
});
vi.mock('../auth/middleware', () => ({ adminOnly: {} }));
vi.mock('../env', () => ({ hasAsaas: true }));
vi.mock('../finance/asaas', () => ({
  AsaasError: class extends Error {},
  asaas: { getCustomer: state.getCustomer, deleteSubscription: state.deleteSubscription,
    deletePayment: state.deletePayment },
}));

import { financeExternalPaymentRoutes } from './financeExternalPayments';
import { recordExternalAsaasPayment } from '../finance/externalPayments';
import { receiptTotals } from '../finance/receipts';
import { closeResolvedOperations, upcomingDueDate } from '../finance/worker';

let app: ReturnType<typeof Fastify>;
let clientId: string;

beforeAll(async () => {
  // @ts-ignore -- export map of PGlite is available at runtime.
  const { pgcrypto } = (await import('@electric-sql/pglite/contrib/pgcrypto')) as { pgcrypto: Extension };
  state.db = new PGlite({ extensions: { pgcrypto }, parsers: { 20: (v: string) => Number(v), 1082: (v: string) => v } });
  const dir = resolve(__dirname, '../../migrations');
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) {
    await state.db.exec(readFileSync(resolve(dir, file), 'utf8'));
  }
  const admin = await state.db.query<{ id: string }>(
    `insert into users (email, password_hash) values ('admin@example.com', null) returning id`);
  app = Fastify();
  // Decisões da equipe ficam com autor; é isso que as propaga para os meses seguintes.
  app.addHook('preHandler', async (req: FastifyRequest) => { req.userId = admin.rows[0]!.id; });
  await app.register(financeExternalPaymentRoutes);
}, 60_000);

afterAll(async () => { await app.close(); await state.db.close(); });

beforeEach(async () => {
  state.deleteSubscription.mockClear(); state.deletePayment.mockClear();
  await state.db.exec(`delete from asaas_external_payments; delete from asaas_operations;
    delete from project_payments; delete from projects; delete from clients;`);
  const client = await state.db.query<{ id: string }>(
    `insert into clients(name,email,cpf_cnpj) values ('Cliente','c@example.com','52998224725') returning id`);
  clientId = client.rows[0]!.id;
});

const pix = (over: Record<string, unknown> = {}) => ({ id: 'pay_pix', customer: 'cus_x', value: 106.57,
  billingType: 'PIX', status: 'RECEIVED', pixTransaction: 'tx1', paymentDate: '2026-11-12',
  description: 'Cobrança gerada automaticamente a partir de Pix recebido.', invoiceUrl: 'https://asaas.test/i/1', ...over });

describe('cobranças do Asaas fora da Tenka', () => {
  it('registra Pix direto, identifica o cliente pelo CPF e soma no recebido', async () => {
    await recordExternalAsaasPayment({ event_at: '2026-11-12T10:00:00Z' }, pix(), 'RECEIVED');
    const row = (await state.db.query<{ kind: string; client_id: string; client_match: string; resolution: string }>(
      'select * from asaas_external_payments')).rows[0]!;
    expect(row).toMatchObject({ kind: 'pix_direct', client_id: clientId, client_match: 'document', resolution: 'pending' });
    const totals = await receiptTotals(state.db as never, '2026-11-01', '2026-12-01', 'America/Sao_Paulo');
    expect(totals.external).toBe(10657);
    // Aviso antigo chegando depois não desfaz o estado mais novo.
    await recordExternalAsaasPayment({ event_at: '2026-11-12T09:00:00Z' }, pix({ status: 'PENDING' }), 'PENDING');
    const status = await state.db.query<{ provider_status: string }>('select provider_status from asaas_external_payments');
    expect(status.rows[0]!.provider_status).toBe('RECEIVED');
    expect(state.getCustomer).toHaveBeenCalledTimes(1);
  });

  it('cancela assinatura externa no Asaas e mantém a decisão nos meses seguintes', async () => {
    const sub = (id: string, due: string, status: string) =>
      ({ id, customer: 'cus_y', subscription: 'sub_1', value: 79, billingType: 'UNDEFINED', status, dueDate: due });
    await recordExternalAsaasPayment({ event_at: '2026-11-04T10:00:00Z' }, sub('p1', '2026-11-03', 'OVERDUE'), 'OVERDUE');
    await recordExternalAsaasPayment({ event_at: '2026-11-05T10:00:00Z' }, sub('p2', '2026-12-03', 'PENDING'), 'PENDING');
    const cancelled = await app.inject({ method: 'POST', url: '/finance/external-payments/p1/cancel',
      payload: { note: 'Assinatura antiga' } });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    expect(state.deleteSubscription).toHaveBeenCalledWith('sub_1');
    expect(state.deletePayment).toHaveBeenCalledTimes(2);
    await recordExternalAsaasPayment({ event_at: '2026-12-01T10:00:00Z' }, sub('p3', '2027-01-03', 'PENDING'), 'PENDING');
    const pending = await app.inject({ url: '/finance/external-payments' });
    expect(pending.json().items).toHaveLength(0);
  });

  it('cobrança removida da assinatura não esconde as próximas, que ainda cobram', async () => {
    const sub = (id: string, due: string, status: string) =>
      ({ id, customer: 'cus_y', subscription: 'sub_2', value: 79, status, dueDate: due });
    await recordExternalAsaasPayment({ event_at: '2026-10-04T10:00:00Z' }, sub('d1', '2026-10-03', 'PENDING'), 'DELETED');
    await recordExternalAsaasPayment({ event_at: '2026-11-04T10:00:00Z' }, sub('d2', '2026-11-03', 'OVERDUE'), 'OVERDUE');
    const rows = await state.db.query<{ asaas_payment_id: string; resolution: string }>(
      'select asaas_payment_id, resolution from asaas_external_payments order by asaas_payment_id');
    expect(rows.rows).toEqual([{ asaas_payment_id: 'd1', resolution: 'archived' },
      { asaas_payment_id: 'd2', resolution: 'pending' }]);
  });

  it('cria cliente a partir do pagador e exige motivo para arquivar', async () => {
    await state.db.exec(`update clients set cpf_cnpj = ''`);
    await recordExternalAsaasPayment({ event_at: '2026-11-12T10:00:00Z' }, pix(), 'RECEIVED');
    const noNote = await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/archive', payload: {} });
    expect(noNote.statusCode).toBe(400);
    const created = await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/create-client' });
    expect(created.statusCode, created.body).toBe(201);
    const client = await state.db.query<{ name: string; cpf_cnpj: string }>(
      'select name, cpf_cnpj from clients where id = $1', [created.json().clientId]);
    expect(client.rows[0]).toMatchObject({ name: 'Pagador Teste', cpf_cnpj: '52998224725' });
  });
});

describe('e-mail sugerido pelo cliente', () => {
  it('só entra no cadastro quando a equipe salva', async () => {
    await state.db.exec(`update clients set email = ''`);
    const s = await state.db.query<{ id: string }>(
      `insert into client_contact_suggestions (client_id, email, source) values ($1,'novo@example.com','teste') returning id`, [clientId]);
    const listed = await app.inject({ url: '/finance/contact-suggestions' });
    expect(listed.json().items).toHaveLength(1);
    const saved = await app.inject({ method: 'POST', url: `/finance/contact-suggestions/${s.rows[0]!.id}/save` });
    expect(saved.statusCode, saved.body).toBe(200);
    const client = await state.db.query<{ email: string }>('select email from clients');
    expect(client.rows[0]!.email).toBe('novo@example.com');
  });
});

describe('fila do Asaas sem pendência à toa', () => {
  it('avança vencimento defasado mantendo o dia', () => {
    expect(upcomingDueDate('2026-11-10', '2026-11-30')).toBe('2026-12-10');
    expect(upcomingDueDate('2026-01-31', '2026-02-15')).toBe('2026-02-28');
    expect(upcomingDueDate('2026-12-20', '2026-11-30')).toBe('2026-12-20');
  });

  it('encerra operação cujo pagamento já foi cancelado e libera a etapa do Checkout desligado', async () => {
    const project = await state.db.query<{ id: string }>(
      `insert into projects(name,due_date,client_id,value_cents) values ('Site','2099-01-01',$1,1000) returning id`, [clientId]);
    const payments = await state.db.query<{ id: string }>(
      `insert into project_payments(project_id,name,amount_cents,status,position,due_date,sync_status)
       values ($1,'Entrada',500,'cancelled',1,'2099-01-01','synced'), ($1,'Final',500,'pending',2,'2099-02-01','failed')
       returning id`, [project.rows[0]!.id]);
    await state.db.query(
      `insert into asaas_operations(operation_key,project_id,project_payment_id,kind,status,attempts)
       values ('a',$1,$2,'create_project_charge','failed',5), ('b',$1,$3,'create_project_checkout','failed',5),
              ('c',$1,$3,'create_project_charge','uncertain',5)`,
      [project.rows[0]!.id, payments.rows[0]!.id, payments.rows[1]!.id]);
    await closeResolvedOperations();
    const ops = await state.db.query<{ operation_key: string; status: string }>(
      'select operation_key, status from asaas_operations order by operation_key');
    expect(ops.rows.map((r) => r.status)).toEqual(['discarded', 'discarded', 'uncertain']);
    const stage = await state.db.query<{ sync_status: string }>(
      'select sync_status from project_payments where id = $1', [payments.rows[1]!.id]);
    expect(stage.rows[0]!.sync_status).toBe('local');
  });
});
