import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { collectReminderSnapshot, localDate, renderReminderPreview } from './preview';

describe('prévia diária', () => {
  it('usa a data civil do fuso escolhido', () => {
    expect(localDate(new Date('2026-12-01T01:00:00Z'), 'America/Sao_Paulo')).toBe('2026-11-30');
  });
  it('não duplica itens de lote e distingue custo previsto de custo cadastrado', async () => {
    const db = new PGlite();
    try {
      await db.exec(`
        create table daily_tasks (day date, row_key text);
        create table project_payments (id int, status text, due_date date, payment_date date, amount_cents bigint, paid_at timestamptz, refunded_amount_cents bigint);
        create table subscription_payments (id int, status text, due_date date, payment_date date, amount_cents bigint, paid_at timestamptz, received_at timestamptz, refunded_amount_cents bigint);
        create table client_billing_batches (id int, status text, due_date date, payment_date date, amount_cents bigint, refunded_amount_cents bigint);
        create table client_billing_batch_items (batch_id int, project_payment_id int, subscription_payment_id int, status text, kind text, amount_cents bigint);
        create table projects (id int, client_id int, archived_at timestamptz);
        create table project_subscriptions (project_id int, amount_cents bigint, status text, frequency text);
        create table client_services (project_id int, amount_cents bigint, status text, frequency text);
        insert into projects values (1, 1, null), (2, 2, null);
        insert into project_subscriptions values (1, 10000, 'active', 'monthly'), (2, 5000, 'inactive', 'monthly');
        insert into client_services values (1, 12000, 'active', 'annual'), (2, 9000, 'active', 'once');
        create table costs (id int, kind text, incurred_on date, ends_on date, active boolean, amount_cents bigint, created_at timestamptz);
        create table cost_occurrence_exceptions (cost_id int, competence date);
        create table store_orders (status text, paid_at timestamptz);
        create table store_charge_payments (status text, updated_at timestamptz, amount_cents bigint);
        insert into daily_tasks values ('2026-11-30','planejamento'), ('2026-11-30','execucao'), ('2026-11-27','planejamento');
        insert into client_billing_batches (id,status,due_date,payment_date,amount_cents) values (1,'synced','2026-11-30',null,10000), (2,'paid','2026-11-20','2026-11-30',8000);
        insert into project_payments (id,status,due_date,payment_date,amount_cents) values
          (1,'pending','2026-11-30',null,4000), (2,'pending','2026-11-30',null,3000),
          (3,'paid','2026-11-20','2026-11-30',3000), (4,'paid','2026-11-20','2026-11-30',7000);
        insert into project_payments (id,status,due_date,payment_date,amount_cents,paid_at) values (5,'paid','2026-11-20',null,100,'2026-11-30 12:00+00');
        insert into subscription_payments (id,status,due_date,payment_date,amount_cents) values
          (1,'pending','2026-11-30',null,6000), (2,'overdue','2026-11-29',null,2000),
          (3,'received','2026-11-20','2026-11-30',5000), (4,'received','2026-11-20','2026-11-30',9000);
        insert into subscription_payments (id,status,due_date,payment_date,amount_cents,received_at) values (5,'legacy_paid','2026-11-20',null,200,'2026-11-30 12:00+00');
        insert into client_billing_batch_items values (1,1,null,'active','project_payment',4000), (1,null,1,'active','subscription',6000),
          (2,3,null,'paid','project_payment',3000), (2,null,3,'paid','subscription',5000);
        insert into costs values (1,'mensal','2026-10-01',null,true,1000,'2026-10-01 12:00+00'),
          (2,'unico','2026-11-30',null,true,500,'2026-11-30 12:00+00'),
          (3,'trimestral','2026-08-01',null,true,300,'2026-08-01 12:00+00');
        insert into cost_occurrence_exceptions values (3,'2026-11-01');
        insert into store_orders values ('paid','2026-11-30 12:00+00');
        insert into store_charge_payments values ('approved','2026-11-30 12:00+00',1234);
      `);
      await db.exec(`alter table project_payments add column mp_payment_id text;
        alter table subscription_payments add column mp_payment_id text;
        alter table store_charge_payments add column provider_payment_id text;
        alter table store_charge_payments add column approved_at timestamptz;`);
      await db.exec(`alter table store_charge_payments add column refunded_amount_cents bigint default 0;
    create table asaas_external_payments (asaas_payment_id text, resolution text, provider_status text, payment_date date, value_cents bigint);
    create table external_payment_allocations (asaas_payment_id text, kind text, amount_cents bigint)`);
      const snapshot = await collectReminderSnapshot(db as unknown as Pick<Pool, 'query'>,
        '2026-11-30', 'America/Sao_Paulo',
        ['agenda', 'receivables', 'recurring', 'receipts', 'costs', 'store'], new Date('2026-11-30T13:00:00Z'));
      const values = Object.fromEntries(snapshot.indicators.map((item) => [item.key, item.value]));
      expect(values).toMatchObject({
        tasks_done_yesterday: 0, tasks_today: 1, tasks_overdue: 1,
        due_today_cents: 13000, overdue_cents: 2000,
        due_today_project_cents: 7000, due_today_subscription_cents: 6000,
        overdue_project_cents: 0, overdue_subscription_cents: 2000,
        // R$ 100/mês + domínio anual de R$ 120 (R$ 10/mês); inativa e avulso ficam fora.
        recurring_mrr_cents: 11000, recurring_clients: 1,
        project_received_cents: 7100, subscription_received_cents: 9200,
        consolidated_received_cents: 8000, store_received_cents: 1234,
        costs_registered_today_cents: 500, monthly_projected_cents: 1500,
        orders_paid_today: 1,
      });
      expect(renderReminderPreview(snapshot)).toMatch(/R\$\s130 vence hoje/);
    } finally {
      await db.close();
    }
  });

  it('marca fonte indisponível sem inventar zero', async () => {
    const db = { query: async () => { throw new Error('offline'); } } as unknown as Pick<Pool, 'query'>;
    const snapshot = await collectReminderSnapshot(db, '2026-11-30', 'America/Sao_Paulo', ['receivables']);
    expect(snapshot.indicators.map((item) => item.value).every((value) => value === null)).toBe(true);
    expect(renderReminderPreview(snapshot)).toContain('indisponível');
  });

  it('conta envios externos no dia uma vez por ID e não exibe telefones', async () => {
    const db = new PGlite();
    try {
      await db.exec(`
        create table wa_instances (id int, evolution_instance text, connected_number text);
        create table wa_conversations (id int, instance_id int, phone text, is_group boolean);
        create table wa_messages (id int, conversation_id int, wa_message_id text unique,
          direction text, media_type text, sent_at timestamptz, created_at timestamptz, error text);
        create table wa_sales_calls (instance_id int, call_id text, phone text, started_at timestamptz);
        create table personal_report_settings (phone text, verified_at timestamptz);
        create table wa_team_numbers (member_key text);
        insert into wa_instances values (1, 'tenka', '5511999999999');
        insert into wa_conversations values
          (1,1,'5511999990001',false),(2,1,'5511999990002',false),
          (3,1,'5511999990003',false),(4,1,'',false),(5,1,'',true);
        insert into wa_messages values
          (1,1,'a','out','audio','2026-11-30 12:00+00','2026-11-30 12:00+00',null),
          (2,1,'b','out','text','2026-11-30 12:01+00','2026-11-30 12:01+00',null),
          (3,2,'c','in','text','2026-11-29 12:00+00','2026-11-29 12:00+00',null),
          (4,2,'d','out','text','2026-11-30 12:00+00','2026-11-30 12:00+00',null),
          (5,3,null,'out','text','2026-11-30 11:00+00','2026-11-30 11:00+00','falhou'),
          (6,3,'e','out','text','2026-11-30 12:00+00','2026-11-30 12:00+00',null),
          (7,4,'f','out','text','2026-11-30 12:00+00','2026-11-30 12:00+00',null),
          (8,5,'g','out','text','2026-11-30 12:00+00','2026-11-30 12:00+00',null)
          on conflict (wa_message_id) do nothing;
        insert into wa_messages values
          (9,1,'a','out','audio','2026-11-30 12:00+00','2026-11-30 12:00+00',null)
          on conflict (wa_message_id) do nothing;
        insert into wa_sales_calls values
          (1,'call-1','5511999990001','2026-11-30 13:00+00'),
          (1,'call-2','5511999990001','2026-11-30 14:00+00'),
          (1,'call-3','5511999990002','2026-11-30 21:00+00');
      `);
      const snapshot = await collectReminderSnapshot(db as unknown as Pick<Pool, 'query'>,
        '2026-11-30', 'America/Sao_Paulo', ['sales'], new Date('2026-11-30T20:00:00Z'));
      expect(Object.fromEntries(snapshot.indicators.map((item) => [item.key, item.value])))
        .toEqual({ outgoing_calls_today: 2, messages_sent_today: 4 });
      expect(renderReminderPreview(snapshot)).toBe('*Tenka · Resumo diário · 30/11*\n\n📞 *Ligações registradas* — 2\n💬 Mensagens enviadas: 4');
      await db.exec("insert into personal_report_settings values ('5511999990003', now())");
      const withoutTeamNumber = await collectReminderSnapshot(db as unknown as Pick<Pool, 'query'>,
        '2026-11-30', 'America/Sao_Paulo', ['sales'], new Date('2026-11-30T20:00:00Z'));
      expect(withoutTeamNumber.indicators.find((item) => item.key === 'messages_sent_today')?.value).toBe(3);
      await db.exec('delete from wa_sales_calls');
      const noEvidence = await collectReminderSnapshot(db as unknown as Pick<Pool, 'query'>,
        '2026-11-30', 'America/Sao_Paulo', ['sales'], new Date('2026-11-30T20:00:00Z'));
      expect(renderReminderPreview(noEvidence)).toContain('📞 *Ligações* — dado indisponível');
      await db.exec("insert into wa_sales_calls values (1,'older','5511999990001','2026-11-29 13:00+00')");
      const zeroToday = await collectReminderSnapshot(db as unknown as Pick<Pool, 'query'>,
        '2026-11-30', 'America/Sao_Paulo', ['sales'], new Date('2026-11-30T20:00:00Z'));
      expect(renderReminderPreview(zeroToday)).toContain('📞 *Ligações registradas* — 0');
    } finally {
      await db.close();
    }
  });
});
