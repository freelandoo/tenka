import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify, { type FastifyRequest } from 'fastify';
import { PGlite, type Extension } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  createPreference: vi.fn(async () => ({ id: 'pref-1', init_point: 'https://mp.test/checkout/1' })),
  listPayments: vi.fn(async (): Promise<Array<{ status: string }>> => []),
  expirePreference: vi.fn(async () => ({})),
  asaasPayment: vi.fn(async (): Promise<{ id: string; status: string; deleted?: boolean } | null> => null),
  asaasDelete: vi.fn(async () => ({ deleted: true, id: 'x' })),
}));
vi.mock('../db/pool', () => {
  const db = { query: async (sql: string, args?: unknown[]) => {
    const result = await state.db.query(sql, args);
    return { ...result, rowCount: result.affectedRows ?? result.rows.length };
  } };
  return { getPool: () => db,
    // Como em produção: cada withActor é uma transação (o cartão usa savepoint).
    withActor: async (_actor: unknown, fn: (client: typeof db) => Promise<unknown>) => {
      await db.query('begin');
      try { const result = await fn(db); await db.query('commit'); return result; }
      catch (error) { await db.query('rollback'); throw error; }
    } };
});
vi.mock('../auth/middleware', () => ({ adminOnly: {} }));
vi.mock('../env', () => ({ hasAsaas: true }));
vi.mock('../finance/worker', () => ({ financeWorker: { kick: vi.fn() } }));
vi.mock('../finance/asaas', () => ({
  AsaasError: class AsaasError extends Error { constructor(m: string, readonly status: number) { super(m); } },
  asaas: { findSubscription: vi.fn(async () => null), getPayment: state.asaasPayment, findPayment: state.asaasPayment,
    deletePayment: state.asaasDelete },
}));
vi.mock('../payments/mercadopago', async () => {
  const actual = await vi.importActual<typeof import('../payments/mercadopago')>('../payments/mercadopago');
  return { ...actual, createPreference: state.createPreference, mpConfig: () => ({ accessToken: 'TEST' }),
    listPaymentsByExternalReference: state.listPayments, expirePreference: state.expirePreference };
});

import { financeClientLinkRoutes } from './financeClientLinks';
import { applyMpClientLinkPayment, ensureClientMonthlyLink, issueDueClientLinkInstallments } from '../finance/clientLinks';

let app: ReturnType<typeof Fastify>;
let clientId: string;
let projectId: string;
let stageId: string;
let subscriptionId: string;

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
  await app.register(financeClientLinkRoutes);
}, 60_000);

afterAll(async () => { await app.close(); await state.db.close(); });

beforeEach(async () => {
  state.createPreference.mockClear();
  const client = await state.db.query<{ id: string }>(
    `insert into clients(name, email, cpf_cnpj) values ('Cliente Link', 'link-' || gen_random_uuid() || '@example.com', '52998224725') returning id`);
  clientId = client.rows[0]!.id;
  const project = await state.db.query<{ id: string }>(
    `insert into projects(name,due_date,client_id,value_cents,monthly_fee_cents) values ('Site','2099-01-01',$1,30000,10000) returning id`, [clientId]);
  projectId = project.rows[0]!.id;
  const stages = await state.db.query<{ id: string }>(
    `insert into project_payments(project_id,name,amount_cents,status,position,due_date,sync_status)
     values ($1,'Etapa 2',27000,'pending',1,null,'local'), ($1,'Emitida',3000,'pending',2,null,'synced') returning id`, [projectId]);
  stageId = stages.rows[0]!.id;
  await state.db.query(`update project_payments set asaas_payment_id = 'pay_' || gen_random_uuid() where id = $1`, [stages.rows[1]!.id]);
  const sub = await state.db.query<{ id: string }>(
    `insert into project_subscriptions (project_id, amount_cents, due_day, next_due_date, status, app_managed,
       hosting_status, service_name, frequency, external_reference, tracking_only, first_due_date)
     values ($1, 10000, 10, current_date, 'active', true, 'legacy', 'Hospedagem', 'monthly', $2, true, current_date) returning id`,
    [projectId, `project-subscription:${projectId}`]);
  subscriptionId = sub.rows[0]!.id;
});

const create = (items: string[]) => app.inject({ method: 'POST', url: '/admin/finance/client-links', payload: { clientId, items } });
const tokenOf = (url: string) => url.split('/').at(-1)!;

