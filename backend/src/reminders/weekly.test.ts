import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { closedWeeks, collectWeeklySnapshot, renderWeeklyPreview } from './weekly';

type WeeklyDb = Pick<Pool, 'query'>;

async function paymentColumns(db: PGlite) {
  await db.exec(`alter table project_payments add column mp_payment_id text;
    alter table subscription_payments add column mp_payment_id text;
    alter table store_charge_payments add column provider_payment_id text;
    alter table store_charge_payments add column approved_at timestamptz;`);
  await db.exec(`alter table store_charge_payments add column refunded_amount_cents bigint default 0;
    create table asaas_external_payments (asaas_payment_id text, resolution text, provider_status text, payment_date date, value_cents bigint);
    create table external_payment_allocations (asaas_payment_id text, kind text, amount_cents bigint)`);
}

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    create table project_payments (id int, status text, payment_date date, paid_at timestamptz,
      amount_cents bigint, refunded_amount_cents bigint);
    create table subscription_payments (id int, status text, payment_date date,
      received_at timestamptz, paid_at timestamptz, amount_cents bigint,
      refunded_amount_cents bigint);
    create table client_billing_batches (id int, status text, payment_date date,
      amount_cents bigint, refunded_amount_cents bigint);
    create table client_billing_batch_items (batch_id int, project_payment_id int,
      subscription_payment_id int, status text);
    create table store_charge_payments (status text, updated_at timestamptz,
      amount_cents bigint);
    create table costs (amount_cents bigint, created_at timestamptz);
    create table project_activity (project_id int, action text, created_at timestamptz);
  `);
  return db;
}

describe('resumo semanal', () => {
  it('compara somente as duas semanas completas, inclusive na virada do ano', () => {
    expect(closedWeeks('2026-11-30')).toEqual({
      previousWeek: { from: '2026-11-16', to: '2026-11-23', end: '2026-11-22' },
      currentWeek: { from: '2026-11-23', to: '2026-11-30', end: '2026-11-29' },
    });
    expect(closedWeeks('2027-01-01').currentWeek).toEqual({
      from: '2026-12-21', to: '2026-12-28', end: '2026-12-27',
    });
  });

  it('usa pagamentos líquidos, elimina componentes de lote e respeita o fuso', async () => {
    const db = await fixture();
    try {
      await db.exec(`
        insert into project_payments values
          (1,'paid','2026-11-17',null,10000,null),
          (2,'paid','2026-11-25',null,12000,2000),
          (3,'paid','2026-11-19',null,3000,null),
          (4,'paid','2026-11-25',null,6000,null);
        insert into subscription_payments values
          (1,'received','2026-11-17',null,null,2000,null),
          (2,'received','2026-11-25',null,null,3000,null),
          (3,'received','2026-11-19',null,null,2000,null),
          (4,'received','2026-11-25',null,null,2000,null);
        insert into client_billing_batches values
          (1,'paid','2026-11-19',5000,null),
          (2,'paid','2026-11-25',8000,1000);
        insert into client_billing_batch_items values
          (1,3,null,'paid'), (1,null,3,'paid'),
          (2,4,null,'paid'), (2,null,4,'paid');
        insert into store_charge_payments values
          ('approved','2026-11-18 12:00+00',1000),
          ('approved','2026-11-26 12:00+00',2000);
        insert into costs values
          (5000,'2026-11-18 12:00+00'),
          (8000,'2026-11-30 02:00+00');
        insert into project_activity values
          (1,'projeto_finalizado','2026-11-19 12:00+00'),
          (2,'projeto_finalizado','2026-11-25 12:00+00'),
          (2,'projeto_finalizado','2026-11-26 12:00+00'),
          (3,'projeto_finalizado','2026-11-29 12:00+00');
      `);
      await paymentColumns(db);
      const snapshot = await collectWeeklySnapshot(db as unknown as WeeklyDb,
        '2026-11-30', 'America/Sao_Paulo', new Date('2026-11-30T11:00:00Z'));
      expect(snapshot.metrics).toMatchObject([
        { key: 'receipts', previous: 18000, current: 22000, delta: 4000, percent: 22.2 },
        { key: 'recurring', previous: 4000, current: 5000, delta: 1000, percent: 25 },
        { key: 'costs_registered', previous: 5000, current: 8000, delta: 3000, percent: 60 },
        { key: 'projects_finalized', previous: 1, current: 2, delta: 1, percent: 100 },
      ]);
      expect(renderWeeklyPreview(snapshot)).toContain('📈 Recebimentos cresceram.');
      expect(renderWeeklyPreview(snapshot)).toContain('🔺 *Custos cadastrados*');
    } finally {
      await db.close();
    }
  });

  it('Loja: usa data de aprovação, desconta estorno parcial e não repete pagamento já vinculado', async () => {
    const db = await fixture();
    try {
      await paymentColumns(db);
      await db.exec(`
        insert into subscription_payments (id,status,payment_date,amount_cents,mp_payment_id)
          values (1,'confirmed','2026-11-24',3000,'mp-linked');
        insert into store_charge_payments (status,updated_at,amount_cents,provider_payment_id,approved_at,refunded_amount_cents) values
          ('approved','2026-11-28 12:00+00',4000,'mp-late','2026-11-18 12:00+00',0),
          ('approved','2026-11-25 12:00+00',5000,'mp-partial','2026-11-25 12:00+00',1500),
          ('approved','2026-11-24 12:00+00',3000,'mp-linked','2026-11-24 12:00+00',0);
      `);
      const snapshot = await collectWeeklySnapshot(db as unknown as WeeklyDb,
        '2026-11-30', 'America/Sao_Paulo');
      expect(snapshot.metrics[0]).toMatchObject({ previous: 4000, current: 6500 });
      expect(snapshot.metrics[1]).toMatchObject({ current: 3000 });
    } finally {
      await db.close();
    }
  });

  it('não inventa percentual quando a semana anterior tem zero', async () => {
    const db = await fixture();
    try {
      await db.exec(`insert into store_charge_payments values
        ('approved','2026-11-25 12:00+00',2500)`);
      await paymentColumns(db);
      const snapshot = await collectWeeklySnapshot(db as unknown as WeeklyDb,
        '2026-11-30', 'America/Sao_Paulo');
      expect(snapshot.metrics[0]).toMatchObject({ previous: 0, current: 2500,
        delta: 2500, percent: null });
      expect(renderWeeklyPreview(snapshot)).toContain('sem base para %');
    } finally {
      await db.close();
    }
  });

  it('exibe fonte indisponível em vez de crescimento falso', async () => {
    const db = { query: async () => { throw new Error('offline'); } } as unknown as WeeklyDb;
    const snapshot = await collectWeeklySnapshot(db, '2026-11-30', 'America/Sao_Paulo');
    expect(snapshot.metrics.every((item) => item.previous === null && item.current === null)).toBe(true);
    expect(renderWeeklyPreview(snapshot)).toContain('indisponível');
  });
});
