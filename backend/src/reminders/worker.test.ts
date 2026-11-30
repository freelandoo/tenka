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
  listGroups: async () => [{ jid, subject: 'Equipe Tenka' }],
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
  return { ...actual, collectReminderSnapshot: async (_db: unknown, date: string, timeZone: string) => ({
    date, timeZone, asOf: '2026-11-30T11:00:00.000Z', indicators: [{
      key: 'planning_today', label: 'Em planejamento hoje', value: 2,
      unit: 'count', source: 'dailies', asOf: '2026-11-30T11:00:00.000Z',
    }],
  }) };
});

import { deliver } from '../whatsapp/outbound';
import { dueDate, runReminderWorker } from './worker';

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
    expect(rows[0]?.message_text).toContain('Em planejamento hoje: 2');
    expect(rows[0]?.snapshot.indicators).toHaveLength(1);
  });

  it('não envia o horário já passado ao ativar e não agenda o semanal na etapa 4', () => {
    const reminder = {
      id: 'x', name: 'Manhã', cadence: 'daily' as const, weekdays: [1],
      local_time: '08:00:00', time_zone: 'America/Sao_Paulo', section_keys: ['agenda' as const],
      target_conversation_id: conversationId, group_jid: jid, group_name: 'Equipe Tenka',
      enabled: true, enabled_at: '2026-11-30T12:00:00Z',
    };
    expect(dueDate(reminder, new Date('2026-11-30T12:05:00Z'))).toBeNull();
    expect(dueDate({ ...reminder, cadence: 'weekly' }, monday)).toBeNull();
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
});
