import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let db: PGlite;
const instanceId = '11111111-1111-4111-8111-111111111111';
const conversationId = '22222222-2222-4222-8222-222222222222';
const jid = '12345@g.us';

vi.mock('../db/pool', () => ({
  getPool: () => db,
  withActor: async (_userId: string | null, fn: (client: PGlite) => Promise<unknown>) => fn(db),
}));
vi.mock('../whatsapp/evolution', () => ({
  listGroups: vi.fn(async () => [{ jid, subject: 'Equipe Tenka' }]),
}));
vi.mock('../whatsapp/outbound', () => ({
  requireConnectedInstance: async () => ({ cfg: {}, instance: { id: instanceId, evolution_instance: 'tenka' } }),
  deliver: vi.fn(async () => ({ ok: true })),
}));
vi.mock('../whatsapp/repo', () => ({
  getConversation: async () => ({ id: conversationId, instance_id: instanceId,
    remote_jid: jid, is_group: true }),
}));
vi.mock('./preview', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./preview')>();
  return { ...actual, collectReminderSnapshot: async (_db: unknown, date: string, timeZone: string, sections: string[]) => ({
    date, timeZone, asOf: '2026-11-30T11:00:00.000Z', indicators: [{
      key: 'tasks_today', label: 'Para hoje', value: 2,
      unit: 'count', source: 'dailies', asOf: '2026-11-30T11:00:00.000Z',
    }, ...(sections.includes('billing_links') ? [{
      key: 'collections_to_notify', label: 'Para avisar hoje', value: 2,
      unit: 'count', source: 'finance', asOf: '2026-11-30T11:00:00.000Z',
    }] : [])],
  }) };
});
vi.mock('./weekly', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./weekly')>();
  return { ...actual, collectWeeklySnapshot: async (_db: unknown, date: string, timeZone: string) => ({
    date, timeZone, asOf: '2026-11-30T11:00:00.000Z',
    previousWeek: { from: '2026-11-16', to: '2026-11-23', end: '2026-11-22' },
    currentWeek: { from: '2026-11-23', to: '2026-11-30', end: '2026-11-29' },
    metrics: [{ key: 'receipts', label: 'Recebimentos confirmados', unit: 'cents',
      previous: 10000, current: 12000, delta: 2000, percent: 20 }],
  }) };
});

import { deliver } from '../whatsapp/outbound';
import { buildReminderReport } from './report';
import { dueDate, runReminderWorker, sendTestReminder } from './worker';

const monday = new Date('2026-11-30T11:00:00.000Z'); // segunda, 08:00 em São Paulo

