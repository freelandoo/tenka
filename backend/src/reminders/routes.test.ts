import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

let db: PGlite;
const actorId = '11111111-1111-4111-8111-111111111111';
const groupId = '22222222-2222-4222-8222-222222222222';
const jid = '12345@g.us';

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
      create table public.wa_conversations (id uuid primary key, remote_jid text, push_name text);
      create function public.touch_updated_at() returns trigger language plpgsql as $$
      begin new.updated_at := now(); return new; end $$;
      insert into public.profiles values ('${actorId}');
    `);
    await db.exec(readFileSync(resolve(process.cwd(), 'migrations/0051_internal_reminders.sql'), 'utf8'));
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
});
