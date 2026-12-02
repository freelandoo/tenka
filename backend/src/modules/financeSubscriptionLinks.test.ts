import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { PGlite, type Extension } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MpAuthorizedPayment } from '../payments/mercadopago';

const state = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  createPayment: vi.fn(async (input: Record<string, unknown>) => ({
    id: 'pay-month-1', value: input.value, dueDate: input.dueDate,
    billingType: 'PIX', invoiceUrl: 'https://asaas.test/pix/1', status: 'PENDING',
  })),
  createPreapproval: vi.fn(async () => ({
    id: 'mp-sub-1', init_point: 'https://mp.test/subscribe/1', status: 'pending',
  })),
  cancelPreapproval: vi.fn(async () => ({ status: 'cancelled' })),
  getPreapproval: vi.fn(async () => ({ id: 'mp-sub-1', status: 'cancelled' })),
  searchAuthorizedPayments: vi.fn(async () => [] as MpAuthorizedPayment[]),
  getPayment: vi.fn(async () => ({ id: 'mp-pay-1', status: 'approved', transaction_amount: 100 })),
  getAsaasPayment: vi.fn(async () => ({ id: 'pay-month-1', status: 'RECEIVED' })),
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
  AsaasError: class extends Error { status = 502; },
  asaas: {
    findSubscription: vi.fn(async () => null),
    findCustomer: vi.fn(async () => ({ id: 'cus-1' })),
    findPayment: vi.fn(async () => null),
    createPayment: state.createPayment,
    getPayment: state.getAsaasPayment,
  },
}));
vi.mock('../payments/mercadopago', async () => {
  const actual = await vi.importActual<typeof import('../payments/mercadopago')>('../payments/mercadopago');
  return { ...actual, createPreapproval: state.createPreapproval,
    cancelPreapproval: state.cancelPreapproval, getPreapproval: state.getPreapproval,
    searchAuthorizedPayments: state.searchAuthorizedPayments, getPayment: state.getPayment };
});

import { financeSubscriptionLinkRoutes } from './financeSubscriptionLinks';
import { subscriptionMethodChangeRoutes } from './subscriptionMethodChanges';
import { applyMpSubscriptionAuthorized, applyMpSubscriptionPayment,
  applyMpSubscriptionPreapproval } from '../finance/mpSubscriptionPayments';
import { scheduleMonthlyCharge } from '../finance/monthlyScheduler';

let app: ReturnType<typeof Fastify>;
let projectId: string;
let subscriptionId: string;
const due = '2099-06-15';

beforeAll(async () => {
  // @ts-ignore -- export map of PGlite is available at runtime.
  const { pgcrypto } = (await import('@electric-sql/pglite/contrib/pgcrypto')) as { pgcrypto: Extension };
  state.db = new PGlite({ extensions: { pgcrypto }, parsers: {
    20: (v: string) => Number(v), 1082: (v: string) => v,
  } });
  const dir = resolve(__dirname, '../../migrations');
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) {
    await state.db.exec(readFileSync(resolve(dir, file), 'utf8'));
  }
  process.env.MERCADOPAGO_ACCESS_TOKEN = 'TEST-monthly';
  app = Fastify();
  await app.register(financeSubscriptionLinkRoutes);
  await app.register(subscriptionMethodChangeRoutes);
}, 60_000);

afterAll(async () => {
  delete process.env.MERCADOPAGO_ACCESS_TOKEN;
  await app.close();
  await state.db.close();
});

