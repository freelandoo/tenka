import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify, { type FastifyRequest } from 'fastify';
import { PGlite, type Extension } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  getCustomer: vi.fn(async (id: string) => ({ id, name: 'Pagador Teste', cpfCnpj: '529.982.247-25', email: '' })),
  getPayment: vi.fn(async (id: string) => ({ id, status: 'PENDING' })),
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
const mp = vi.hoisted(() => ({ listPayments: vi.fn(async () => [] as Array<{ status: string }>), expire: vi.fn(async () => undefined) }));
vi.mock('../payments/mercadopago', async (importOriginal) => ({
  ...await importOriginal<typeof import('../payments/mercadopago')>(),
  listPaymentsByExternalReference: mp.listPayments, expirePreference: mp.expire,
}));
vi.mock('../env', () => ({ hasAsaas: true }));
vi.mock('../finance/asaas', () => ({
  AsaasError: class extends Error {},
  asaas: { getCustomer: state.getCustomer, getPayment: state.getPayment, deleteSubscription: state.deleteSubscription,
    deletePayment: state.deletePayment },
}));

import { financeExternalPaymentRoutes } from './financeExternalPayments';
import { clientContactSuggestionRoutes } from './clientContactSuggestions';
import { projectPlanAdjustmentRoutes } from './projectPlanAdjustments';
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
  await app.register(clientContactSuggestionRoutes);
  await app.register(projectPlanAdjustmentRoutes);
}, 60_000);

afterAll(async () => { await app.close(); await state.db.close(); });

