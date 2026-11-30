import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ db: null as unknown as PGlite }));
vi.mock('../db/pool', () => ({
  getPool: () => state.db,
  withActor: async (_actor: unknown, fn: (db: PGlite) => Promise<unknown>) => fn(state.db),
}));

import { applyMpProjectPayment } from './mpProjectPayments';

const linkId = '11111111-1111-4111-8111-111111111111';
const paymentId = '22222222-2222-4222-8222-222222222222';
const ref = `finance-project:${linkId}`;

beforeAll(async () => {
  state.db = new PGlite({ parsers: { 20: (value: string) => Number(value) } });
  await state.db.exec(`
    create table project_payments (
      id uuid primary key, amount_cents bigint not null, status text not null,
      mp_payment_id text, billing_type text, provider_status text,
      sync_status text, sync_error text, paid_at timestamptz,
      payment_date date, provider_event_at timestamptz,
      net_amount_cents bigint, refunded_amount_cents bigint
    );
    create table finance_project_payment_links (
      id uuid primary key, project_payment_id uuid not null references project_payments(id),
      method text not null
    );
  `);
});

afterAll(async () => { await state.db.close(); });

beforeEach(async () => {
  await state.db.exec('delete from finance_project_payment_links; delete from project_payments;');
  await state.db.query(
    `insert into project_payments(id, amount_cents, status, sync_status)
      values ($1, 10000, 'pending', 'queued')`, [paymentId]);
  await state.db.query(
    `insert into finance_project_payment_links(id, project_payment_id, method)
      values ($1,$2,'card')`, [linkId, paymentId]);
});

const mp = (id: string, status: string, amount = 100) => ({
  id, status, external_reference: ref, transaction_amount: amount,
  date_approved: '2026-11-30T12:00:00Z',
});

describe('pagamento avulso do Financeiro pelo Mercado Pago', () => {
  it('não baixa valor menor; confirma uma vez e preserva a identidade no aviso repetido', async () => {
    expect(await applyMpProjectPayment(mp('mp-1', 'approved', 90))).toEqual({
      ignored: true, reason: 'valor-divergente',
    });
    let row = await state.db.query<{ status: string }>('select status from project_payments where id = $1', [paymentId]);
    expect(row.rows[0]?.status).toBe('pending');

    expect(await applyMpProjectPayment(mp('mp-1', 'approved'))).toEqual({
      ok: true, detail: 'pagamento-confirmado',
    });
    expect(await applyMpProjectPayment(mp('mp-1', 'approved'))).toEqual({
      ok: true, detail: 'pagamento-ja-confirmado',
    });
    row = await state.db.query<{ status: string; mp_payment_id: string; net_amount_cents: number }>(
      'select status, mp_payment_id, net_amount_cents from project_payments where id = $1', [paymentId]);
    expect(row.rows[0]).toMatchObject({ status: 'paid', mp_payment_id: 'mp-1', net_amount_cents: 10000 });
    expect(await applyMpProjectPayment(mp('mp-2', 'approved'))).toEqual({
      ignored: true, reason: 'outro-pagamento-ja-vinculado',
    });
    const after = await state.db.query<{ mp_payment_id: string }>(
      'select mp_payment_id from project_payments where id = $1', [paymentId]);
    expect(after.rows[0]?.mp_payment_id).toBe('mp-1');
  });

  it('estorno confirmado pelo provedor retira o valor líquido sem apagar a data original', async () => {
    await applyMpProjectPayment(mp('mp-1', 'approved'));
    expect(await applyMpProjectPayment(mp('mp-1', 'refunded'))).toEqual({
      ok: true, detail: 'pagamento-estornado',
    });
    const row = await state.db.query<{
      status: string; net_amount_cents: number; refunded_amount_cents: number; paid_at: string;
    }>('select status, net_amount_cents, refunded_amount_cents, paid_at from project_payments where id = $1', [paymentId]);
    expect(row.rows[0]).toMatchObject({ status: 'refunded', net_amount_cents: 0, refunded_amount_cents: 10000 });
    expect(row.rows[0]?.paid_at).toBeTruthy();
  });

  it('estorno parcial conserva o recebimento líquido e pede revisão', async () => {
    await applyMpProjectPayment(mp('mp-1', 'approved'));
    expect(await applyMpProjectPayment({
      ...mp('mp-1', 'refunded'), transaction_amount_refunded: 30,
    })).toEqual({ ok: true, detail: 'estorno-parcial-em-revisao' });
    const row = await state.db.query<{
      status: string; net_amount_cents: number; refunded_amount_cents: number; sync_error: string;
    }>('select status, net_amount_cents, refunded_amount_cents, sync_error from project_payments where id = $1', [paymentId]);
    expect(row.rows[0]).toMatchObject({ status: 'paid', net_amount_cents: 7000, refunded_amount_cents: 3000 });
    expect(row.rows[0]?.sync_error).toContain('Estorno parcial');
  });

  it('sinaliza pagamento MP aprovado depois de baixa feita por outro meio', async () => {
    await state.db.query("update project_payments set status = 'paid' where id = $1", [paymentId]);
    expect(await applyMpProjectPayment(mp('mp-1', 'approved'))).toEqual({
      ignored: true, reason: 'baixa-anterior-exige-revisao',
    });
    const row = await state.db.query<{ mp_payment_id: string | null; sync_error: string }>(
      'select mp_payment_id, sync_error from project_payments where id = $1', [paymentId]);
    expect(row.rows[0]?.mp_payment_id).toBeNull();
    expect(row.rows[0]?.sync_error).toContain('outra baixa');
  });

  it('ignora notificações de outros projetos ou produtos', async () => {
    expect(await applyMpProjectPayment({ ...mp('mp-1', 'approved'), external_reference: 'store-payment:other' }))
      .toEqual({ ignored: true, reason: 'nao-e-do-financeiro' });
  });
});
