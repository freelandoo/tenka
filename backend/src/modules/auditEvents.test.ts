import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { PGlite, type Extension } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ db: null as unknown as PGlite }));
vi.mock('../db/pool', () => ({ getPool: () => ({ query: (sql: string, values?: unknown[]) => state.db.query(sql, values) }) }));
vi.mock('../auth/middleware', () => ({
  adminOnly: { preHandler: async (req: { headers: Record<string, string> }, reply: { code: (n: number) => { send: (x: unknown) => void } }) => {
    if (req.headers['x-test-role'] !== 'admin') reply.code(403).send({ error: 'forbidden' });
  } },
}));
import { auditEventRoutes } from './auditEvents';

let app: ReturnType<typeof Fastify>;

beforeAll(async () => {
  // @ts-ignore -- export map da contribuição existe em runtime.
  const { pgcrypto } = (await import('@electric-sql/pglite/contrib/pgcrypto')) as { pgcrypto: Extension };
  state.db = new PGlite({ extensions: { pgcrypto }, parsers: { 20: (v: string) => Number(v) } });
  const dir = resolve(__dirname, '../../migrations');
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) {
    await state.db.exec(readFileSync(resolve(dir, file), 'utf8'));
  }
  app = Fastify();
  await app.register(auditEventRoutes);
}, 60_000);

afterAll(async () => { await app.close(); await state.db.close(); });

