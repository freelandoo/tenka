import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const userId = '11111111-1111-4111-8111-111111111111';
const otherId = '22222222-2222-4222-8222-222222222222';
const projectId = '33333333-3333-4333-8333-333333333333';
let db: PGlite;

vi.mock('../db/pool', () => ({
  getPool: () => db,
  withActor: async (_userId: string | null, fn: (client: PGlite) => Promise<unknown>) => fn(db),
}));
vi.mock('../auth/middleware', () => ({
  staffOnly: { preHandler: async (req: { userId?: string; profile?: { name: string } }) => {
    req.userId = userId;
    req.profile = { name: 'João Victor' };
  } },
}));
vi.mock('../whatsapp/outbound', () => ({ sendPersonalText: vi.fn(async () => undefined) }));

import { sendPersonalText } from '../whatsapp/outbound';
import { personalReportRoutes } from './routes';
import { runPersonalReportWorker } from './worker';
import { dueTimes, normalizeBrazilianPhone } from './schedule';

describe('resumo pessoal', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    db = new PGlite();
    await db.exec(`
      create table public.profiles (id uuid primary key, name text not null, active boolean not null,
        role text not null);
      create table public.projects (id uuid primary key, name text not null, due_date date not null,
        archived_at timestamptz, status text not null);
      create table public.project_assignees (project_id uuid not null, user_id uuid not null,
        assigned_at timestamptz not null);
      create table public.daily_tasks (id uuid primary key, title text not null, day date not null,
        row_key text not null, project_id uuid, assignee_id uuid, position integer not null);
    `);
    await db.exec(readFileSync(resolve(process.cwd(), 'migrations/0066_personal_reports.sql'), 'utf8'));
    await db.query(`insert into public.profiles values ($1,'João Victor',true,'staff'),
      ($2,'Outra pessoa',true,'staff')`, [userId, otherId]);
  });
  afterEach(async () => { await db.close(); });

  it('aceita vários horários, confirma o número e bloqueia ativação prematura', async () => {
    const app = Fastify();
    await app.register(personalReportRoutes);
    expect((await app.inject({ method: 'GET', url: '/personal-reports/me' })).json())
      .toMatchObject({ phone: '', enabled: false, localTimes: ['08:00'] });
    const saved = await app.inject({ method: 'PUT', url: '/personal-reports/me',
      payload: { phone: '(11) 99999-9999', enabled: false, localTimes: ['17:00', '08:00'] } });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ phone: '+5511999999999', verified: false,
      localTimes: ['08:00', '17:00'] });
    expect((await app.inject({ method: 'PUT', url: '/personal-reports/me',
      payload: { phone: '+5511999999999', enabled: true, localTimes: ['08:00'] } })).statusCode)
      .toBe(409);
    expect((await app.inject({ method: 'POST', url: '/personal-reports/me/verification' })).statusCode)
      .toBe(200);
    const code = vi.mocked(sendPersonalText).mock.calls[0]![1].match(/\b\d{6}\b/)![0];
    expect((await app.inject({ method: 'POST', url: '/personal-reports/me/confirm',
      payload: { code: '000000' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/personal-reports/me/confirm',
      payload: { code } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'PUT', url: '/personal-reports/me',
      payload: { phone: '+5511999999999', enabled: true, localTimes: ['08:00', '17:00'] } })).json())
      .toMatchObject({ enabled: true, verified: true });
    expect((await app.inject({ method: 'POST', url: '/personal-reports/me/test' })).statusCode)
      .toBe(200);
    expect(vi.mocked(sendPersonalText).mock.calls[1]![1]).toContain('TESTE — resumo pessoal');
    expect((await app.inject({ method: 'PUT', url: '/personal-reports/me',
      payload: { phone: '+5511888888888', enabled: false, localTimes: ['08:00', '08:00'] } })).statusCode)
      .toBe(400);
    expect((await app.inject({ method: 'PUT', url: '/personal-reports/me',
      payload: { phone: '+5511888888888', enabled: false, localTimes: ['08:00'] } })).json())
      .toMatchObject({ enabled: false, verified: false });
    expect((await app.inject({ method: 'POST', url: '/personal-reports/me/test' })).statusCode)
      .toBe(409);
    await app.close();
  });

  it('envia apenas dados atribuídos ao usuário, uma vez por horário e dia', async () => {
    await db.query(`insert into public.projects values ($1,'Projeto João','2026-12-03',null,'em_andamento'),
      ($2,'Projeto alheio','2026-12-03',null,'em_andamento')`, [projectId, otherId]);
    await db.query(`insert into public.project_assignees values ($1,$2,'2026-11-30T10:00:00Z'),
      ($3,$4,'2026-11-30T10:00:00Z')`, [projectId, userId, otherId, otherId]);
    await db.query(`insert into public.daily_tasks values ($1,'Tarefa João','2026-11-30',
      'planejamento',$2,$3,0),($4,'Segredo alheio','2026-11-30','planejamento',$5,$6,0)`,
    [userId, projectId, userId, otherId, otherId, otherId]);
    await db.query(`insert into public.personal_report_settings
      (user_id, phone, verified_at, enabled, local_times, effective_at)
      values ($1,'5511999999999','2026-11-30T10:00:00Z',true,
        array['08:00'::time,'17:00'::time],'2026-11-30T10:00:00Z')`, [userId]);
    await runPersonalReportWorker(new Date('2026-11-30T11:00:00Z'));
    await runPersonalReportWorker(new Date('2026-11-30T11:01:00Z'));
    await runPersonalReportWorker(new Date('2026-11-30T20:00:00Z'));
    expect(sendPersonalText).toHaveBeenCalledTimes(2);
    const body = vi.mocked(sendPersonalText).mock.calls[0]![1];
    expect(body).toContain('Tarefa João');
    expect(body).toContain('Projeto João');
    expect(body).not.toContain('Segredo alheio');
    expect(body).not.toContain('Projeto alheio');
    const deliveries = await db.query<{ status: string }>('select status from public.personal_report_deliveries');
    expect(deliveries.rows).toEqual([{ status: 'sent' }, { status: 'sent' }]);
  });

  it('não dispara após desativação, troca de horário ou perda da confirmação', () => {
    const monday = new Date('2026-11-30T11:00:00Z');
    const settings = { enabled: true, verified_at: '2026-11-29T10:00:00Z',
      effective_at: '2026-11-30T10:00:00Z', local_times: ['08:00:00', '17:00:00'] };
    expect(dueTimes(settings, monday)).toEqual(['08:00']);
    expect(dueTimes({ ...settings, enabled: false }, monday)).toEqual([]);
    expect(dueTimes({ ...settings, verified_at: null }, monday)).toEqual([]);
    expect(dueTimes({ ...settings, effective_at: '2026-11-30T12:00:00Z' }, monday)).toEqual([]);
    expect(normalizeBrazilianPhone('11999999999')).toBe('5511999999999');
    expect(normalizeBrazilianPhone('123')).toBeNull();
  });

  it('não repete uma ocorrência cujo envio ficou sem confirmação', async () => {
    await db.query(`insert into public.personal_report_settings
      (user_id, phone, verified_at, enabled, local_times, effective_at)
      values ($1,'5511999999999','2026-11-30T10:00:00Z',true,
        array['08:00'::time],'2026-11-30T10:00:00Z')`, [userId]);
    vi.mocked(sendPersonalText).mockRejectedValueOnce(new Error('timeout'));
    await expect(runPersonalReportWorker(new Date('2026-11-30T11:00:00Z'))).rejects.toThrow();
    await runPersonalReportWorker(new Date('2026-11-30T11:01:00Z'));
    expect(sendPersonalText).toHaveBeenCalledTimes(1);
    const { rows } = await db.query<{ status: string }>(
      'select status from public.personal_report_deliveries');
    expect(rows).toEqual([{ status: 'uncertain' }]);
  });
});