beforeEach(async () => {
  state.createPayment.mockClear();
  state.createPreapproval.mockClear();
  state.cancelPreapproval.mockClear(); state.getPreapproval.mockClear();
  state.searchAuthorizedPayments.mockReset(); state.searchAuthorizedPayments.mockResolvedValue([]);
  await state.db.exec(`delete from store_charge_payments; delete from store_charges;
    delete from store_orders; delete from finance_subscription_payment_conflicts;
    delete from client_billing_batch_items; delete from asaas_operations;
    delete from client_billing_batches; delete from finance_subscription_method_changes; delete from finance_subscription_links;
    delete from subscription_payments; delete from asaas_checkout_sessions;
    delete from project_subscriptions; delete from projects; delete from clients;`);
  const client = await state.db.query<{ id: string }>(
    `insert into clients(name,email,cpf_cnpj) values ('Cliente','cli@example.com','12345678901') returning id`);
  const project = await state.db.query<{ id: string }>(
    `insert into projects(name,due_date,client_id,value_cents,finalized_at)
      values ('Site','2099-06-15',$1,10000,now()) returning id`, [client.rows[0]!.id]);
  projectId = project.rows[0]!.id;
  const sub = await state.db.query<{ id: string }>(
    `insert into project_subscriptions
      (project_id, amount_cents, due_day, next_due_date, first_due_date,
       status, app_managed, hosting_status, service_name, frequency, external_reference)
      values ($1,10000,15,$2::date,$2::date,'inactive',false,'pending_delivery',
              'Hospedagem e manutenção mensal','monthly',$3) returning id`,
    [projectId, due, `project-subscription:${projectId}`]);
  subscriptionId = sub.rows[0]!.id;
});

async function link() {
  const response = await app.inject({ method: 'POST', url: `/projects/${projectId}/subscription/tenka-link` });
  expect(response.statusCode, response.body).toBe(200);
  return (response.json() as { url: string }).url.split('/').at(-1)!;
}