describe('registro de auditoria', () => {
  it('protege a consulta e pagina eventos confirmados de produtos', async () => {
    const forbidden = await app.inject({ method: 'GET', url: '/admin/audit-events' });
    expect(forbidden.statusCode).toBe(403);
    const actor = await state.db.query<{ id: string }>(
      `insert into public.users(email) values ('audit@example.com') returning id`);
    await state.db.query(`update public.profiles set name = 'Victor', role = 'admin' where id = $1`, [actor.rows[0]!.id]);
    await state.db.query("select set_config('app.user_id', $1, false)", [actor.rows[0]!.id]);
    const product = await state.db.query<{ id: string }>(
      `insert into public.products(slug,name,kind,category,price_cents,custom)
       values ('audit-test','Produto de auditoria','fixed','loja',10000,true) returning id`);
    await state.db.query(`update public.products set name = 'Produto editado' where id = $1`, [product.rows[0]!.id]);
    await state.db.query("select set_config('app.user_id', '', false)");
    const page = await app.inject({ method: 'GET', url: '/admin/audit-events?area=loja&limit=1',
      headers: { 'x-test-role': 'admin' } });
    expect(page.statusCode, page.body).toBe(200);
    expect(page.json().events[0]).toMatchObject({ action: 'update', actorName: 'Victor',
      entityLabel: 'Produto editado', origin: 'manual', status: 'success' });
    expect(page.json().nextCursor).toBeTruthy();
    const next = await app.inject({ method: 'GET',
      url: `/admin/audit-events?area=loja&limit=1&cursor=${page.json().nextCursor}`,
      headers: { 'x-test-role': 'admin' } });
    expect(next.json().events[0]).toMatchObject({ action: 'insert', entityId: product.rows[0]!.id });
  });

  it('preserva a prova após exclusão e não revela mensagem nem endereço do grupo', async () => {
    const { rows } = await state.db.query<{ id: string }>(
      `insert into public.internal_reminder_deliveries
       (reminder_name,local_date,local_time,time_zone,group_jid,group_name,message_text)
       values ('Resumo','2026-12-01','08:00','America/Sao_Paulo','secret-group@g.us','Equipe','texto secreto')
       returning id`);
    await state.db.query(`update public.internal_reminder_deliveries
      set status = 'failed', error_code = 'grupo-ausente' where id = $1`, [rows[0]!.id]);
    await state.db.query('delete from public.internal_reminder_deliveries where id = $1', [rows[0]!.id]);
    const result = await app.inject({ method: 'GET', url: '/admin/audit-events?area=whatsapp',
      headers: { 'x-test-role': 'admin' } });
    expect(result.statusCode, result.body).toBe(200);
    expect(result.json().events).toEqual(expect.arrayContaining([
      expect.objectContaining({ entityId: rows[0]!.id, status: 'failed', errorCode: 'grupo-ausente' }),
    ]));
    expect(result.body).not.toContain('texto secreto');
    expect(result.body).not.toContain('secret-group@g.us');
    expect(await state.db.query('select id from public.audit_events where entity_id = $1', [rows[0]!.id]))
      .toMatchObject({ rows: expect.arrayContaining([expect.objectContaining({ id: expect.any(String) })]) });
  });

  it('sinaliza duas criações da mesma ocorrência sem contar atualização como repetição', async () => {
    const series = await state.db.query<{ id: string }>(
      `insert into public.daily_task_series(title,frequency,weekdays,starts_on,generated_until)
       values ('Reunião','weekly',array[2]::smallint[],'2026-12-01','2026-11-30') returning id`);
    const create = () => state.db.query<{ id: string }>(
      `insert into public.daily_tasks(title,day,series_id,series_day)
       values ('Reunião','2026-12-01',$1,'2026-12-01') returning id`, [series.rows[0]!.id]);
    const first = await create();
    await state.db.query(`delete from public.daily_tasks where id = $1`, [first.rows[0]!.id]);
    await create();
    const result = await app.inject({ method: 'GET',
      url: '/admin/audit-events?area=diarias&q=Reuni%C3%A3o', headers: { 'x-test-role': 'admin' } });
    expect(result.statusCode, result.body).toBe(200);
    const generated = result.json().events.filter((event: { action: string }) => event.action === 'generated');
    expect(generated).toHaveLength(2);
    expect(generated[0]).toMatchObject({ repeatCount: 2, suspicious: true, origin: 'system' });
    const suspicious = await app.inject({ method: 'GET',
      url: '/admin/audit-events?area=diarias&suspicious=true', headers: { 'x-test-role': 'admin' } });
    expect(suspicious.statusCode, suspicious.body).toBe(200);
    expect(suspicious.json().events.map((event: { action: string }) => event.action))
      .toEqual(['generated', 'generated']);
  });

  it('expõe tentativas financeiras repetidas sem vazar payload do provedor', async () => {
    const project = await state.db.query<{ id: string }>(
      `insert into public.projects(name,due_date) values ('Projeto auditado','2026-12-20') returning id`);
    await state.db.query(
      `insert into public.asaas_operations(operation_key,project_id,kind,status,attempts,payload)
       values ('finance-key-private',$1,'resync_customer','processing',3,
         '{"token":"segredo-do-provedor"}'::jsonb)`, [project.rows[0]!.id]);
    const result = await app.inject({ method: 'GET',
      url: '/admin/audit-events?area=financeiro&q=provider_operation', headers: { 'x-test-role': 'admin' } });
    expect(result.statusCode, result.body).toBe(200);
    expect(result.json().events[0]).toMatchObject({ attempt: 3, suspicious: true, origin: 'system' });
    expect(result.body).not.toContain('segredo-do-provedor');
    expect(result.body).not.toContain('finance-key-private');
  });

  it('registra mudanças de clientes, custos e configuração sem copiar telefone', async () => {
    const client = await state.db.query<{ id: string }>(
      `insert into public.clients(name, phone) values ('Cliente auditado', '11999999999') returning id`);
    await state.db.query(`update public.clients set phone = '11888888888' where id = $1`,
      [client.rows[0]!.id]);
    const cost = await state.db.query<{ id: string }>(
      `insert into public.costs(description, amount_cents) values ('Custo auditado', 500) returning id`);
    const reminder = await state.db.query<{ id: string }>(
      `insert into public.internal_reminders(name,cadence,weekdays,local_time,section_keys)
       values ('Aviso auditado','daily',array[1,2,3,4,5,6,7]::smallint[],'08:00',array['financeiro']) returning id`);
    const result = await app.inject({ method: 'GET', url: '/admin/audit-events?limit=100',
      headers: { 'x-test-role': 'admin' } });
    expect(result.statusCode, result.body).toBe(200);
    expect(result.json().events).toEqual(expect.arrayContaining([
      expect.objectContaining({ entityId: client.rows[0]!.id, action: 'cliente_update' }),
      expect.objectContaining({ entityId: cost.rows[0]!.id, action: 'custo_insert' }),
      expect.objectContaining({ entityId: reminder.rows[0]!.id, action: 'lembrete_insert' }),
    ]));
    expect(result.body).not.toContain('11999999999');
    expect(result.body).not.toContain('11888888888');
  });
});