describe('link de cobrança do cliente', () => {
  it('lista só o que pode entrar e cria o link lançando a mensalidade acompanhada', async () => {
    const candidates = (await app.inject({ url: `/admin/finance/client-links/candidates?clientId=${clientId}` })).json().items;
    const keys = candidates.map((c: { key: string }) => c.key);
    expect(keys).toContain(`pp:${stageId}`);
    expect(keys.some((k: string) => k.startsWith(`sub:${subscriptionId}:`))).toBe(true);
    expect(keys.filter((k: string) => k.startsWith('pp:'))).toHaveLength(1);
    const listed = (await app.inject({ url: `/admin/finance/client-links/candidates?clientId=${clientId}` })).json();
    expect(listed.excluded).toMatchObject([{ projectName: 'Site', description: 'Emitida', amountCents: 3000 }]);
    expect(listed.excluded[0].reason).toMatch(/Já emitida/);
    const monthKey = keys.find((k: string) => k.startsWith('sub:'));
    const created = await create([`pp:${stageId}`, monthKey]);
    expect(created.statusCode, created.body).toBe(201);
    const pending = await state.db.query<{ status: string; amount_cents: number }>(
      'select status, amount_cents from subscription_payments where project_id = $1', [projectId]);
    expect(pending.rows).toEqual([{ status: 'pending', amount_cents: 10000 }]);
    // Montar de novo com um item do link ainda sem escolha: junta no novo e revoga o antigo.
    const relisted = (await app.inject({ url: `/admin/finance/client-links/candidates?clientId=${clientId}` })).json().items;
    expect(relisted.find((c: { key: string }) => c.key === `pp:${stageId}`).inOpenLink).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const again = await create([`pp:${stageId}`]);
    expect(again.statusCode, again.body).toBe(201);
    const old = await state.db.query<{ status: string }>('select status from finance_client_links where id = $1', [created.json().id]);
    expect(old.rows[0]!.status).toBe('revoked');
    const events = await state.db.query<{ detail: { reason?: string } }>(
      `select detail from finance_client_link_events where link_id = $1 and kind = 'revoked'`, [created.json().id]);
    expect(events.rows[0]!.detail.reason).toBe('reagrupado');

    // Cliente já escolheu como pagar no link: o item fica preso e aparece em "Não entram aqui".
    await state.db.query(`update finance_client_links set method = 'card' where id = $1`, [again.json().id]);
    const blocked = await create([`pp:${stageId}`]);
    expect(blocked.json().error).toBe('itens-indisponiveis');
    const after = (await app.inject({ url: `/admin/finance/client-links/candidates?clientId=${clientId}` })).json();
    expect(after.excluded.find((e: { description: string }) => e.description === 'Etapa 2').reason).toMatch(/já escolheu/);
  });

  it('cliente abre e escolhe Pix: uma cobrança consolidada no Asaas; a escolha fica travada', async () => {
    const created = await create([`pp:${stageId}`]);
    const token = tokenOf(created.json().url);
    await app.inject({ url: `/finance/client-links/${token}` });
    await app.inject({ url: `/finance/client-links/${token}` });
    const pix = await app.inject({ method: 'POST', url: `/finance/client-links/${token}/choose`, payload: { method: 'pix' } });
    expect(pix.statusCode, pix.body).toBe(200);
    const batch = await state.db.query<{ billing_type: string; amount_cents: number; items: number }>(
      `select b.billing_type, b.amount_cents, (select count(*)::int from client_billing_batch_items bi where bi.batch_id = b.id) as items
         from client_billing_batches b join finance_client_links l on l.billing_batch_id = b.id where l.id = $1`, [created.json().id]);
    expect(batch.rows[0]).toEqual({ billing_type: 'PIX', amount_cents: 27000, items: 1 });
    const card = await app.inject({ method: 'POST', url: `/finance/client-links/${token}/choose`, payload: { method: 'card' } });
    expect(card.json().error).toBe('metodo-ja-escolhido');
    const revoke = await app.inject({ method: 'POST', url: `/admin/finance/client-links/${created.json().id}/revoke` });
    expect(revoke.json().error).toBe('pix-ja-gerado');
    const events = await state.db.query<{ kind: string }>(
      'select kind from finance_client_link_events where link_id = $1 order by created_at', [created.json().id]);
    expect(events.rows.map((e) => e.kind)).toEqual(['created', 'opened', 'chosen']);
  });

  it('página mostra itens por projeto, formas já calculadas e os próximos meses; cartão leva a taxa só na etapa', async () => {
    const candidates = (await app.inject({ url: `/admin/finance/client-links/candidates?clientId=${clientId}` })).json().items;
    const monthKey = candidates.find((c: { key: string }) => c.key.startsWith('sub:')).key;
    const created = await create([`pp:${stageId}`, monthKey]);
    const token = tokenOf(created.json().url);
    let page = (await app.inject({ url: `/finance/client-links/${token}` })).json();
    expect(page.items.find((i: { kind: string }) => i.kind === 'stage')).toMatchObject({ project: 'Site', label: 'Etapa 2' });
    // Cartão: só a etapa + taxa; a mensalidade vai para o cartão automático.
    expect(page.options.card).toMatchObject({ feeBps: 498, feeCents: 1416, totalCents: 28416 });
    // Pix parcelado só da etapa; a mensalidade segue à parte.
    expect(page.options.pixInstallments[0]).toEqual({ count: 2, firstCents: 13500, otherCents: 13500, totalCents: 27000 });
    await state.db.query(`update projects set description = 'Site com efeitos 3D' where id = $1`, [projectId]);
    page = (await app.inject({ url: `/finance/client-links/${token}` })).json();
    expect(page.items.find((i: { kind: string }) => i.kind === 'stage').label).toBe('Site com efeitos 3D — Etapa 2');
    expect(page.nextMonths).toMatchObject({ dueDay: 10, dayFixed: false,
      monthly: [{ project: 'Site', name: 'Hospedagem', amountCents: 10000 }] });

    const chosenCard = await app.inject({ method: 'POST', url: `/finance/client-links/${token}/choose`, payload: { method: 'card', dueDay: 20 } });
    expect(chosenCard.statusCode, chosenCard.body).toBe(200);
    const [preference] = state.createPreference.mock.calls.at(-1) as unknown as [{ items: Array<{ id: string; unit_price: number }>;
      payment_methods: { installments: number } }];
    expect(preference.items.find((i) => i.id === 'taxa-cartao')?.unit_price).toBe(14.16);
    expect(preference.payment_methods.installments).toBe(6);
    expect(preference.items.map((i) => i.unit_price)).toEqual([270, 14.16]);
    const sub = await state.db.query<{ due_day: number }>('select due_day from project_subscriptions where id = $1', [subscriptionId]);
    expect(sub.rows[0]!.due_day).toBe(20);
    // Passo 2: a mensalidade do link vira a 1ª cobrança do cartão automático, no mesmo mês.
    const after = (await app.inject({ url: `/finance/client-links/${token}` })).json();
    expect(after.totalCents).toBe(27000);
    expect(after.cardRecurring).toHaveLength(1);
    expect(after.cardRecurring[0]).toMatchObject({ amountCents: 10000, chosen: false });
    expect(after.cardRecurring[0].url).toMatch(/^\/mensalidade\/[0-9a-f]{48}$/);
    expect(after.cardRecurring[0].firstDue.slice(0, 7)).toBe(monthKey.split(':')[2]);
    const month = await state.db.query<{ status: string }>(
      `select status from subscription_payments where subscription_id = $1`, [subscriptionId]);
    // Continua em aberto até o cliente ativar o cartão automático (não some se ele não ativar).
    expect(month.rows.map((r) => r.status)).toEqual(['pending']);
    expect((await app.inject({ method: 'POST', url: `/finance/client-links/${token}/reset-method` })).json().error)
      .toBe('troca-indisponivel');
  });

  it('vencimento central do cliente: o dia não muda pelo link', async () => {
    await state.db.query(`insert into client_recurring_billing_settings (client_id, due_day, billing_type) values ($1, 10, 'PIX')`, [clientId]);
    const candidates = (await app.inject({ url: `/admin/finance/client-links/candidates?clientId=${clientId}` })).json().items;
    const created = await create([candidates.find((c: { key: string }) => c.key.startsWith('sub:')).key]);
    const token = tokenOf(created.json().url);
    expect((await app.inject({ url: `/finance/client-links/${token}` })).json().nextMonths).toMatchObject({ dueDay: 10, dayFixed: true });
    const chosenCard = await app.inject({ method: 'POST', url: `/finance/client-links/${token}/choose`, payload: { method: 'card', dueDay: 20 } });
    expect(chosenCard.statusCode, chosenCard.body).toBe(200);
    const sub = await state.db.query<{ due_day: number }>('select due_day from project_subscriptions where id = $1', [subscriptionId]);
    expect(sub.rows[0]!.due_day).toBe(10);
  });

  it('cartão: checkout com os itens e, aprovado, todos os itens ficam pagos', async () => {
    const created = await create([`pp:${stageId}`]);
    const token = tokenOf(created.json().url);
    const card = await app.inject({ method: 'POST', url: `/finance/client-links/${token}/choose`, payload: { method: 'card' } });
    expect(card.json().checkoutUrl).toBe('https://mp.test/checkout/1');
    expect(state.createPreference).toHaveBeenCalledWith(expect.objectContaining({
      external_reference: `finance-client-link:${created.json().id}` }), expect.anything());
    const low = await applyMpClientLinkPayment({ id: 'mp-1', status: 'approved', transaction_amount: 100,
      external_reference: `finance-client-link:${created.json().id}` } as never);
    expect('ignored' in low).toBe(true);
    const paid = await applyMpClientLinkPayment({ id: 'mp-2', status: 'approved', transaction_amount: 290,
      date_approved: '2026-12-01T12:00:00Z', external_reference: `finance-client-link:${created.json().id}` } as never);
    expect(paid).toEqual({ ok: true, detail: 'link-pago' });
    const stage = await state.db.query<{ status: string; payment_date: string }>(
      'select status, payment_date::text from project_payments where id = $1', [stageId]);
    expect(stage.rows[0]).toEqual({ status: 'paid', payment_date: '2026-12-01' });
    const list = (await app.inject({ url: '/admin/finance/client-links' })).json().links;
    expect(list.find((l: { id: string }) => l.id === created.json().id).status).toBe('paid');
  });

  it('cartão clicado sem querer: volta para escolher, checkout antigo expira e pagamento tardio vira revisão', async () => {
    const created = await create([`pp:${stageId}`]);
    const linkId = created.json().id;
    const token = tokenOf(created.json().url);
    await app.inject({ method: 'POST', url: `/finance/client-links/${token}/choose`, payload: { method: 'card' } });

    // Pagamento em análise (mesmo atrás de um recusado mais novo): não deixa trocar.
    state.listPayments.mockResolvedValueOnce([{ status: 'rejected' }, { status: 'in_process' }]);
    const busy = await app.inject({ method: 'POST', url: `/finance/client-links/${token}/reset-method` });
    expect(busy.json().error).toBe('pagamento-em-andamento');

    state.expirePreference.mockClear();
    const back = await app.inject({ method: 'POST', url: `/finance/client-links/${token}/reset-method` });
    expect(back.statusCode, back.body).toBe(200);
    expect(back.json()).toMatchObject({ method: null, checkoutUrl: null });
    expect(state.expirePreference).toHaveBeenCalledWith('pref-1');

    // Escolher cartão de novo gera checkout novo (chave diferente, senão viria o expirado).
    state.createPreference.mockClear();
    await app.inject({ method: 'POST', url: `/finance/client-links/${token}/choose`, payload: { method: 'card' } });
    expect(state.createPreference).toHaveBeenCalledWith(expect.anything(), `client-link:${linkId}:r1`);
    await app.inject({ method: 'POST', url: `/finance/client-links/${token}/reset-method` });

    // Agora Pix; pagamento aprovado pelo checkout antigo: revisão, nada baixado.
    const pix = await app.inject({ method: 'POST', url: `/finance/client-links/${token}/choose`, payload: { method: 'pix' } });
    expect(pix.statusCode, pix.body).toBe(200);
    const late = await applyMpClientLinkPayment({ id: 'mp-late', status: 'approved', transaction_amount: 270,
      external_reference: `finance-client-link:${linkId}` } as never);
    expect(late).toEqual({ ignored: true, reason: 'metodo-trocado' });
    const stage = await state.db.query<{ status: string }>('select status from project_payments where id = $1', [stageId]);
    expect(stage.rows[0]!.status).toBe('pending');
    const review = await state.db.query<{ detail: { reason: string } }>(
      `select detail from finance_client_link_events where link_id = $1 and kind = 'review'`, [linkId]);
    expect(review.rows.map((r) => r.detail.reason)).toEqual(['cartao-apos-troca']);

  });

  it('Pix à vista: volta só com o Pix pronto e em aberto; apaga no Asaas e libera os itens', async () => {
    const created = await create([`pp:${stageId}`]);
    const linkId = created.json().id;
    const token = tokenOf(created.json().url);
    await app.inject({ method: 'POST', url: `/finance/client-links/${token}/choose`, payload: { method: 'pix' } });

    // Pix ainda sendo gerado (operação na fila): espera.
    const early = await app.inject({ method: 'POST', url: `/finance/client-links/${token}/reset-method` });
    expect(early.json().error).toBe('troca-tente-novamente');

    // Pix gerado no Asaas.
    await state.db.query(`update asaas_operations set status = 'succeeded'
      where billing_batch_id = (select billing_batch_id from finance_client_links where id = $1)`, [linkId]);
    await state.db.query(`update client_billing_batches set status = 'synced', asaas_payment_id = 'pay_pix'
      where id = (select billing_batch_id from finance_client_links where id = $1)`, [linkId]);

    // Já pago no Asaas: não volta.
    state.asaasPayment.mockResolvedValueOnce({ id: 'pay_pix', status: 'RECEIVED' });
    const paid = await app.inject({ method: 'POST', url: `/finance/client-links/${token}/reset-method` });
    expect(paid.json().error).toBe('pagamento-em-andamento');

    state.asaasPayment.mockResolvedValueOnce({ id: 'pay_pix', status: 'PENDING' });
    state.asaasDelete.mockClear();
    const back = await app.inject({ method: 'POST', url: `/finance/client-links/${token}/reset-method` });
    expect(back.statusCode, back.body).toBe(200);
    expect(back.json()).toMatchObject({ method: null, pix: null });
    expect(state.asaasDelete).toHaveBeenCalledWith('pay_pix');
    const batch = await state.db.query<{ status: string; items: string[] }>(
      `select b.status, array_agg(bi.status) as items from client_billing_batches b
         join client_billing_batch_items bi on bi.batch_id = b.id where b.asaas_payment_id = 'pay_pix' group by b.status`);
    expect(batch.rows[0]).toEqual({ status: 'cancelled', items: ['cancelled'] });

    // Itens livres de novo: dá para escolher cartão.
    state.createPreference.mockClear();
    const card = await app.inject({ method: 'POST', url: `/finance/client-links/${token}/choose`, payload: { method: 'card' } });
    expect(card.statusCode, card.body).toBe(200);
    expect(state.createPreference).toHaveBeenCalled();
  });

  it('cartão: não volta enquanto o checkout é criado e checkout criado no meio da troca é expirado', async () => {
    const created = await create([`pp:${stageId}`]);
    const linkId = created.json().id;
    const token = tokenOf(created.json().url);
    // Durante a criação do checkout o link deixa de ser cartão (outra aba voltou).
    state.createPreference.mockImplementationOnce(async () => {
      await state.db.query(`update finance_client_links set method = null, checkout_state = 'open' where id = $1`, [linkId]);
      return { id: 'pref-race', init_point: 'https://mp.test/checkout/race' };
    });
    state.expirePreference.mockClear();
    await app.inject({ method: 'POST', url: `/finance/client-links/${token}/choose`, payload: { method: 'card' } });
    expect(state.expirePreference).toHaveBeenCalledWith('pref-race');
    const row = await state.db.query<{ mp_preference_id: string | null }>(
      'select mp_preference_id from finance_client_links where id = $1', [linkId]);
    expect(row.rows[0]!.mp_preference_id).toBeNull();

    await state.db.query(`update finance_client_links set method = 'card', checkout_state = 'creating' where id = $1`, [linkId]);
    const busy = await app.inject({ method: 'POST', url: `/finance/client-links/${token}/reset-method` });
    expect(busy.json().error).toBe('troca-tente-novamente');
  });

  it('revoga link sem escolha e libera os itens para outro link', async () => {
    const created = await create([`pp:${stageId}`]);
    const revoke = await app.inject({ method: 'POST', url: `/admin/finance/client-links/${created.json().id}/revoke` });
    expect(revoke.statusCode, revoke.body).toBe(200);
    expect((await create([`pp:${stageId}`])).statusCode).toBe(201);
  });

  it('pagamento no cartão de link revogado ou com item já cobrado vira revisão, sem baixa', async () => {
    const created = await create([`pp:${stageId}`]);
    const token = tokenOf(created.json().url);
    await app.inject({ method: 'POST', url: `/finance/client-links/${token}/choose`, payload: { method: 'card' } });
    await state.db.query(`update finance_client_links set status = 'revoked' where id = $1`, [created.json().id]);
    const late = await applyMpClientLinkPayment({ id: 'mp-late', status: 'approved', transaction_amount: 270,
      external_reference: `finance-client-link:${created.json().id}` } as never);
    expect(late).toEqual({ ignored: true, reason: 'link-encerrado' });

    const second = await create([`pp:${stageId}`]);
    const token2 = tokenOf(second.json().url);
    await app.inject({ method: 'POST', url: `/finance/client-links/${token2}/choose`, payload: { method: 'card' } });
    await state.db.query(`update project_payments set asaas_payment_id = 'pay_outro_' || gen_random_uuid() where id = $1`, [stageId]);
    const blocked = await applyMpClientLinkPayment({ id: 'mp-x', status: 'approved', transaction_amount: 270,
      external_reference: `finance-client-link:${second.json().id}` } as never);
    expect(blocked).toEqual({ ignored: true, reason: 'itens-indisponiveis' });
    const stage = await state.db.query<{ status: string }>('select status from project_payments where id = $1', [stageId]);
    expect(stage.rows[0]!.status).toBe('pending');
    const reviews = await state.db.query<{ total: number }>(
      `select count(*)::int as total from finance_client_link_events where kind = 'review' and link_id in ($1, $2)`,
      [created.json().id, second.json().id]);
    expect(reviews.rows[0]!.total).toBe(2);
  });

  it('já pago marcado pela equipe aparece no link só para mostrar (fora do total)', async () => {
    const paid = await state.db.query<{ id: string }>(
      `insert into project_payments(project_id,name,amount_cents,status,position,payment_date,sync_status)
       values ($1,'Entrada',6000,'paid',0,'2026-11-23','local') returning id`, [projectId]);
    const candidates = (await app.inject({ url: `/admin/finance/client-links/candidates?clientId=${clientId}` })).json();
    expect(candidates.paid).toEqual([expect.objectContaining({ key: `pp:${paid.rows[0]!.id}`, description: 'Entrada',
      amountCents: 6000, paidOn: '2026-11-23' })]);
    const created = await app.inject({ method: 'POST', url: '/admin/finance/client-links',
      payload: { clientId, items: [`pp:${stageId}`], paidItems: [`pp:${paid.rows[0]!.id}`] } });
    expect(created.statusCode, created.body).toBe(201);
    const page = (await app.inject({ url: `/finance/client-links/${tokenOf(created.json().url)}` })).json();
    expect(page.totalCents).toBe(27000);
    expect(page.paidBefore).toEqual([{ project: 'Site', label: 'Entrada', amountCents: 6000, paidOn: '2026-11-23' }]);
    // Etapa ainda em aberto não pode ser marcada como "já pago".
    const wrong = await app.inject({ method: 'POST', url: '/admin/finance/client-links',
      payload: { clientId, items: [`pp:${paid.rows[0]!.id}`], paidItems: [`pp:${stageId}`] } });
    expect(wrong.statusCode).toBe(409);
  });

  it('mudar o valor da mensalidade reflete no mês em aberto e nos links ainda sem escolha (nunca no que já foi escolhido)', async () => {
    const keys: string[] = (await app.inject({ url: `/admin/finance/client-links/candidates?clientId=${clientId}` })).json().items
      .map((c: { key: string }) => c.key);
    const created = await create([`pp:${stageId}`, keys.find((k) => k.startsWith('sub:'))!]);
    const token = tokenOf(created.json().url);
    await state.db.query('update project_subscriptions set amount_cents = 6000 where id = $1', [subscriptionId]);
    const page = (await app.inject({ url: `/finance/client-links/${token}` })).json();
    expect(page.items.find((i: { kind: string }) => i.kind === 'monthly').amountCents).toBe(6000);
    expect(page.totalCents).toBe(27000 + 6000);
    const month = await state.db.query<{ amount_cents: number }>('select amount_cents from subscription_payments where subscription_id = $1', [subscriptionId]);
    expect(month.rows.map((r) => Number(r.amount_cents))).toEqual([6000]);

    // Escolhido (Pix gerado): o valor fica como foi emitido.
    await app.inject({ method: 'POST', url: `/finance/client-links/${token}/choose`, payload: { method: 'pix' } });
    await state.db.query('update project_subscriptions set amount_cents = 7000 where id = $1', [subscriptionId]);
    const after = await state.db.query<{ amount_cents: number }>('select amount_cents from subscription_payments where subscription_id = $1', [subscriptionId]);
    expect(after.rows.map((r) => Number(r.amount_cents))).toEqual([6000]);
    expect((await app.inject({ url: `/finance/client-links/${token}` })).json().totalCents).toBe(33000);
  });

  it('cartão: se a assinatura não começa no mês do link, a mensalidade fica no checkout (nada some)', async () => {
    const keys: string[] = (await app.inject({ url: `/admin/finance/client-links/candidates?clientId=${clientId}` })).json().items
      .map((c: { key: string }) => c.key);
    const created = await create([`pp:${stageId}`, keys.find((k) => k.startsWith('sub:'))!]);
    const token = tokenOf(created.json().url);
    // Link de mensalidade já aberto, começando em outro mês.
    await state.db.query(`insert into finance_subscription_links (subscription_id, description, amount_cents, first_due_date)
      values ($1, 'Hospedagem', 10000, current_date + 400)`, [subscriptionId]);
    const chosen = await app.inject({ method: 'POST', url: `/finance/client-links/${token}/choose`, payload: { method: 'card' } });
    expect(chosen.statusCode, chosen.body).toBe(200);
    expect(chosen.json()).toMatchObject({ totalCents: 37000, cardRecurring: [] });
    const month = await state.db.query<{ status: string }>('select status from subscription_payments where subscription_id = $1', [subscriptionId]);
    expect(month.rows.map((r) => r.status)).toEqual(['pending']);
  });

  it('Pix parcelado: troca as etapas por parcelas marcadas; a 1ª sai agora num Pix consolidado', async () => {
    const extra = await state.db.query<{ id: string }>(
      `insert into project_payments(project_id,name,amount_cents,status,position,due_date,sync_status)
       values ($1,'Etapa 3',3000,'pending',3,null,'local') returning id`, [projectId]);
    const created = await app.inject({ method: 'POST', url: '/admin/finance/client-links',
      payload: { clientId, items: [`pp:${stageId}`, `pp:${extra.rows[0]!.id}`], maxInstallments: 3 } });
    const token = tokenOf(created.json().url);
    const view = (await app.inject({ url: `/finance/client-links/${token}` })).json();
    expect(view.installments).toEqual({ max: 3, days: [5, 10, 15, 20] });
    const preview = await app.inject({ url: `/finance/client-links/${token}/installments?count=3&day=10` });
    expect(preview.json().schedule.map((s: { amountCents: number }) => s.amountCents)).toEqual([10000, 10000, 10000]);
    const tooMany = await app.inject({ method: 'POST', url: `/finance/client-links/${token}/choose`,
      payload: { method: 'pix', installments: 4, day: 10 } });
    expect(tooMany.json().error).toBe('parcelas-invalidas');
    const chosen = await app.inject({ method: 'POST', url: `/finance/client-links/${token}/choose`,
      payload: { method: 'pix', installments: 3, day: 10 } });
    expect(chosen.statusCode, chosen.body).toBe(200);
    expect(chosen.json()).toMatchObject({ totalCents: 10000, schedule: null, plan: { installments: 3, day: 10 } });
    expect(chosen.json().upcoming.map((u: { description: string }) => u.description)).toEqual(['Parcela 2/3', 'Parcela 3/3']);
    const plan = await state.db.query<{ name: string; amount_cents: number; plan: boolean; sync_status: string }>(
      `select name, amount_cents, installment_link_id is not null as plan, sync_status from project_payments
        where project_id = $1 and name like 'Parcela%' order by position`, [projectId]);
    expect(plan.rows.map((r) => [r.amount_cents, r.plan, r.sync_status])).toEqual(
      [[10000, true, 'queued'], [10000, true, 'local'], [10000, true, 'local']]);
    const batch = await state.db.query<{ amount_cents: number }>(
      `select b.amount_cents from client_billing_batches b join finance_client_links l on l.billing_batch_id = b.id where l.id = $1`,
      [created.json().id]);
    expect(Number(batch.rows[0]!.amount_cents)).toBe(10000);
    const originals = await state.db.query<{ status: string; provider_status: string }>(
      'select status, provider_status from project_payments where id = any($1::uuid[])', [[stageId, extra.rows[0]!.id]]);
    expect(originals.rows.every((r) => r.status === 'cancelled' && r.provider_status === 'REPLACED_BY_INSTALLMENTS')).toBe(true);
    // As próximas não saem sozinhas: entram no link do mês.
    await state.db.query(`update project_payments set due_date = current_date where project_id = $1 and name = 'Parcela 2/3'`, [projectId]);
    expect(await issueDueClientLinkInstallments()).toBe(0);
  });

  it('Pix parcelado com mensalidade: 1ª parcela + mensalidade num Pix; a parcela seguinte vai no link do mês, sem reparcelar', async () => {
    const keys: string[] = (await app.inject({ url: `/admin/finance/client-links/candidates?clientId=${clientId}` })).json().items
      .map((c: { key: string }) => c.key);
    const created = await create([`pp:${stageId}`, keys.find((k) => k.startsWith('sub:'))!]);
    const token = tokenOf(created.json().url);
    const chosen = await app.inject({ method: 'POST', url: `/finance/client-links/${token}/choose`,
      payload: { method: 'pix', installments: 3, day: 10 } });
    expect(chosen.statusCode, chosen.body).toBe(200);
    expect(chosen.json().items.map((i: { kind: string; amountCents: number }) => [i.kind, i.amountCents]).sort())
      .toEqual([['monthly', 10000], ['stage', 9000]]);
    const batch = await state.db.query<{ amount_cents: number; items: number }>(
      `select b.amount_cents, (select count(*)::int from client_billing_batch_items bi where bi.batch_id = b.id) as items
         from client_billing_batches b join finance_client_links l on l.billing_batch_id = b.id where l.id = $1`, [created.json().id]);
    expect(batch.rows[0]).toEqual({ amount_cents: 19000, items: 2 });

    // Mês seguinte: a parcela 2 aparece marcada e entra no link do mês com a mensalidade, sem opção de parcelar.
    await state.db.query(`update project_payments set due_date = current_date + 3 where project_id = $1 and name = 'Parcela 2/3'`, [projectId]);
    const candidates = (await app.inject({ url: `/admin/finance/client-links/candidates?clientId=${clientId}` })).json().items;
    expect(candidates.find((c: { description: string }) => c.description === 'Parcela 2/3')).toMatchObject({ planInstallments: 3 });
    const monthly = await ensureClientMonthlyLink(state.db as never, clientId, true);
    const monthlyItems = await state.db.query<{ description: string }>(
      'select description from finance_client_link_items where link_id = $1', [monthly]);
    expect(monthlyItems.rows.map((r) => r.description)).toContain('Site · Parcela 2/3');
    const monthlyToken = (await state.db.query<{ token: string }>('select token from finance_client_links where id = $1', [monthly]))
      .rows[0]!.token;
    const page = (await app.inject({ url: `/finance/client-links/${monthlyToken}` })).json();
    expect(page.installments).toBeNull();
    expect(page.options.pixInstallments).toEqual([]);
  });

  it('parcelamento só de etapas do mesmo projeto', async () => {
    const other = await state.db.query<{ id: string }>(
      `insert into projects(name,due_date,client_id,value_cents) values ('Outro','2099-01-01',$1,1000) returning id`, [clientId]);
    const otherStage = await state.db.query<{ id: string }>(
      `insert into project_payments(project_id,name,amount_cents,status,position,sync_status)
       values ($1,'Única',1000,'pending',1,'local') returning id`, [other.rows[0]!.id]);
    const created = await create([`pp:${stageId}`, `pp:${otherStage.rows[0]!.id}`]);
    const token = tokenOf(created.json().url);
    expect((await app.inject({ url: `/finance/client-links/${token}` })).json().installments).toBeNull();
    const chosen = await app.inject({ method: 'POST', url: `/finance/client-links/${token}/choose`,
      payload: { method: 'pix', installments: 2, day: 10 } });
    expect(chosen.json().error).toBe('parcelamento-so-de-etapas-do-mesmo-projeto');
  });

  it('depois de pago: mensalidade abre o link do mês seguinte e serviço passa a ter Pix a cada vencimento', async () => {
    await state.db.query(`update projects set finalized_at = now() where id = $1`, [projectId]);
    const service = await state.db.query<{ id: string }>(
      `insert into client_services (project_id, name, amount_cents, frequency, billing_type, due_day, next_due_date, status, tracking_only)
       values ($1, 'Domínio', 8000, 'annual', 'UNDEFINED', 10, current_date, 'active', true) returning id`, [projectId]);
    const keys: string[] = (await app.inject({ url: `/admin/finance/client-links/candidates?clientId=${clientId}` })).json().items
      .map((c: { key: string }) => c.key);
    const monthKey = keys.find((k) => k.startsWith('sub:'))!;
    // Só a mensalidade no link: o cartão paga o mês e depois o cliente escolhe os próximos.
    const created = await create([monthKey]);
    const token = tokenOf(created.json().url);
    expect((await app.inject({ method: 'POST', url: `/finance/client-links/${token}/recurring`,
      payload: { subscriptionId } })).json().error).toBe('opcao-indisponivel');
    await app.inject({ method: 'POST', url: `/finance/client-links/${token}/choose`, payload: { method: 'card' } });
    await applyMpClientLinkPayment({ id: `mp-${created.json().id}`, status: 'approved', transaction_amount: 180,
      external_reference: `finance-client-link:${created.json().id}` } as never);
    const paid = (await app.inject({ url: `/finance/client-links/${token}` })).json();
    expect(paid.recurring.monthly).toMatchObject([{ subscriptionId, state: 'tracking' }]);
    const recurring = await app.inject({ method: 'POST', url: `/finance/client-links/${token}/recurring`, payload: { subscriptionId } });
    expect(recurring.statusCode, recurring.body).toBe(200);
    expect(recurring.json().url).toMatch(/\/mensalidade\/[0-9a-f]{48}$/);
    const monthlyLink = await state.db.query<{ first_due_date: string }>(
      'select first_due_date::text from finance_subscription_links where subscription_id = $1 and revoked_at is null', [subscriptionId]);
    // Começa no mês seguinte ao que o link pagou.
    const [year, month] = monthKey.split(':')[2]!.split('-').map(Number) as [number, number];
    expect(monthlyLink.rows[0]!.first_due_date.slice(0, 7)).toBe(new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7));
    const serviceLink = await create([keys.find((k) => k.startsWith('svc:'))!]);
    const serviceToken = tokenOf(serviceLink.json().url);
    await app.inject({ method: 'POST', url: `/finance/client-links/${serviceToken}/choose`, payload: { method: 'card' } });
    await applyMpClientLinkPayment({ id: `mp-${serviceLink.json().id}`, status: 'approved', transaction_amount: 80,
      external_reference: `finance-client-link:${serviceLink.json().id}` } as never);
    expect((await app.inject({ url: `/finance/client-links/${serviceToken}` })).json().recurring.services)
      .toMatchObject([{ serviceId: service.rows[0]!.id, pixEachDue: false }]);
    const pix = await app.inject({ method: 'POST', url: `/finance/client-links/${serviceToken}/service-pix`,
      payload: { serviceId: service.rows[0]!.id } });
    expect(pix.statusCode, pix.body).toBe(200);
    const svc = await state.db.query<{ tracking_only: boolean; billing_type: string }>(
      'select tracking_only, billing_type from client_services where id = $1', [service.rows[0]!.id]);
    expect(svc.rows[0]).toEqual({ tracking_only: false, billing_type: 'PIX' });
  });

  it('link do mês: junta mensalidade e serviço que vencem em 7 dias, uma vez só, e marca enviado', async () => {
    await state.db.query(`update project_subscriptions set due_day = extract(day from current_date + 2)::int,
      first_due_date = date_trunc('month', current_date) where id = $1`, [subscriptionId]);
    await state.db.query(`insert into client_services (project_id, name, amount_cents, frequency, billing_type, due_day,
      next_due_date, status, tracking_only) values ($1, 'Domínio', 8000, 'annual', 'PIX', 1, current_date + 5, 'active', true)`, [projectId]);
    const linkId = await ensureClientMonthlyLink(state.db as never, clientId);
    expect(linkId).not.toBeNull();
    const items = await state.db.query<{ description: string }>(
      'select description from finance_client_link_items where link_id = $1 order by description', [linkId]);
    expect(items.rows.map((r) => r.description.split(' · ')[1]!.split(' ')[0])).toEqual(['Domínio', 'Hospedagem']);
    expect(await ensureClientMonthlyLink(state.db as never, clientId)).toBeNull();
    const sent = await app.inject({ method: 'POST', url: `/admin/finance/client-links/${linkId}/sent` });
    expect(sent.statusCode, sent.body).toBe(200);
    const list = (await app.inject({ url: '/admin/finance/client-links' })).json().links;
    expect(list.find((l: { id: string }) => l.id === linkId)).toMatchObject({ auto: true, opened: false });
    await app.inject({ method: 'POST', url: `/admin/finance/client-links/${linkId}/revoke` });
    expect(await ensureClientMonthlyLink(state.db as never, clientId)).toBeNull();
  });
});