describe('mensalidade no link Tenka', () => {
  it('e-mail informado no link vale para a cobrança e vira sugestão para a equipe', async () => {
    await state.db.exec(`update clients set email = '', cpf_cnpj = ''`);
    const key = await link();
    const shown = await app.inject({ url: `/finance/subscription-links/${key}` });
    expect(shown.json().missing).toEqual(['email', 'document']);
    const invalid = await app.inject({ method: 'POST', url: `/finance/subscription-links/${key}/choose`,
      payload: { method: 'card', cpfCnpj: '111.111.111-11' } });
    expect(invalid.statusCode).toBe(400);
    const chosen = await app.inject({ method: 'POST', url: `/finance/subscription-links/${key}/choose`,
      payload: { method: 'card', email: 'Novo@Example.com' } });
    expect(chosen.statusCode, chosen.body).toBe(200);
    expect(state.createPreapproval).toHaveBeenCalledWith(expect.objectContaining({ payer_email: 'novo@example.com' }), expect.anything());
    // O e-mail vale para a cobrança, mas o cadastro só muda com aprovação da equipe.
    const client = await state.db.query<{ email: string }>('select email from clients');
    expect(client.rows[0]!.email).toBe('');
    const suggestion = await state.db.query<{ email: string }>('select email from client_contact_suggestions');
    expect(suggestion.rows[0]!.email).toBe('novo@example.com');
    const again = await app.inject({ url: `/finance/subscription-links/${key}` });
    expect(again.json().missing).not.toContain('email');
  });

  it('mês reservado pelo link de cobrança do cliente: só sai de "em aberto" quando o Mercado Pago autoriza o cartão', async () => {
    const key = await link();
    const first = await state.db.query<{ first_due_date: string }>(
      'select first_due_date::text from finance_subscription_links where token = $1', [key]);
    const month = await state.db.query<{ id: string }>(
      `insert into subscription_payments (project_id, subscription_id, competence, amount_cents, due_date, status, source)
       values ($1, $2, date_trunc('month', $3::date)::date, 10000, $3::date, 'pending', 'manual') returning id`,
      [projectId, subscriptionId, first.rows[0]!.first_due_date]);
    const clientLink = await state.db.query<{ id: string }>(
      `insert into finance_client_links (client_id, total_cents) select client_id, 10000 from projects where id = $1 returning id`, [projectId]);
    await state.db.query(`insert into finance_client_link_events (link_id, kind, detail) values ($1, 'card_recurring', $2::jsonb)`,
      [clientLink.rows[0]!.id, JSON.stringify({ token: key, paymentIds: [month.rows[0]!.id] })]);
    const chosen = await app.inject({ method: 'POST', url: `/finance/subscription-links/${key}/choose`, payload: { method: 'card' } });
    expect(chosen.statusCode, chosen.body).toBe(200);
    const status = () => state.db.query<{ status: string }>('select status from subscription_payments where id = $1', [month.rows[0]!.id]);
    // Escolheu cartão mas ainda não autorizou no Mercado Pago: o mês segue em aberto.
    expect((await status()).rows[0]!.status).toBe('pending');
    await applyMpSubscriptionPreapproval({ id: 'mp-sub-1', status: 'authorized' });
    expect((await status()).rows[0]!.status).toBe('cancelled');
    await state.db.exec('delete from finance_client_link_events; delete from finance_client_links;');
  });

  it('troca cartão por Pix após confirmar cancelamento e mantém avisos antigos fora da recorrência nova', async () => {
    const key = await link();
    await app.inject({ method: 'POST', url: `/finance/subscription-links/${key}/choose`, payload: { method: 'card' } });
    const switched = await app.inject({ method: 'POST', url: `/projects/${projectId}/subscription/change-method`,
      payload: { method: 'pix', dueDate: '2099-07-15', reason: 'Preferência do cliente' } });
    expect(switched.statusCode, switched.body).toBe(200);
    expect(state.cancelPreapproval).toHaveBeenCalledWith('mp-sub-1');
    const nextKey = switched.json().url.split('/').at(-1);
    expect(nextKey).not.toBe(key);
    const wrongChoice = await app.inject({ method: 'POST', url: `/finance/subscription-links/${nextKey}/choose`, payload: { method: 'card' } });
    expect(wrongChoice.statusCode).toBe(409);
    await applyMpSubscriptionPreapproval({ id: 'mp-sub-1', status: 'authorized' });
    await applyMpSubscriptionAuthorized({ id: 'late-cycle', preapproval_id: 'mp-sub-1',
      status: 'processed', transaction_amount: 100, debit_date: '2099-06-15' });
    const sub = await state.db.query<{ status: string }>('select status from project_subscriptions where id = $1', [subscriptionId]);
    expect(sub.rows[0]!.status).toBe('inactive');
    const chosen = await app.inject({ method: 'POST', url: `/finance/subscription-links/${nextKey}/choose`, payload: { method: 'pix' } });
    expect(chosen.statusCode,chosen.body).toBe(200);
    expect(state.createPayment).toHaveBeenCalledTimes(1);
    const old = await app.inject({ url: `/finance/subscription-links/${key}` });
    expect(old.statusCode).toBe(404);
  });

  it('trava tentativa incerta, preserva auditoria e permite verificar novamente sem emitir duas vezes', async () => {
    const key = await link();
    await app.inject({ method: 'POST', url: `/finance/subscription-links/${key}/choose`, payload: { method: 'card' } });
    state.cancelPreapproval.mockRejectedValueOnce(new Error('Resposta incerta'));
    const body = { method: 'pix', dueDate: '2099-07-15', reason: 'Preferência do cliente' };
    const failed = await app.inject({ method: 'POST', url: `/projects/${projectId}/subscription/change-method`, payload: body });
    expect(failed.statusCode).toBe(409);
    const change = await state.db.query<{ status: string }>('select status from finance_subscription_method_changes');
    expect(change.rows[0]!.status).toBe('review');
    await applyMpSubscriptionPreapproval({ id: 'mp-sub-1', status: 'authorized' });
    const blocked = await app.inject({ method: 'POST', url: `/finance/subscription-links/${key}/choose`, payload: { method: 'card' } });
    expect(blocked.statusCode).toBe(409);
    const retry = await app.inject({ method: 'POST', url: `/projects/${projectId}/subscription/change-method`, payload: body });
    expect(retry.statusCode, retry.body).toBe(200);
    const again = await app.inject({ method: 'POST', url: `/projects/${projectId}/subscription/change-method`, payload: body });
    expect(again.statusCode).toBe(409);
    expect(state.createPayment).not.toHaveBeenCalled();
  });

  it('não libera Pix enquanto há ciclo do cartão em processamento', async () => {
    const key = await link();
    await app.inject({ method: 'POST', url: `/finance/subscription-links/${key}/choose`, payload: { method: 'card' } });
    state.searchAuthorizedPayments.mockResolvedValueOnce([{ id: 'open-cycle', preapproval_id: 'mp-sub-1',
      status: 'pending', debit_date: '2099-06-15', transaction_amount: 100 }]);
    const response = await app.inject({ method: 'POST', url: `/projects/${projectId}/subscription/change-method`,
      payload: { method: 'pix', dueDate: '2099-07-15', reason: 'Preferência do cliente' } });
    expect(response.json().error).toBe('troca-exige-revisao');
    const active = await state.db.query<{ total: number }>("select count(*)::int as total from finance_subscription_links where revoked_at is null");
    expect(active.rows[0]!.total).toBe(1);
    expect(state.createPayment).not.toHaveBeenCalled();
  });

  it('Pix só troca para cartão depois que a cobrança anterior foi resolvida', async () => {
    const key = await link();
    await app.inject({ method: 'POST', url: `/finance/subscription-links/${key}/choose`, payload: { method: 'pix' } });
    const body = { method: 'card', dueDate: '2099-07-15', reason: 'Preferência do cliente' };
    const blocked = await app.inject({ method: 'POST', url: `/projects/${projectId}/subscription/change-method`, payload: body });
    expect(blocked.json().error).toBe('resolva-cobrancas-existentes');
    await state.db.query("update subscription_payments set status = 'received', paid_at = now() where project_id = $1", [projectId]);
    const switched = await app.inject({ method: 'POST', url: `/projects/${projectId}/subscription/change-method`, payload: body });
    expect(switched.statusCode,switched.body).toBe(200);
    expect(state.getAsaasPayment).toHaveBeenCalledWith('pay-month-1');
    const nextKey = switched.json().url.split('/').at(-1);
    const publicLink = await app.inject({ url: `/finance/subscription-links/${nextKey}` });
    expect(publicLink.json().allowedMethod).toBe('card');
    expect(state.createPreapproval).not.toHaveBeenCalled();
  });

  it('não cria outra mensalidade quando a Loja já cobra o projeto', async () => {
    const order = await state.db.query<{ id: string }>(
      `insert into store_orders(status,customer_name,customer_email,items,total_cents)
        values ('pending','Cliente','cli@example.com','[]',10000) returning id`);
    const charge = await state.db.query<{ id: string }>(
      `insert into store_charges(order_id,kind,status,amount_cents,interval_months,
        description,subscription_status)
        values ($1,'subscription','paid',10000,1,'Hospedagem','authorized') returning id`,
      [order.rows[0]!.id]);
    const pending = await app.inject({ method: 'POST',
      url: `/projects/${projectId}/subscription/tenka-link` });
    expect(pending.statusCode).toBe(409);
    expect(pending.json().error).toBe('assinatura-da-loja-sem-projeto');
    await state.db.query('update store_charges set project_id = $2 where id = $1',
      [charge.rows[0]!.id, projectId]);
    const response = await app.inject({ method: 'POST',
      url: `/projects/${projectId}/subscription/tenka-link` });
    expect(response.statusCode).toBe(409);
    expect(response.json().error).toBe('assinatura-da-loja-vinculada');
  });

  it('exige descrição e preserva o mesmo link ao repetir o pedido', async () => {
    await state.db.query("update project_subscriptions set service_name = '' where id = $1", [subscriptionId]);
    const missing = await app.inject({ method: 'POST', url: `/projects/${projectId}/subscription/tenka-link` });
    expect(missing.json()).toMatchObject({ error: 'descricao-mensalidade-obrigatoria' });
    await state.db.query("update project_subscriptions set service_name = 'Suporte mensal' where id = $1", [subscriptionId]);
    const key = await link();
    expect(await link()).toBe(key);
    const publicLink = await app.inject({ method: 'GET', url: `/finance/subscription-links/${key}` });
    expect(publicLink.json()).toMatchObject({ description: 'Suporte mensal', amountCents: 10000, method: null });
    expect(publicLink.json()).not.toHaveProperty('client_email');
  });

  it('Pix emite uma cobrança individual e avança a competência do agendador', async () => {
    const key = await link();
    const first = await app.inject({ method: 'POST', url: `/finance/subscription-links/${key}/choose`, payload: { method: 'pix' } });
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json()).toMatchObject({ method: 'pix', checkoutUrl: 'https://asaas.test/pix/1' });
    const second = await app.inject({ method: 'POST', url: `/finance/subscription-links/${key}/choose`, payload: { method: 'pix' } });
    expect(second.statusCode).toBe(200);
    expect(state.createPayment).toHaveBeenCalledTimes(1);
    const switched = await app.inject({ method: 'POST', url: `/finance/subscription-links/${key}/choose`, payload: { method: 'card' } });
    expect(switched.statusCode).toBe(409);
    const sub = await state.db.query<{ app_managed: boolean; next_due_date: string }>(
      'select app_managed, next_due_date::text from project_subscriptions where id = $1', [subscriptionId]);
    expect(sub.rows[0]).toMatchObject({ app_managed: true, next_due_date: '2099-07-15' });
    const payments = await state.db.query<{ source: string }>(
      'select source from subscription_payments where project_id = $1', [projectId]);
    expect(payments.rows).toEqual([{ source: 'asaas' }]);
  });

  it('Pix continua no agendador mesmo com vencimento central do cliente no cartão', async () => {
    const key = await link();
    await app.inject({ method: 'POST', url: `/finance/subscription-links/${key}/choose`, payload: { method: 'pix' } });
    const client = await state.db.query<{ client_id: string }>(
      'select client_id from projects where id = $1', [projectId]);
    await state.db.query(
      `insert into client_recurring_billing_settings(client_id,due_day,billing_type)
       values ($1,15,'CREDIT_CARD')`, [client.rows[0]!.client_id]);
    await state.db.query(
      `update project_subscriptions set next_due_date =
        timezone('America/Sao_Paulo',now())::date + 5 where id = $1`, [subscriptionId]);
    expect(await scheduleMonthlyCharge()).toBe(true);
    const batch = await state.db.query<{ billing_type: string; amount_cents: number }>(
      'select billing_type, amount_cents from client_billing_batches');
    expect(batch.rows).toEqual([{ billing_type: 'PIX', amount_cents: 10000 }]);
  });

  it('cartão autoriza no MP, não aciona Asaas e registra cada ciclo uma vez', async () => {
    const key = await link();
    const chosen = await app.inject({ method: 'POST', url: `/finance/subscription-links/${key}/choose`, payload: { method: 'card' } });
    expect(chosen.statusCode, chosen.body).toBe(200);
    await app.inject({ method: 'POST', url: `/finance/subscription-links/${key}/choose`, payload: { method: 'card' } });
    expect(state.createPreapproval).toHaveBeenCalledTimes(1);
    expect(state.createPayment).not.toHaveBeenCalled();
    const pre = { id: 'mp-sub-1', status: 'authorized' };
    expect(await applyMpSubscriptionPreapproval(pre)).toBe(true);
    const before = await app.inject({ method: 'GET', url: `/finance/subscription-links/${key}` });
    expect(before.json()).toMatchObject({ status: 'authorized' });
    const cycle = { id: 'ap-1', preapproval_id: 'mp-sub-1', status: 'processed',
      transaction_amount: 100, debit_date: due, payment: { id: 'mp-pay-1', status: 'approved' } };
    expect(await applyMpSubscriptionAuthorized(cycle)).toBe(true);
    expect(await applyMpSubscriptionAuthorized(cycle)).toBe(true);
    const payments = await state.db.query<{ count: number; source: string; status: string }>(
      `select count(*)::int as count, min(source) as source, min(status) as status
        from subscription_payments where project_id = $1`, [projectId]);
    expect(payments.rows[0]).toMatchObject({ count: 1, source: 'mercadopago', status: 'received' });
    const sub = await state.db.query<{ app_managed: boolean; next_due_date: string }>(
      'select app_managed, next_due_date::text from project_subscriptions where id = $1', [subscriptionId]);
    expect(sub.rows[0]).toMatchObject({ app_managed: false, next_due_date: '2099-07-15' });
  });

  it('não abre link se a primeira competência já tem cobrança', async () => {
    await state.db.query(
      `insert into subscription_payments(project_id,subscription_id,competence,amount_cents,due_date,status)
       values ($1,$2,'2099-06-01',10000,$3::date,'pending')`, [projectId, subscriptionId, due]);
    const response = await app.inject({ method: 'POST', url: `/projects/${projectId}/subscription/tenka-link` });
    expect(response.json()).toMatchObject({ error: 'cobranca-ja-emitida' });
  });

  it('preserva a competência no estorno e registra conflito sem somar uma segunda quitação', async () => {
    const key = await link();
    await app.inject({ method: 'POST', url: `/finance/subscription-links/${key}/choose`, payload: { method: 'card' } });
    const cycle = { id: 'ap-1', preapproval_id: 'mp-sub-1', status: 'processed',
      transaction_amount: 100, debit_date: due, payment: { id: 'mp-pay-1', status: 'approved' } };
    await applyMpSubscriptionAuthorized(cycle);
    await applyMpSubscriptionAuthorized({ ...cycle, id: 'ap-2', payment: { id: 'mp-pay-2', status: 'approved' } });
    const conflicts = await state.db.query<{ count: number }>(
      'select count(*)::int as count from finance_subscription_payment_conflicts');
    expect(conflicts.rows[0]?.count).toBe(1);
    await applyMpSubscriptionPayment({ id: 'mp-pay-1', status: 'refunded',
      transaction_amount: 100, transaction_amount_refunded: 100 });
    const payment = await state.db.query<{ status: string; competence: string; refunded_amount_cents: number }>(
      'select status, competence::text, refunded_amount_cents from subscription_payments where mp_payment_id = $1',
      ['mp-pay-1']);
    expect(payment.rows[0]).toMatchObject({ status: 'refunded', competence: '2099-06-01', refunded_amount_cents: 10000 });
  });

  it('um pagamento tardio após cancelamento entra no histórico sem reativar a assinatura', async () => {
    const key = await link();
    await app.inject({ method: 'POST', url: `/finance/subscription-links/${key}/choose`, payload: { method: 'card' } });
    await state.db.query(
      `update finance_subscription_links set revoked_at = now() where subscription_id = $1`, [subscriptionId]);
    await state.db.query(
      `update project_subscriptions set status = 'cancelled' where id = $1`, [subscriptionId]);
    await applyMpSubscriptionAuthorized({ id: 'ap-late', preapproval_id: 'mp-sub-1',
      status: 'processed', transaction_amount: 100, debit_date: due,
      payment: { id: 'mp-pay-late', status: 'approved' } });
    const rows = await state.db.query<{ status: string }>(
      'select status from project_subscriptions where id = $1', [subscriptionId]);
    expect(rows.rows[0]?.status).toBe('cancelled');
    const payments = await state.db.query<{ count: number }>(
      `select count(*)::int as count from subscription_payments
        where project_id = $1 and status = 'received'`, [projectId]);
    expect(payments.rows[0]?.count).toBe(1);
  });
});