describe('worker dos lembretes internos', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    db = new PGlite();
    await db.exec(`
      create table public.profiles (id uuid primary key);
      create table public.wa_conversations (id uuid primary key, instance_id uuid,
        remote_jid text, push_name text, is_group boolean default true);
      create function public.touch_updated_at() returns trigger language plpgsql as $$
      begin new.updated_at := now(); return new; end $$;
    `);
    await db.exec(readFileSync(resolve(process.cwd(), 'migrations/0051_internal_reminders.sql'), 'utf8'));
    await db.exec(readFileSync(resolve(process.cwd(), 'migrations/0052_internal_reminder_delivery.sql'), 'utf8'));
    await db.exec(readFileSync(resolve(process.cwd(), 'migrations/0053_reminder_test_sends.sql'), 'utf8'));
    await db.query('insert into public.profiles (id) values ($1)', [instanceId]);
    await db.query(`insert into public.wa_conversations (id, instance_id, remote_jid, push_name)
      values ($1,$2,$3,'Equipe Tenka')`, [conversationId, instanceId, jid]);
  });
  afterEach(async () => { await db.close(); });

  it('envia uma única vez na data local e persiste o resumo e o resultado', async () => {
    await db.query(`insert into public.internal_reminders
      (name, cadence, weekdays, local_time, section_keys, target_conversation_id, enabled, enabled_at)
      values ('Manhã', 'daily', array[1,2,3,4,5]::smallint[], '08:00', array['agenda'], $1,
        true, '2026-11-30T10:00:00Z')`, [conversationId]);
    await runReminderWorker(new Date('2026-11-30T10:59:00Z'));
    expect(deliver).not.toHaveBeenCalled();
    await runReminderWorker(monday);
    await runReminderWorker(new Date('2026-11-30T11:01:00Z'));
    expect(deliver).toHaveBeenCalledTimes(1);
    const { rows } = await db.query<{ status: string; local_date: string;
      message_text: string; snapshot: { indicators: unknown[] } }>(
      'select status, local_date::text as local_date, message_text, snapshot from public.internal_reminder_deliveries');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'sent', local_date: '2026-11-30' });
    expect(rows[0]?.message_text).toContain('🗓️ *Tarefas* — 2 para hoje');
    expect(rows[0]?.snapshot.indicators).toHaveLength(1);
  });

  it('não envia o horário já passado ao ativar e agenda o semanal no dia escolhido', () => {
    const reminder = {
      id: 'x', name: 'Manhã', cadence: 'daily' as const, weekdays: [1],
      local_time: '08:00:00', time_zone: 'America/Sao_Paulo', section_keys: ['agenda' as const],
      target_conversation_id: conversationId, group_jid: jid, group_name: 'Equipe Tenka',
      enabled: true, enabled_at: '2026-11-30T12:00:00Z',
    };
    expect(dueDate(reminder, new Date('2026-11-30T12:05:00Z'))).toBeNull();
    expect(dueDate({ ...reminder, cadence: 'weekly', enabled_at: '2026-11-30T10:00:00Z' }, monday))
      .toBe('2026-11-30');
  });

  it('suprime um total duplicado só com a lista habilitada para o mesmo grupo e dia', async () => {
    const { rows: [companion] } = await db.query<{ id: string }>(`insert into public.internal_reminders
      (name, cadence, weekdays, local_time, section_keys, target_conversation_id, enabled, enabled_at)
      values ('Projetos e diárias', 'daily', array[1]::smallint[], '08:10', array['agenda_list'], $1,
        true, '2026-11-30T10:00:00Z') returning id`, [conversationId]);
    const preview = (target = conversationId, day = '2026-11-30') => buildReminderReport(
      db as unknown as Parameters<typeof buildReminderReport>[0], 'daily', day, 'America/Sao_Paulo',
      ['agenda', 'billing_links'], monday, { conversationId: target });
    expect((await preview()).text).not.toContain('*Tarefas*');
    expect((await preview(instanceId)).text).toContain('*Tarefas*');
    expect((await preview(conversationId, '2026-12-01')).text).toContain('*Tarefas*');
    await db.query(`insert into public.internal_reminder_deliveries
      (reminder_id, reminder_name, local_date, local_time, time_zone, group_jid, group_name, status)
      values ($1, 'Projetos e diárias', '2026-11-30', '08:10', 'America/Sao_Paulo', $2, 'Equipe Tenka', 'failed')`,
    [companion!.id, jid]);
    expect((await preview()).text).toContain('*Tarefas*');
    await db.query(`update public.internal_reminder_deliveries set status = 'sent',
      snapshot = '{"indicators":[{"key":"tasks_pending","value":0},{"key":"status_pending","value":null}]}'`);
    expect((await preview()).text).not.toContain('*Tarefas*');
    await db.query('update public.internal_reminders set enabled = false where id = $1', [companion!.id]);
    expect((await preview()).text).toContain('*Tarefas*');
  });

  it('registra horário perdido sem disparar um resumo da manhã tarde demais', async () => {
    await db.query(`insert into public.internal_reminders
      (name, cadence, weekdays, local_time, section_keys, target_conversation_id, enabled, enabled_at)
      values ('Manhã', 'daily', array[1]::smallint[], '08:00', array['agenda'], $1,
        true, '2026-11-30T10:00:00Z')`, [conversationId]);
    await runReminderWorker(new Date('2026-11-30T12:01:00Z'));
    expect(deliver).not.toHaveBeenCalled();
    const { rows } = await db.query<{ status: string; error_code: string }>(
      'select status, error_code from public.internal_reminder_deliveries');
    expect(rows[0]).toEqual({ status: 'failed', error_code: 'horario-perdido' });
  });

  it('não repete a ocorrência se o WhatsApp não confirmou o envio', async () => {
    await db.query(`insert into public.internal_reminders
      (name, cadence, weekdays, local_time, section_keys, target_conversation_id, enabled, enabled_at)
      values ('Manhã', 'daily', array[1]::smallint[], '08:00', array['agenda'], $1,
        true, '2026-11-30T10:00:00Z')`, [conversationId]);
    vi.mocked(deliver).mockResolvedValueOnce({ ok: false, error: 'timeout' });
    await runReminderWorker(monday);
    await runReminderWorker(new Date('2026-11-30T11:01:00Z'));
    expect(deliver).toHaveBeenCalledTimes(1);
    const { rows } = await db.query<{ status: string; error_code: string }>(
      'select status, error_code from public.internal_reminder_deliveries');
    expect(rows[0]).toEqual({ status: 'uncertain', error_code: 'envio-nao-confirmado' });
  });

  it('envia teste marcado com dados atuais, limita repetição e preserva o agendamento', async () => {
    const { rows: reminders } = await db.query<{ id: string }>(`insert into public.internal_reminders
      (name, cadence, weekdays, local_time, section_keys, target_conversation_id)
      values ('Manhã', 'daily', array[1]::smallint[], '08:00', array['agenda'], $1)
      returning id`, [conversationId]);
    const reminderId = reminders[0]!.id;
    const now = new Date();
    const sent = await sendTestReminder(reminderId, instanceId, now);
    expect(sent).toMatchObject({ status: 'sent' });
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(vi.mocked(deliver).mock.calls[0]?.[1].body).toContain('🧪 *TESTE — envio manual*');
    expect(vi.mocked(deliver).mock.calls[0]?.[1].body).toContain('🗓️ *Tarefas* — 2 para hoje');
    expect(await sendTestReminder(reminderId, instanceId, now)).toEqual({ error: 'test-too-soon' });
    const history = await db.query<{ kind: string; initiated_by: string; status: string }>(
      'select kind, initiated_by, status from public.internal_reminder_deliveries');
    expect(history.rows).toEqual([{ kind: 'test', initiated_by: instanceId, status: 'sent' }]);
    await db.query(`insert into public.internal_reminder_deliveries
      (reminder_id, reminder_name, local_date, local_time, time_zone, group_jid, group_name)
      values ($1, 'Manhã', $2::date, '08:00', 'America/Sao_Paulo', $3, 'Equipe Tenka')`,
    [reminderId, new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now), jid]);
    expect((await db.query('select id from public.internal_reminder_deliveries')).rows).toHaveLength(2);
  });

  it('lista de grupos recusada (vazia): envia para o grupo salvo, sem repetir a consulta', async () => {
    const { listGroups } = await import('../whatsapp/evolution');
    vi.mocked(listGroups).mockClear();
    vi.mocked(listGroups).mockResolvedValueOnce([]);
    const { rows } = await db.query<{ id: string }>(`insert into public.internal_reminders
      (name, cadence, weekdays, local_time, section_keys, target_conversation_id)
      values ('Vendas', 'daily', array[1,2,3,4,5]::smallint[], '17:00',
        array['agenda'], $1) returning id`, [conversationId]);
    expect(await sendTestReminder(rows[0]!.id, instanceId, monday)).toMatchObject({ status: 'sent' });
    expect(vi.mocked(listGroups)).toHaveBeenCalledTimes(1);
  });

  it('lista veio e o grupo não está nela: a Tenka saiu do grupo, não envia', async () => {
    const { listGroups } = await import('../whatsapp/evolution');
    vi.mocked(listGroups).mockResolvedValueOnce([{ jid: 'outro@g.us', subject: 'Outro' }]);
    const { rows } = await db.query<{ id: string }>(`insert into public.internal_reminders
      (name, cadence, weekdays, local_time, section_keys, target_conversation_id)
      values ('Manhã', 'daily', array[1,2,3,4,5]::smallint[], '08:00',
        array['agenda'], $1) returning id`, [conversationId]);
    expect(await sendTestReminder(rows[0]!.id, instanceId, monday)).toMatchObject({ status: 'failed' });
  });

  it('usa o resumo de semanas encerradas no teste de um lembrete semanal', async () => {
    const { rows } = await db.query<{ id: string }>(`insert into public.internal_reminders
      (name, cadence, weekdays, local_time, section_keys, target_conversation_id)
      values ('Crescimento', 'weekly', array[1]::smallint[], '08:00',
        array['weekly_growth'], $1) returning id`, [conversationId]);
    expect(await sendTestReminder(rows[0]!.id, instanceId, monday)).toMatchObject({ status: 'sent' });
    const body = vi.mocked(deliver).mock.calls[0]?.[1].body;
    expect(body).toContain('🧪 *TESTE — envio manual*');
    expect(body).toContain('*Tenka · semana 23/11 a 29/11*');
    expect(body).toContain('💵 *Recebido* —');
  });
});
