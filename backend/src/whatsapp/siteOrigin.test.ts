import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const holder = vi.hoisted(() => ({ db: null as unknown as PGlite }));
vi.mock('../db/pool', () => ({
  getPool: () => holder.db,
  withActor: async (_actor: null, fn: (db: PGlite) => Promise<unknown>) => fn(holder.db),
}));
vi.mock('../auth/middleware', () => ({
  adminOnly: { preHandler: async (req: { headers: Record<string, unknown> }, reply: { code: (n: number) => { send: (x: unknown) => void } }) => {
    if (req.headers['x-role'] !== 'admin') return reply.code(403).send({ error: 'forbidden' });
  } },
}));

import { leadRoutes } from '../modules/leads';
import { processWhatsappEvent } from './ingest';
import { parseSiteOrigin } from './siteOrigin';

const sql = (name: string) => readFileSync(resolve(process.cwd(), 'migrations', name), 'utf8');
const app = Fastify();
const admin = { 'x-role': 'admin' };
let seq = 0;

const send = (phone: string, text: string, over: { fromMe?: boolean; id?: string } = {}) => processWhatsappEvent({
  event: 'messages.upsert', instance: 'tenka',
  data: {
    key: { remoteJid: `${phone}@s.whatsapp.net`, fromMe: over.fromMe ?? false, id: over.id ?? `m${++seq}` },
    pushName: 'Maria', message: { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000) + seq,
  },
});

beforeAll(async () => {
  holder.db = new PGlite();
  await holder.db.exec(`
    create table public.profiles (id uuid primary key);
    create table public.clients (id uuid primary key, phone text, email text not null default '', archived_at timestamptz,
      created_at timestamptz not null default now());
    create table public.projects (id uuid primary key, client_id uuid, client_phone text, status text,
      archived_at timestamptz, created_at timestamptz, updated_at timestamptz);
    create table public.wa_instances (id uuid primary key default gen_random_uuid(), evolution_instance text,
      connected_number text default '', status text default 'connected', created_at timestamptz default now());
    create table public.wa_conversations (id uuid primary key default gen_random_uuid(), instance_id uuid,
      remote_jid text, phone text default '', push_name text default '', is_group boolean default false,
      project_id uuid, is_internal boolean default false, unread integer default 0, first_inbound_at timestamptz,
      last_message_at timestamptz default now(), last_message_preview text default '',
      created_at timestamptz default now(), unique (instance_id, remote_jid));
    create table public.wa_messages (id uuid primary key default gen_random_uuid(), conversation_id uuid,
      wa_message_id text unique, direction text, author text, author_user_id uuid, sender_name text, body text,
      media_type text, note_id uuid, sent_at timestamptz, error text, sender_phone text, created_at timestamptz default now());
    create table public.client_representatives (client_id uuid, member_key text);
    create table public.wa_team_numbers (member_key text);
    create table public.personal_report_settings (phone text, verified_at timestamptz);
    insert into public.wa_instances (evolution_instance) values ('tenka');`);
  await holder.db.exec(sql('0030_site_leads.sql'));
  await holder.db.exec(sql('0093_site_lead_origin.sql'));
  await holder.db.exec('create table public.daily_tasks (id uuid primary key, day date)');
  await holder.db.exec(sql('0096_management_handoff.sql'));
  await app.register(leadRoutes);
}, 60_000);

afterAll(async () => { await app.close(); await holder.db.close(); });

describe('código de origem do site', () => {
  it('lê página e canal, e ignora colchete que não é código', () => {
    expect(parseSiteOrigin('Olá! Quero um site. [N01-B]')).toEqual({ code: 'N01', channel: 'B' });
    expect(parseSiteOrigin('Olá! [P02]')).toEqual({ code: 'P02', channel: '' });
    expect(parseSiteOrigin('Olá! [N01-B] mais um detalhe')).toEqual({ code: 'N01', channel: 'B' });
    for (const text of ['Olá', '[urgente]', '[N1]', 'N01-B', '[N01-Z]']) expect(parseSiteOrigin(text), text).toBeNull();
  });

  it('cria um lead por conversa, só de mensagem recebida, e separa quem chegou sem código', async () => {
    await send('5511911111111', 'Quero um site [N01-B]', { id: 'same' });
    await send('5511911111111', 'Quero um site [N01-B]', { id: 'same' });
    await send('5511911111111', 'E o preço? [P02-D]');
    await send('5511922222222', 'Teste nosso [N02]', { fromMe: true });
    await send('5511933333333', 'Oi, tudo bem?');

    expect((await app.inject({ url: '/leads' })).statusCode).toBe(403);
    const { leads, unidentified } = (await app.inject({ url: '/leads', headers: admin })).json();
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ source: 'whatsapp', name: 'Maria', origin_code: 'N01', channel: 'B',
      status: 'novo', phone: '5511911111111' });
    expect(unidentified).toBe(1);
  });

  it('move a etapa, guarda valor só na venda e motivo só na perda', async () => {
    const id = (await app.inject({ url: '/leads', headers: admin })).json().leads[0].id;
    const patch = (payload: object, headers = admin as Record<string, string>) =>
      app.inject({ method: 'PATCH', url: `/leads/${id}`, headers, payload });
    const read = async () => (await holder.db.query('select status, value_cents, loss_reason from site_leads')).rows[0];

    expect((await patch({ status: 'venda' }, {})).statusCode).toBe(403);
    expect((await patch({ status: 'inventado' })).statusCode).toBe(400);
    expect((await patch({ status: 'venda', valueCents: 65000 })).statusCode).toBe(200);
    expect(await read()).toMatchObject({ status: 'venda', value_cents: 65000, loss_reason: '' });
    await patch({ status: 'perdido', lossReason: 'Preço' });
    expect(await read()).toMatchObject({ status: 'perdido', value_cents: null, loss_reason: 'Preço' });
    await patch({ status: 'qualificado' });
    expect(await read()).toMatchObject({ status: 'qualificado', value_cents: null, loss_reason: '' });
  });
});
