import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

let db: PGlite;
const actorId = '11111111-1111-4111-8111-111111111111';
const groupId = '22222222-2222-4222-8222-222222222222';
const jid = '12345@g.us';
const applyWebhookMock = vi.hoisted(() => vi.fn());

vi.mock('../auth/middleware', () => ({
  adminOnly: { preHandler: async (req: { userId?: string }) => { req.userId = actorId; } },
}));
vi.mock('../db/pool', () => ({
  getPool: () => db,
  withActor: async (_userId: string, fn: (client: PGlite) => Promise<unknown>) => fn(db),
}));
vi.mock('../whatsapp/outbound', () => ({
  requireConnectedInstance: async () => ({ cfg: {}, instance: { id: groupId, evolution_instance: 'tenka' } }),
}));
vi.mock('../whatsapp/evolution', () => ({
  listGroups: async () => [{ jid, subject: 'Equipe Tenka' }],
  applyWebhook: applyWebhookMock,
}));
vi.mock('../whatsapp/repo', () => ({
  ensureConversation: async (_client: PGlite, input: { remoteJid: string }) => {
    await db.query(`insert into public.wa_conversations (id, remote_jid, push_name)
      values ($1, $2, 'Equipe Tenka') on conflict (id) do nothing`, [groupId, input.remoteJid]);
    return { id: groupId };
  },
}));

import { reminderRoutes } from './routes';

const input = {
  name: 'Manhã', cadence: 'daily', weekdays: [1, 2, 3, 4, 5],
  localTime: '08:00', timeZone: 'America/Sao_Paulo',
  sectionKeys: ['agenda', 'receivables'], targetGroupJid: jid,
};

describe('configurações de lembretes', () => {
  const app = Fastify();
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      create table public.profiles (id uuid primary key);
      create table public.wa_conversations (id uuid primary key, instance_id uuid,
        remote_jid text, push_name text, is_group boolean default true);
      create function public.touch_updated_at() returns trigger language plpgsql as $$
      begin new.updated_at := now(); return new; end $$;
      insert into public.profiles values ('${actorId}');
    `);
    await db.exec(readFileSync(resolve(process.cwd(), 'migrations/0051_internal_reminders.sql'), 'utf8'));
    await db.exec(readFileSync(resolve(process.cwd(), 'migrations/0052_internal_reminder_delivery.sql'), 'utf8'));
    await db.exec(readFileSync(resolve(process.cwd(), 'migrations/0053_reminder_test_sends.sql'), 'utf8'));
    await app.register(reminderRoutes);
  });
  afterAll(async () => { await app.close(); await db.close(); });

  it('cria, edita, duplica e mantém todos desativados', async () => {
    const created = await app.inject({ method: 'POST', url: '/internal-reminders', payload: { ...input, enabled: true } });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    const edited = await app.inject({ method: 'PUT', url: `/internal-reminders/${id}`, payload: { ...input, name: 'Manhã atualizada' } });
    expect(edited.statusCode).toBe(200);
    const duplicated = await app.inject({ method: 'POST', url: `/internal-reminders/${id}/duplicate` });
    expect(duplicated.statusCode).toBe(201);
    const listed = await app.inject({ method: 'GET', url: '/internal-reminders' });
    const reminders = listed.json().reminders as Array<{ name: string; enabled: boolean; targetGroupName: string }>;
    expect(reminders).toHaveLength(2);
    expect(reminders.map((item) => item.name)).toEqual(['Manhã atualizada', 'Manhã atualizada (cópia)']);
    expect(reminders.every((item) => !item.enabled && item.targetGroupName === 'Equipe Tenka')).toBe(true);
    expect((await app.inject({ method: 'POST', url: `/internal-reminders/${id}/pause` })).statusCode).toBe(200);
  });

  it('recusa grupo alheio e semana com mais de um dia', async () => {
    const wrongGroup = await app.inject({ method: 'POST', url: '/internal-reminders',
      payload: { ...input, targetGroupJid: 'outro@g.us' } });
    expect(wrongGroup.statusCode).toBe(409);
    const wrongWeek = await app.inject({ method: 'POST', url: '/internal-reminders',
      payload: { ...input, cadence: 'weekly', weekdays: [1, 2] } });
    expect(wrongWeek.statusCode).toBe(400);
  });

  it('habilita eventos de chamada ao ativar o resumo de vendas', async () => {
    await db.query('update public.wa_conversations set instance_id = $1 where id = $1', [groupId]);
    const created = await app.inject({ method: 'POST', url: '/internal-reminders',
      payload: { ...input, name: 'Vendas', localTime: '17:00', sectionKeys: ['sales'] } });
    expect(created.statusCode).toBe(201);
    const activated = await app.inject({ method: 'POST', url: `/internal-reminders/${created.json().id}/activate` });
    expect(activated.json()).toEqual({ ok: true });
    expect(applyWebhookMock).toHaveBeenCalledWith({}, 'tenka');
  });

  it('ativa lembretes com grupo da instância, pausa na edição e expõe histórico', async () => {
    await db.query('update public.wa_conversations set instance_id = $1 where id = $1', [groupId]);
    const created = await app.inject({ method: 'POST', url: '/internal-reminders', payload: input });
    const id = created.json().id as string;
    const activated = await app.inject({ method: 'POST', url: `/internal-reminders/${id}/activate` });
    expect(activated.json()).toEqual({ ok: true });
    const active = await db.query<{ enabled: boolean; enabled_at: Date }>(
      'select enabled, enabled_at from public.internal_reminders where id = $1', [id]);
    expect(active.rows[0]?.enabled).toBe(true);
    expect(active.rows[0]?.enabled_at).toBeTruthy();

    expect((await app.inject({ method: 'PUT', url: `/internal-reminders/${id}`,
      payload: { ...input, name: 'Nova manhã' } })).statusCode).toBe(200);
    const paused = await db.query<{ enabled: boolean; enabled_at: Date | null }>(
      'select enabled, enabled_at from public.internal_reminders where id = $1', [id]);
    expect(paused.rows[0]).toMatchObject({ enabled: false, enabled_at: null });

    const weekly = await app.inject({ method: 'POST', url: '/internal-reminders', payload: {
      ...input, cadence: 'weekly', weekdays: [1], sectionKeys: ['weekly_growth'],
    } });
    expect((await app.inject({ method: 'POST',
      url: `/internal-reminders/${weekly.json().id}/activate` })).json()).toEqual({ ok: true });

    await db.query(`insert into public.internal_reminder_deliveries
      (reminder_id, reminder_name, local_date, local_time, time_zone, group_jid, group_name, status)
      values ($1, 'Nova manhã', '2026-11-30', '08:00', 'America/Sao_Paulo', $2, 'Equipe Tenka', 'sent')`, [id, jid]);
    const history = await app.inject({ method: 'GET', url: '/internal-reminders/history' });
    expect(history.statusCode).toBe(200);
    expect(history.json().deliveries[0]).toMatchObject({ reminderId: id, kind: 'scheduled', status: 'sent' });
  });

  it('recusa ativar um destino que saiu da instância da Tenka', async () => {
    const created = await app.inject({ method: 'POST', url: '/internal-reminders', payload: input });
    const other = '33333333-3333-4333-8333-333333333333';
    await db.query('update public.wa_conversations set instance_id = $1 where id = $2', [other, groupId]);
    const activated = await app.inject({ method: 'POST',
      url: `/internal-reminders/${created.json().id}/activate` });
    expect(activated.json()).toEqual({ error: 'group-from-other-instance' });
    await db.query('update public.wa_conversations set instance_id = $1 where id = $1', [groupId]);
  });
});