beforeEach(async () => {
  state.deleteSubscription.mockClear(); state.deletePayment.mockClear(); state.getPayment.mockReset();
  state.getPayment.mockImplementation(async (id: string) => ({ id, status: 'PENDING' }));
  await state.db.exec(`delete from finance_client_link_events; delete from finance_client_link_items; delete from finance_client_links;
    delete from client_billing_batch_items; delete from client_billing_batches; delete from external_credit_applications; delete from external_payment_allocations; delete from asaas_external_payments; delete from asaas_operations;
    delete from subscription_payments; delete from project_subscriptions; delete from project_payments; delete from projects; delete from clients;`);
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
    // Antes da conciliação fica "a conciliar", fora do total recebido.
    const totals = await receiptTotals(state.db as never, '2026-11-01', '2026-12-01', 'America/Sao_Paulo');
    expect(totals).toMatchObject({ external: 0, unreconciled: 10657 });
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

  it('nao cancela assinatura quando alguma cobranca ja foi paga no provedor', async () => {
    const charge = (id: string) => ({ id, customer: 'cus_y', subscription: 'sub_live', value: 79,
      billingType: 'UNDEFINED', status: 'PENDING', dueDate: '2026-12-03' });
    await recordExternalAsaasPayment({ event_at: '2026-11-05T10:00:00Z' }, charge('live_1'), 'PENDING');
    state.getPayment.mockResolvedValueOnce({ id: 'live_1', status: 'RECEIVED' });
    const response = await app.inject({ method: 'POST', url: '/finance/external-payments/live_1/cancel',
      payload: { note: 'Verificar situacao' } });
    expect(response.json().error).toBe('cobranca-nao-esta-em-aberto');
    expect(state.deleteSubscription).not.toHaveBeenCalled();
    expect(state.deletePayment).not.toHaveBeenCalled();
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

describe('conciliação de Pix recebido direto', () => {
  async function scenario() {
    const project = await state.db.query<{ id: string }>(
      `insert into projects(name,due_date,client_id,value_cents) values ('Site','2099-01-01',$1,1000) returning id`, [clientId]);
    const projectId = project.rows[0]!.id;
    const stages = await state.db.query<{ id: string }>(
      `insert into project_payments(project_id,name,amount_cents,status,position,due_date,sync_status,payment_date)
       values ($1,'Entrada',4667,'paid',1,'2026-11-10','local','2026-11-12'),
              ($1,'Final',4667,'pending',2,'2026-11-20','local',null),
              ($1,'Emitida',4667,'pending',3,'2026-11-25','synced',null)
       returning id`, [projectId]);
    await state.db.query(`update project_payments set asaas_payment_id = 'pay_emitida' where id = $1`, [stages.rows[2]!.id]);
    const sub = await state.db.query<{ id: string }>(
      `insert into project_subscriptions (project_id, amount_cents, due_day, next_due_date, first_due_date,
         status, app_managed, hosting_status, service_name, frequency, external_reference)
       values ($1,5990,10,'2026-12-10','2026-11-10','inactive',false,'legacy','Hospedagem','monthly',$2) returning id`,
      [projectId, `project-subscription:${projectId}`]);
    await recordExternalAsaasPayment({ event_at: '2026-11-12T10:00:00Z' }, pix(), 'RECEIVED');
    return { projectId, paid: stages.rows[0]!.id, open: stages.rows[1]!.id, issued: stages.rows[2]!.id, subscriptionId: sub.rows[0]!.id };
  }
  const reconcile = (lines: unknown[]) => app.inject({ method: 'POST',
    url: '/finance/external-payments/pay_pix/reconcile', payload: { clientId, lines } });

  it('divide o Pix entre baixa já registrada e mensalidade nova, sem somar duas vezes', async () => {
    const s = await scenario();
    const context = await app.inject({ url: `/finance/external-payments/pay_pix/context?clientId=${clientId}` });
    expect(context.json().paidStages.map((r: { id: string }) => r.id)).toEqual([s.paid]);
    const done = await reconcile([
      { kind: 'existing', projectPaymentId: s.paid, amountCents: 4667 },
      { kind: 'created', subscriptionId: s.subscriptionId, competence: '2026-11', amountCents: 5990 },
    ]);
    expect(done.statusCode, done.body).toBe(200);
    const totals = await receiptTotals(state.db as never, '2026-11-01', '2026-12-01', 'America/Sao_Paulo');
    expect(totals).toMatchObject({ projects: 4667, subscriptions: 5990, external: 0, unreconciled: 0 });
    const again = await reconcile([{ kind: 'other', projectId: s.projectId, amountCents: 10657 }]);
    expect(again.json().error).toBe('ja-conciliado');
  });

  it.each([['credit', 10], ['ignored', 300]] as const)(
    'registra sobra %s de %i centavos sem receita avulsa e permite desfazer', async (kind, surplus) => {
      const scenarioData = await scenario();
      const invalid = await reconcile([{ kind, projectId: scenarioData.projectId, amountCents: 10657 }]);
      expect(invalid.json().error).toBe('excedente-invalido');
      const done = await reconcile([
        { kind: 'existing', projectPaymentId: scenarioData.paid, amountCents: 4667 },
        { kind: 'created', subscriptionId: scenarioData.subscriptionId, competence: '2026-11', amountCents: 5990 - surplus },
        { kind, projectId: scenarioData.projectId, amountCents: surplus },
      ]);
      expect(done.statusCode, done.body).toBe(200);
      const allocation = await state.db.query<{ kind: string; amount_cents: number }>(
        'select kind, amount_cents from external_payment_allocations where kind = $1', [kind]);
      expect(allocation.rows).toEqual([{ kind, amount_cents: surplus }]);
      const totals = await receiptTotals(state.db as never, '2026-11-01', '2026-12-01', 'America/Sao_Paulo');
      expect(totals).toMatchObject({ projects: 4667, subscriptions: 5990 - surplus, external: 0, unreconciled: 0 });
      const undone = await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/undo' });
      expect(undone.statusCode, undone.body).toBe(200);
      expect((await state.db.query('select 1 from external_payment_allocations')).rows).toEqual([]);
    });

  it('aplica credito de 10 centavos em etapa futura e bloqueia desfazer origem ate reverter', async () => {
    const s = await scenario();
    const done = await reconcile([
      { kind: 'existing', projectPaymentId: s.paid, amountCents: 4667 },
      { kind: 'created', subscriptionId: s.subscriptionId, competence: '2026-11', amountCents: 5980 },
      { kind: 'credit', projectId: s.projectId, amountCents: 10 },
    ]);
    expect(done.statusCode, done.body).toBe(200);
    const source = await state.db.query<{ id: string }>(
      `select id from external_payment_allocations where kind = 'credit'`);
    const creditId = source.rows[0]!.id;
    const listed = await app.inject({ url: `/finance/credits?clientId=${clientId}` });
    expect(listed.json().items[0].remaining_cents).toBe(10);
    const excessive = await app.inject({ method: 'POST', url: `/finance/credits/${creditId}/apply`,
      payload: { projectPaymentId: s.open, amountCents: 11 } });
    expect(excessive.json().error).toBe('credito-insuficiente');
    const applied = await app.inject({ method: 'POST', url: `/finance/credits/${creditId}/apply`,
      payload: { projectPaymentId: s.open, amountCents: 10 } });
    expect(applied.statusCode, applied.body).toBe(200);
    expect((await state.db.query<{ amount_cents: number; status: string }>(
      'select amount_cents, status from project_payments where id = $1', [s.open])).rows[0])
      .toMatchObject({ amount_cents: 10, status: 'paid' });
    expect((await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/undo' })).json().error)
      .toBe('credito-ja-aplicado');
    const application = await state.db.query<{ id: string }>('select id from external_credit_applications');
    const undone = await app.inject({ method: 'POST',
      url: `/finance/credits/applications/${application.rows[0]!.id}/undo` });
    expect(undone.statusCode, undone.body).toBe(200);
    expect((await state.db.query<{ amount_cents: number; status: string }>(
      'select amount_cents, status from project_payments where id = $1', [s.open])).rows[0])
      .toMatchObject({ amount_cents: 4667, status: 'pending' });
    expect((await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/undo' })).statusCode).toBe(200);
  });
  it('concilia a propria cobranca parcialmente sem cancelar o provedor', async () => {
    const s = await scenario();
    await state.db.query(`update project_payments set asaas_payment_id = 'pay_pix' where id = $1`, [s.issued]);
    const context = await app.inject({ url: `/finance/external-payments/pay_pix/context?clientId=${clientId}` });
    expect(context.statusCode, context.body).toBe(200);
    expect(context.json().openStages.find((stage: { id: string }) => stage.id === s.issued).issued).toBe(false);
    const done = await reconcile([
      { kind: 'settled', projectPaymentId: s.issued, amountCents: 4000 },
      { kind: 'ignored', projectId: s.projectId, amountCents: 6657 },
    ]);
    expect(done.statusCode, done.body).toBe(200);
    const stage = await state.db.query<{ status: string; amount_cents: number; asaas_payment_id: string }>(
      'select status, amount_cents, asaas_payment_id from project_payments where id = $1', [s.issued]);
    expect(stage.rows[0]).toMatchObject({ status: 'paid', amount_cents: 4000, asaas_payment_id: 'pay_pix' });
    const balance = await state.db.query<{ amount_cents: number; status: string }>(
      "select amount_cents, status from project_payments where name = 'Saldo de Emitida'");
    expect(balance.rows[0]).toMatchObject({ amount_cents: 667, status: 'pending' });
    expect(state.deletePayment).not.toHaveBeenCalled();
    expect((await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/undo' })).json().error)
      .toBe('etapa-ja-movimentada');
  });
  it('quita etapa local em aberto e recusa cobrança emitida, valor que não fecha e linha sem projeto', async () => {
    const s = await scenario();
    expect((await reconcile([{ kind: 'settled', projectPaymentId: s.issued, amountCents: 4667 },
      { kind: 'other', projectId: s.projectId, amountCents: 5990 }])).json().error).toBe('cobranca-emitida');
    expect((await reconcile([{ kind: 'other', projectId: s.projectId, amountCents: 100 }])).json().error).toBe('valor-nao-fecha');
    expect((await reconcile([{ kind: 'other', amountCents: 10657 }])).json().error).toBe('projeto-obrigatorio');
    const done = await reconcile([{ kind: 'settled', projectPaymentId: s.open, amountCents: 4667 },
      { kind: 'other', projectId: s.projectId, amountCents: 5990, note: 'Serviço avulso' }]);
    expect(done.statusCode, done.body).toBe(200);
    const stage = await state.db.query<{ status: string; payment_date: string }>(
      'select status, payment_date::text from project_payments where id = $1', [s.open]);
    expect(stage.rows[0]).toEqual({ status: 'paid', payment_date: '2026-11-12' });
    const totals = await receiptTotals(state.db as never, '2026-11-01', '2026-12-01', 'America/Sao_Paulo');
    expect(totals.external).toBe(5990);
  });
});

describe('mensalidade em link e pagamento direto Asaas', () => {
  async function setup(providerId: string | null, method: 'pix' | 'card' | null = null) {
    const project = await state.db.query<{ id: string }>(
      `insert into projects(name,due_date,client_id,value_cents) values ('Cida','2099-01-01',$1,5990) returning id`, [clientId]);
    const projectId = project.rows[0]!.id;
    const month = await state.db.query<{ id: string }>(
      `insert into subscription_payments(project_id,competence,amount_cents,due_date,status,source,asaas_payment_id)
       values ($1,'2026-11-01',5990,'2026-11-16','pending','manual',$2) returning id`, [projectId, providerId]);
    const link = await state.db.query<{ id: string }>(
      `insert into finance_client_links(client_id,total_cents,method) values ($1,5990,$2) returning id`, [clientId, method]);
    await state.db.query(`insert into finance_client_link_items(link_id,project_id,subscription_payment_id,description,amount_cents)
      values ($1,$2,$3,'Mensalidade',5990)`, [link.rows[0]!.id, projectId, month.rows[0]!.id]);
    await recordExternalAsaasPayment({ event_at: '2026-11-18T10:00:00Z' }, pix({ value: 60 }), 'RECEIVED');
    return { projectId, monthId: month.rows[0]!.id, linkId: link.rows[0]!.id };
  }
  const reconcileMonth = (projectId: string, monthId: string) => app.inject({ method: 'POST',
    url: '/finance/external-payments/pay_pix/reconcile', payload: { clientId, lines: [
      { kind: 'settled', subscriptionPaymentId: monthId, amountCents: 5990 },
      { kind: 'ignored', projectId, amountCents: 10 },
    ] } });

  it('baixa a propria mensalidade de R$59,90, ignora R$0,10 e preserva cobranca recebida', async () => {
    const s = await setup('pay_pix');
    const context = await app.inject({ url: `/finance/external-payments/pay_pix/context?clientId=${clientId}` });
    expect(context.statusCode, context.body).toBe(200);
    expect(context.json().openMonths.find((m: { id: string }) => m.id === s.monthId).issued).toBe(false);
    const done = await reconcileMonth(s.projectId, s.monthId);
    expect(done.statusCode, done.body).toBe(200);
    const month = await state.db.query<{ status: string; source: string; asaas_payment_id: string }>(
      'select status, source, asaas_payment_id from subscription_payments where id = $1', [s.monthId]);
    expect(month.rows[0]).toMatchObject({ status: 'received', source: 'asaas', asaas_payment_id: 'pay_pix' });
    const link = await state.db.query<{ status: string }>('select status from finance_client_links where id = $1', [s.linkId]);
    expect(link.rows[0]!.status).toBe('paid');
    expect(state.deletePayment).not.toHaveBeenCalled();
    expect((await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/undo' })).json().error)
      .toBe('mensalidade-ja-movimentada');
  });

  it('pagamento diferente quita o link Tenka sem metodo, e desfazer reabre a baixa e encerra o link', async () => {
    const s = await setup(null);
    expect((await reconcileMonth(s.projectId, s.monthId)).statusCode).toBe(200);
    expect((await state.db.query<{ status: string }>('select status from finance_client_links where id = $1', [s.linkId])).rows[0]!.status).toBe('paid');
    expect((await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/undo' })).statusCode).toBe(200);
    expect((await state.db.query<{ status: string }>('select status from subscription_payments where id = $1', [s.monthId])).rows[0]!.status).toBe('pending');
    expect((await state.db.query<{ status: string }>('select status from finance_client_links where id = $1', [s.linkId])).rows[0]!.status).toBe('revoked');
    expect(state.deletePayment).not.toHaveBeenCalled();
  });

  it('Pix escolhido mas ainda sem cobranca gerada: recusa e nao mexe no link', async () => {
    const s = await setup(null, 'pix');
    expect((await reconcileMonth(s.projectId, s.monthId)).json().error).toBe('cobranca-em-link-do-cliente');
    expect((await state.db.query<{ status: string }>('select status from finance_client_links where id = $1', [s.linkId])).rows[0]!.status).toBe('open');
  });

  it('cartao escolhido sem pagamento: expira o checkout, quita a mensalidade e o link', async () => {
    mp.listPayments.mockClear(); mp.expire.mockClear();
    const s = await setup(null, 'card');
    await state.db.query(`update finance_client_links set checkout_state = 'ready', mp_preference_id = 'pref_1' where id = $1`, [s.linkId]);
    expect((await reconcileMonth(s.projectId, s.monthId)).statusCode).toBe(200);
    expect(mp.expire).toHaveBeenCalledWith('pref_1');
    expect((await state.db.query<{ status: string }>('select status from finance_client_links where id = $1', [s.linkId])).rows[0]!.status).toBe('paid');
  });

  it('cartao com pagamento em analise no Mercado Pago: recusa, seria pagamento em dobro', async () => {
    mp.listPayments.mockResolvedValueOnce([{ status: 'in_process' }]);
    const s = await setup(null, 'card');
    await state.db.query(`update finance_client_links set checkout_state = 'ready' where id = $1`, [s.linkId]);
    expect((await reconcileMonth(s.projectId, s.monthId)).json().error).toBe('link-ja-pago');
    expect((await state.db.query<{ status: string }>('select status from finance_client_links where id = $1', [s.linkId])).rows[0]!.status).toBe('open');
  });

  it('nao inventa saldo para mensalidade parcialmente paga', async () => {
    const s = await setup(null);
    const partial = await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/reconcile',
      payload: { clientId, lines: [
        { kind: 'settled', subscriptionPaymentId: s.monthId, amountCents: 5000 },
        { kind: 'ignored', projectId: s.projectId, amountCents: 1000 },
      ] } });
    expect(partial.json().error).toBe('valor-diferente-da-cobranca');
    expect((await state.db.query<{ status: string }>('select status from finance_client_links where id = $1', [s.linkId])).rows[0]!.status).toBe('open');
  });
  it('nao usa pagamento diferente para quitar mensalidade emitida no provedor', async () => {
    const s = await setup('pay_other');
    expect((await reconcileMonth(s.projectId, s.monthId)).json().error).toBe('cobranca-emitida');
    expect((await state.db.query<{ status: string }>('select status from finance_client_links where id = $1', [s.linkId])).rows[0]!.status).toBe('open');
  });
});
describe('projeto criado a partir do Pix', () => {
  it('nasce com a entrada paga pelo Pix e o restante em aberto', async () => {
    await recordExternalAsaasPayment({ event_at: '2026-11-12T10:00:00Z' }, pix({ value: 60 }), 'RECEIVED');
    const project = await state.db.query<{ id: string }>(
      `insert into projects(name,due_date,client_id,value_cents) values ('Site','2099-01-01',$1,40000) returning id`, [clientId]);
    const started = await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/start-project',
      payload: { projectId: project.rows[0]!.id } });
    expect(started.json()).toEqual({ paidCents: 6000, remainingCents: 34000 });
    const stages = await state.db.query<{ name: string; amount_cents: number; status: string }>(
      'select name, amount_cents, status from project_payments order by position');
    expect(stages.rows).toEqual([{ name: 'Entrada', amount_cents: 6000, status: 'paid' },
      { name: 'Restante', amount_cents: 34000, status: 'pending' }]);
    const item = await state.db.query<{ resolution: string }>('select resolution from asaas_external_payments');
    expect(item.rows[0]!.resolution).toBe('linked');
    const totals = await receiptTotals(state.db as never, '2026-11-01', '2026-12-01', 'America/Sao_Paulo');
    expect(totals).toMatchObject({ projects: 6000, external: 0, unreconciled: 0 });
  });
});

describe('Pix que paga etapa, serviço novo e mensalidade reajustada', () => {
  it('quita a etapa, cancelada ou não, cria o serviço e reajusta a mensalidade numa conciliação só', async () => {
    const project = await state.db.query<{ id: string }>(
      `insert into projects(name,due_date,client_id,value_cents,monthly_fee_cents) values ('Site','2099-01-01',$1,30000,6000) returning id`, [clientId]);
    const projectId = project.rows[0]!.id;
    const stages = await state.db.query<{ id: string }>(
      `insert into project_payments(project_id,name,amount_cents,status,position,due_date,sync_status)
       values ($1,'Etapa 1',3000,'cancelled',1,'2026-11-09','synced'), ($1,'Etapa 2',27000,'pending',2,'2026-11-16','local')
       returning id`, [projectId]);
    await state.db.query(`update project_payments set asaas_payment_id = 'pay_cancelada' where id = $1`, [stages.rows[0]!.id]);
    const sub = await state.db.query<{ id: string }>(
      `insert into project_subscriptions (project_id, amount_cents, due_day, next_due_date, first_due_date,
         status, app_managed, hosting_status, service_name, frequency, external_reference)
       values ($1,6000,9,'2026-12-09','2026-11-09','inactive',false,'legacy','','monthly',$2) returning id`,
      [projectId, `project-subscription:${projectId}`]);
    await recordExternalAsaasPayment({ event_at: '2026-11-18T10:00:00Z' }, pix({ value: 480, paymentDate: '2026-11-18' }), 'RECEIVED');
    const context = await app.inject({ url: `/finance/external-payments/pay_pix/context?clientId=${clientId}` });
    expect(context.json().openStages.map((s: { name: string; issued: boolean }) => [s.name, s.issued]))
      .toEqual([['Etapa 1', false], ['Etapa 2', false]]);
    const done = await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/reconcile', payload: { clientId, lines: [
      { kind: 'settled', projectPaymentId: stages.rows[0]!.id, amountCents: 3000 },
      { kind: 'settled', projectPaymentId: stages.rows[1]!.id, amountCents: 27000 },
      { kind: 'service', projectId, serviceName: 'Domínio', frequency: 'annual', amountCents: 8000 },
      { kind: 'created', subscriptionId: sub.rows[0]!.id, competence: '2026-11', amountCents: 10000,
        updateSubscription: true, subscriptionDescription: 'Hospedagem + Google Meu Negócio' },
    ] } });
    expect(done.statusCode, done.body).toBe(200);
    const stage1 = await state.db.query<{ status: string; asaas_payment_id: string | null }>(
      'select status, asaas_payment_id from project_payments where id = $1', [stages.rows[0]!.id]);
    expect(stage1.rows[0]).toEqual({ status: 'paid', asaas_payment_id: null });
    const service = await state.db.query<{ name: string; next_due_date: string; status: string }>(
      'select name, next_due_date::text, status from client_services');
    expect(service.rows[0]).toEqual({ name: 'Domínio', next_due_date: '2027-11-18', status: 'active' });
    const updated = await state.db.query<{ amount_cents: number; service_name: string }>(
      'select amount_cents, service_name from project_subscriptions where id = $1', [sub.rows[0]!.id]);
    expect(updated.rows[0]).toEqual({ amount_cents: 10000, service_name: 'Hospedagem + Google Meu Negócio' });
    const totals = await receiptTotals(state.db as never, '2026-11-01', '2026-12-01', 'America/Sao_Paulo');
    expect(totals).toMatchObject({ projects: 30000, subscriptions: 18000, external: 0, unreconciled: 0 });
  });
});

describe('projeto criado com outro cliente (pessoa pagou, projeto é da empresa)', () => {
  it('adota o cliente do projeto escolhido e monta entrada e restante', async () => {
    await recordExternalAsaasPayment({ event_at: '2026-11-23T10:00:00Z' }, pix({ value: 60 }), 'RECEIVED');
    const company = await state.db.query<{ id: string }>(`insert into clients(name) values ('Empresa') returning id`);
    const project = await state.db.query<{ id: string }>(
      `insert into projects(name,due_date,client_id,value_cents) values ('Site','2099-01-01',$1,40000) returning id`, [company.rows[0]!.id]);
    const started = await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/start-project',
      payload: { projectId: project.rows[0]!.id } });
    expect(started.statusCode, started.body).toBe(200);
    expect(started.json()).toEqual({ paidCents: 6000, remainingCents: 34000 });
    const item = await state.db.query<{ client_id: string; resolution: string }>('select client_id, resolution from asaas_external_payments');
    expect(item.rows[0]).toEqual({ client_id: company.rows[0]!.id, resolution: 'linked' });
  });
});

describe('pagamento parcial de etapa e ajuste do valor do projeto', () => {
  it('quita parte da etapa, cria o saldo em aberto e depois ajusta o total sem tocar no pago', async () => {
    const project = await state.db.query<{ id: string }>(
      `insert into projects(name,due_date,client_id,value_cents,financial_plan_status) values ('Site','2099-01-01',$1,30000,'active') returning id`, [clientId]);
    const projectId = project.rows[0]!.id;
    const stages = await state.db.query<{ id: string }>(
      `insert into project_payments(project_id,name,amount_cents,status,position,due_date,sync_status,payment_date)
       values ($1,'Etapa 1',3000,'paid',1,'2026-11-09','local','2026-11-04'), ($1,'Etapa 2',27000,'pending',2,'2026-11-16','local',null)
       returning id`, [projectId]);
    await recordExternalAsaasPayment({ event_at: '2026-11-18T10:00:00Z' }, pix({ value: 250, paymentDate: '2026-11-18' }), 'RECEIVED');
    const done = await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/reconcile', payload: { clientId,
      lines: [{ kind: 'settled', projectPaymentId: stages.rows[1]!.id, amountCents: 25000 }] } });
    expect(done.statusCode, done.body).toBe(200);
    const plan = async () => (await state.db.query<{ name: string; amount_cents: number; status: string }>(
      `select name, amount_cents, status from project_payments where project_id = $1 order by position`, [projectId])).rows;
    expect(await plan()).toEqual([{ name: 'Etapa 1', amount_cents: 3000, status: 'paid' },
      { name: 'Etapa 2', amount_cents: 25000, status: 'paid' },
      { name: 'Saldo de Etapa 2', amount_cents: 2000, status: 'pending' }]);

    const lower = await app.inject({ method: 'POST', url: `/projects/${projectId}/adjust-value`, payload: { valueCents: 28000 } });
    expect(lower.statusCode, lower.body).toBe(200);
    expect((await plan()).map((r) => r.name)).toEqual(['Etapa 1', 'Etapa 2']);
    const tooLow = await app.inject({ method: 'POST', url: `/projects/${projectId}/adjust-value`, payload: { valueCents: 20000 } });
    expect(tooLow.json().error).toBe('abaixo-do-pago');
  });
});

describe('diferença da etapa paga em parte e desfazer conciliação', () => {
  async function site() {
    const project = await state.db.query<{ id: string }>(
      `insert into projects(name,due_date,client_id,value_cents,monthly_fee_cents,financial_plan_status)
       values ('Site','2099-01-01',$1,30000,6000,'active') returning id`, [clientId]);
    const projectId = project.rows[0]!.id;
    const stages = await state.db.query<{ id: string }>(
      `insert into project_payments(project_id,name,amount_cents,status,position,due_date,sync_status)
       values ($1,'Etapa 1',3000,'cancelled',1,'2026-11-09','local'), ($1,'Etapa 2',27000,'pending',2,'2026-11-16','local')
       returning id`, [projectId]);
    await state.db.query(`update project_payments set provider_status = 'DELETED' where id = $1`, [stages.rows[0]!.id]);
    const sub = await state.db.query<{ id: string }>(
      `insert into project_subscriptions (project_id, amount_cents, due_day, next_due_date, first_due_date,
         status, app_managed, hosting_status, service_name, frequency, external_reference)
       values ($1,6000,9,'2026-12-09','2026-11-09','inactive',false,'legacy','Hospedagem','monthly',$2) returning id`,
      [projectId, `project-subscription:${projectId}`]);
    return { projectId, etapa1: stages.rows[0]!.id, etapa2: stages.rows[1]!.id, subscriptionId: sub.rows[0]!.id };
  }
  const plan = async (projectId: string) => (await state.db.query<{ name: string; amount_cents: number; status: string }>(
    'select name, amount_cents, status from project_payments where project_id = $1 order by position', [projectId])).rows;
  const reconcile = (lines: unknown[]) => app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/reconcile',
    payload: { clientId, lines } });

  it('diferença dispensada reduz a etapa e o valor do projeto; paga antes fica paga na data', async () => {
    const s = await site();
    await recordExternalAsaasPayment({ event_at: '2026-11-18T10:00:00Z' }, pix({ value: 250, paymentDate: '2026-11-18' }), 'RECEIVED');
    const done = await reconcile([{ kind: 'settled', projectPaymentId: s.etapa2, amountCents: 25000, remainder: 'paid_before', remainderPaidOn: '2026-11-09' }]);
    expect(done.statusCode, done.body).toBe(200);
    expect(await plan(s.projectId)).toEqual([{ name: 'Etapa 1', amount_cents: 3000, status: 'cancelled' },
      { name: 'Etapa 2', amount_cents: 25000, status: 'paid' }, { name: 'Saldo de Etapa 2', amount_cents: 2000, status: 'paid' }]);
    expect((await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/undo' })).statusCode).toBe(200);
    expect(await plan(s.projectId)).toEqual([{ name: 'Etapa 1', amount_cents: 3000, status: 'cancelled' },
      { name: 'Etapa 2', amount_cents: 27000, status: 'pending' }]);
    const waived = await reconcile([{ kind: 'settled', projectPaymentId: s.etapa2, amountCents: 25000, remainder: 'waived' }]);
    expect(waived.statusCode, waived.body).toBe(200);
    const value = await state.db.query<{ value_cents: number }>('select value_cents from projects where id = $1', [s.projectId]);
    expect(value.rows[0]!.value_cents).toBe(28000);
  });

  it('desfaz conciliação completa: etapas, serviço, mensalidade reajustada e Pix volta a conciliar', async () => {
    const s = await site();
    await recordExternalAsaasPayment({ event_at: '2026-11-18T10:00:00Z' }, pix({ value: 390, paymentDate: '2026-11-18' }), 'RECEIVED');
    const done = await reconcile([
      { kind: 'settled', projectPaymentId: s.etapa1, amountCents: 3000 },
      { kind: 'settled', projectPaymentId: s.etapa2, amountCents: 18000 },
      { kind: 'service', projectId: s.projectId, serviceName: 'Domínio', frequency: 'annual', amountCents: 8000 },
      { kind: 'created', subscriptionId: s.subscriptionId, competence: '2026-11', amountCents: 10000,
        updateSubscription: true, subscriptionDescription: 'Hospedagem + GMN' },
    ]);
    expect(done.statusCode, done.body).toBe(200);
    const undone = await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/undo' });
    expect(undone.statusCode, undone.body).toBe(200);
    expect(await plan(s.projectId)).toEqual([{ name: 'Etapa 1', amount_cents: 3000, status: 'cancelled' },
      { name: 'Etapa 2', amount_cents: 27000, status: 'pending' }]);
    const leftovers = await state.db.query<{ services: number; payments: number }>(
      'select (select count(*)::int from client_services) as services, (select count(*)::int from subscription_payments) as payments');
    expect(leftovers.rows[0]).toEqual({ services: 0, payments: 0 });
    const sub = await state.db.query<{ amount_cents: number; service_name: string }>(
      'select amount_cents, service_name from project_subscriptions where id = $1', [s.subscriptionId]);
    expect(sub.rows[0]).toEqual({ amount_cents: 6000, service_name: 'Hospedagem' });
    const item = await state.db.query<{ resolution: string }>('select resolution from asaas_external_payments');
    expect(item.rows[0]!.resolution).toBe('pending');
  });

  it('conciliação antiga (sem registro do antes) também desfaz, juntando o saldo de volta', async () => {
    const s = await site();
    await recordExternalAsaasPayment({ event_at: '2026-11-18T10:00:00Z' }, pix({ value: 220, paymentDate: '2026-11-18' }), 'RECEIVED');
    expect((await reconcile([{ kind: 'settled', projectPaymentId: s.etapa2, amountCents: 22000 }])).statusCode).toBe(200);
    await state.db.exec('update external_payment_allocations set undo = null');
    expect((await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/undo' })).statusCode).toBe(200);
    expect(await plan(s.projectId)).toEqual([{ name: 'Etapa 1', amount_cents: 3000, status: 'cancelled' },
      { name: 'Etapa 2', amount_cents: 27000, status: 'pending' }]);
  });
});


describe('crédito do excedente externo', () => {
  it('guarda 10 centavos, aplica explicitamente e permite desfazer antes da conciliação original', async () => {
    const project = await state.db.query<{ id: string }>(
      `insert into projects(name,due_date,client_id,value_cents,financial_plan_status)
       values ('Site','2099-01-01',$1,6990,'active') returning id`, [clientId]);
    const projectId = project.rows[0]!.id;
    const stages = await state.db.query<{ id: string }>(
      `insert into project_payments(project_id,name,amount_cents,status,position,due_date,sync_status)
       values ($1,'Entrada',5990,'pending',1,'2026-11-16','local'),
              ($1,'Futura',1000,'pending',2,'2026-12-16','local') returning id`, [projectId]);
    await recordExternalAsaasPayment({ event_at: '2026-11-18T10:00:00Z' }, pix({ value: 60 }), 'RECEIVED');
    const done = await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/reconcile',
      payload: { clientId, lines: [
        { kind: 'settled', projectPaymentId: stages.rows[0]!.id, amountCents: 5990 },
        { kind: 'credit', projectId, amountCents: 10 },
      ] } });
    expect(done.statusCode, done.body).toBe(200);
    const listed = await app.inject({ url: '/finance/credits' });
    expect(listed.statusCode, listed.body).toBe(200);
    const credit = listed.json().items[0];
    expect(Number(credit.remaining_cents)).toBe(10);
    expect(listed.json().targets.some((target: { id: string }) => target.id === stages.rows[1]!.id)).toBe(true);
    const applied = await app.inject({ method: 'POST', url: `/finance/credits/${credit.id}/apply`,
      payload: { projectPaymentId: stages.rows[1]!.id, amountCents: 10 } });
    expect(applied.statusCode, applied.body).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/undo' })).statusCode).toBe(409);
    const application = (await app.inject({ url: '/finance/credits' })).json().applications[0];
    const undone = await app.inject({ method: 'POST', url: `/finance/credits/applications/${application.id}/undo` });
    expect(undone.statusCode, undone.body).toBe(200);
    const remaining = (await app.inject({ url: '/finance/credits' })).json().items[0];
    expect(Number(remaining.remaining_cents)).toBe(10);
    expect((await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/undo' })).statusCode).toBe(200);
  });

  it('bloqueia credito estornado e preserva aplicacao ja consumida para revisao', async () => {
    const project = await state.db.query<{ id: string }>(
      `insert into projects(name,due_date,client_id,value_cents) values ('Site','2099-01-01',$1,7000) returning id`, [clientId]);
    const projectId = project.rows[0]!.id;
    const stages = await state.db.query<{ id: string }>(
      `insert into project_payments(project_id,name,amount_cents,status,position,due_date)
       values ($1,'Entrada',5990,'pending',1,'2026-11-16'),($1,'Futura',1000,'pending',2,'2026-12-16') returning id`, [projectId]);
    await recordExternalAsaasPayment({ event_at: '2026-11-18T10:00:00Z' }, pix({ value: 60 }), 'RECEIVED');
    expect((await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/reconcile', payload: { clientId,
      lines: [{ kind: 'settled', projectPaymentId: stages.rows[0]!.id, amountCents: 5990 },
        { kind: 'credit', projectId, amountCents: 10 }] } })).statusCode).toBe(200);
    const credit = (await app.inject({ url: '/finance/credits' })).json().items[0];
    await state.db.query(`update asaas_external_payments set provider_status = 'REFUNDED'`);
    const blocked = await app.inject({ method: 'POST', url: `/finance/credits/${credit.id}/apply`,
      payload: { projectPaymentId: stages.rows[1]!.id, amountCents: 10 } });
    expect(blocked.statusCode).toBe(409);
    expect((await state.db.query('select 1 from external_credit_applications')).rows).toHaveLength(0);
    await state.db.query(`update asaas_external_payments set provider_status = 'RECEIVED'`);
    expect((await app.inject({ method: 'POST', url: `/finance/credits/${credit.id}/apply`,
      payload: { projectPaymentId: stages.rows[1]!.id, amountCents: 10 } })).statusCode).toBe(200);
    await state.db.query(`update asaas_external_payments set provider_status = 'REFUNDED'`);
    expect((await state.db.query('select 1 from external_credit_applications')).rows).toHaveLength(1);
    expect((await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/undo' })).statusCode).toBe(409);
    expect((await app.inject({ url: '/finance/credits' })).json().items[0].available).toBe(false);
  });

  it('recusa undo de mensalidade quitada que foi movimentada depois', async () => {
    const project = await state.db.query<{ id: string }>(
      `insert into projects(name,due_date,client_id,value_cents) values ('Site','2099-01-01',$1,5990) returning id`, [clientId]);
    const month = await state.db.query<{ id: string }>(
      `insert into subscription_payments(project_id,competence,amount_cents,due_date,status,source)
       values ($1,'2026-11-01',5990,'2026-11-16','pending','manual') returning id`, [project.rows[0]!.id]);
    await recordExternalAsaasPayment({ event_at: '2026-11-18T10:00:00Z' }, pix({ value: 59.9 }), 'RECEIVED');
    expect((await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/reconcile',
      payload: { clientId, lines: [{ kind: 'settled', subscriptionPaymentId: month.rows[0]!.id, amountCents: 5990 }] } })).statusCode).toBe(200);
    await state.db.query(`update subscription_payments set status = 'refunded' where id = $1`, [month.rows[0]!.id]);
    const undo = await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/undo' });
    expect(undo.json().error).toBe('mensalidade-ja-movimentada');
    expect((await state.db.query<{ status: string }>(`select status from subscription_payments where id = $1`,
      [month.rows[0]!.id])).rows[0]!.status).toBe('refunded');
  });

  it('nao aceita outro comprovante em etapa quitada por credito nem desfaz mensalidade movimentada', async () => {
    const project = await state.db.query<{ id: string }>(
      `insert into projects(name,due_date,client_id,value_cents) values ('Site','2099-01-01',$1,7000) returning id`, [clientId]);
    const projectId = project.rows[0]!.id;
    const stages = await state.db.query<{ id: string }>(
      `insert into project_payments(project_id,name,amount_cents,status,position,due_date)
       values ($1,'Entrada',5990,'pending',1,'2026-11-16'),($1,'Futura',1000,'pending',2,'2026-12-16') returning id`, [projectId]);
    await recordExternalAsaasPayment({ event_at: '2026-11-18T10:00:00Z' }, pix({ value: 60 }), 'RECEIVED');
    expect((await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/reconcile', payload: { clientId,
      lines: [{ kind: 'settled', projectPaymentId: stages.rows[0]!.id, amountCents: 5990 },
        { kind: 'credit', projectId, amountCents: 10 }] } })).statusCode).toBe(200);
    const credit = (await app.inject({ url: '/finance/credits' })).json().items[0];
    expect((await app.inject({ method: 'POST', url: `/finance/credits/${credit.id}/apply`,
      payload: { projectPaymentId: stages.rows[1]!.id, amountCents: 10 } })).statusCode).toBe(200);
    await recordExternalAsaasPayment({ event_at: '2026-11-19T10:00:00Z' }, pix({ id: 'pay_other', value: 10 }), 'RECEIVED');
    const context = (await app.inject({ url: `/finance/external-payments/pay_other/context?clientId=${clientId}` })).json();
    expect(context.paidStages.some((stage: { id: string }) => stage.id === stages.rows[1]!.id)).toBe(false);
    const duplicate = await app.inject({ method: 'POST', url: '/finance/external-payments/pay_other/reconcile',
      payload: { clientId, lines: [{ kind: 'existing', projectPaymentId: stages.rows[1]!.id, amountCents: 1000 }] } });
    expect(duplicate.json().error).toBe('cobranca-ja-comprovada');
    const application = (await app.inject({ url: '/finance/credits' })).json().applications[0];
    expect((await app.inject({ method: 'POST', url: `/finance/credits/applications/${application.id}/undo` })).statusCode).toBe(200);
  });
});

describe('Pix direto que paga cobrança de um link aberto', () => {
  // Caso real: hospedagem de R$ 59,90 no link do mês, Pix do link já gerado no
  // Asaas, e o cliente manda o Pix direto para a chave.
  async function linkWithPix(items: number[] = [5990]) {
    const project = await state.db.query<{ id: string }>(
      `insert into projects(name, due_date, client_id, value_cents) values ('Site','2099-01-01',$1,100000) returning id`, [clientId]);
    const projectId = project.rows[0]!.id;
    const payments: string[] = [];
    for (const [index, amount] of items.entries()) {
      const sp = await state.db.query<{ id: string }>(
        `insert into subscription_payments (project_id, competence, amount_cents, due_date, status, source)
         values ($1, $2::date, $3, '2026-12-10', 'pending', 'manual') returning id`,
        [projectId, `2026-${String(12 - index).padStart(2, '0')}-01`, amount]);
      payments.push(sp.rows[0]!.id);
    }
    const total = items.reduce((a, b) => a + b, 0);
    const batch = await state.db.query<{ id: string }>(
      `insert into client_billing_batches (client_id, anchor_project_id, due_date, amount_cents, billing_type, status,
         asaas_payment_id, external_reference, payment_url)
       values ($1, $2, '2026-12-10', $3, 'PIX', 'synced', 'pay_link', 'finance-client-link-batch:t', 'https://asaas.test/link')
       returning id`, [clientId, projectId, total]);
    const link = await state.db.query<{ id: string }>(
      `insert into finance_client_links (client_id, status, method, checkout_state, billing_batch_id, total_cents)
       values ($1, 'open', 'pix', 'ready', $2, $3) returning id`, [clientId, batch.rows[0]!.id, total]);
    for (const [index, id] of payments.entries()) {
      await state.db.query(`insert into finance_client_link_items (link_id, project_id, subscription_payment_id, description, amount_cents)
        values ($1, $2, $3, 'Hospedagem', $4)`, [link.rows[0]!.id, projectId, id, items[index]]);
      await state.db.query(`insert into client_billing_batch_items (batch_id, project_id, kind, subscription_payment_id, amount_cents)
        values ($1, $2, 'subscription', $3, $4)`, [batch.rows[0]!.id, projectId, id, items[index]]);
    }
    return { projectId, payments, linkId: link.rows[0]!.id, batchId: batch.rows[0]!.id };
  }
  const reconcile = (lines: unknown[]) => app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/reconcile',
    payload: { clientId, lines } });
  const linkState = async (id: string) => (await state.db.query<{ status: string; method: string | null }>(
    'select status, method from finance_client_links where id = $1', [id])).rows[0];
  const events = async (id: string) => (await state.db.query<{ kind: string }>(
    'select kind from finance_client_link_events where link_id = $1 order by created_at, kind', [id])).rows.map((r) => r.kind);

  it('quita a cobrança, apaga o Pix pendente do link no Asaas e dá o link como pago', async () => {
    const s = await linkWithPix();
    await recordExternalAsaasPayment({ event_at: '2026-12-02T10:00:00Z' }, pix({ value: 59.9, paymentDate: '2026-12-02' }), 'RECEIVED');
    const done = await reconcile([{ kind: 'settled', subscriptionPaymentId: s.payments[0], amountCents: 5990 }]);
    expect(done.statusCode, done.body).toBe(200);
    expect(state.deletePayment).toHaveBeenCalledWith('pay_link');
    const sp = await state.db.query<{ status: string; payment_date: string }>(
      'select status, payment_date::text from subscription_payments where id = $1', [s.payments[0]]);
    expect(sp.rows[0]).toEqual({ status: 'legacy_paid', payment_date: '2026-12-02' });
    expect(await linkState(s.linkId)).toEqual({ status: 'paid', method: null });
    expect(await events(s.linkId)).toEqual(expect.arrayContaining(['method_reset', 'item_paid_outside', 'paid']));
    const batch = await state.db.query<{ status: string }>('select status from client_billing_batches where id = $1', [s.batchId]);
    expect(batch.rows[0]!.status).toBe('cancelled');

    // Desfazer: a cobrança volta a abrir e o link fica encerrado (sai outro pela Cobranças).
    expect((await app.inject({ method: 'POST', url: '/finance/external-payments/pay_pix/undo' })).statusCode).toBe(200);
    const back = await state.db.query<{ status: string }>('select status from subscription_payments where id = $1', [s.payments[0]]);
    expect(back.rows[0]!.status).toBe('pending');
    expect((await linkState(s.linkId))!.status).toBe('revoked');
  });

  it('Pix do link já pago no Asaas: recusa, seria pagamento em dobro', async () => {
    const s = await linkWithPix();
    state.getPayment.mockResolvedValueOnce({ id: 'pay_link', status: 'RECEIVED' });
    await recordExternalAsaasPayment({ event_at: '2026-12-02T10:00:00Z' }, pix({ value: 59.9, paymentDate: '2026-12-02' }), 'RECEIVED');
    const refused = await reconcile([{ kind: 'settled', subscriptionPaymentId: s.payments[0], amountCents: 5990 }]);
    expect(refused.json().error).toBe('link-ja-pago');
    expect(state.deletePayment).not.toHaveBeenCalled();
    expect((await linkState(s.linkId))!.status).toBe('open');
  });

  it('paga só parte do link: o Pix do link sai e o link fica aberto com o que falta', async () => {
    const s = await linkWithPix([5990, 5990]);
    await recordExternalAsaasPayment({ event_at: '2026-12-02T10:00:00Z' }, pix({ value: 59.9, paymentDate: '2026-12-02' }), 'RECEIVED');
    const done = await reconcile([{ kind: 'settled', subscriptionPaymentId: s.payments[0], amountCents: 5990 }]);
    expect(done.statusCode, done.body).toBe(200);
    expect(state.deletePayment).toHaveBeenCalledWith('pay_link');
    // Aberto e sem forma escolhida: o cliente escolhe de novo, já só com o que falta.
    expect(await linkState(s.linkId)).toEqual({ status: 'open', method: null });
  });
});
