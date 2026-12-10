import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { bandFor, buildList, businessDaysBetween, fetchFollowupRows, followupLines, followupLink, needsAction, statusTask, summarize } from './followup';
import { renderReminderPreview } from '../reminders/preview';
import { renderPersonalDigest } from '../personalReports/digest';

describe('faixas', () => {
  it('entregue a cada 2 semanas: fronteiras 12/13, 13/14, 20/21, 27/28, 34/35', () => {
    const at = (days: number) => bandFor('entregue', days, false);
    expect([12, 13, 14, 20, 21, 27, 28, 34, 35].map(at)).toEqual([
      'em_dia', 'chegando', 'contatar', 'contatar', 'urgente', 'urgente', 'agora', 'agora', 'critico',
    ]);
  });

  it('produção em dias úteis e cliente aguardando sobe uma faixa', () => {
    expect([0, 1, 2, 3, 9].map((d) => bandFor('producao', d, false)))
      .toEqual(['em_dia', 'contatar', 'urgente', 'critico', 'critico']);
    expect(bandFor('producao', 0, true)).toBe('contatar');
    expect(bandFor('entregue', 0, true)).toBe('contatar');
    expect(bandFor('entregue', 14, true)).toBe('urgente');
  });

  it('fim de semana não conta', () => {
    expect(businessDaysBetween('2026-11-27', '2026-11-30')).toBe(1); // sexta → segunda
    expect(businessDaysBetween('2026-11-28', '2026-11-29')).toBe(0);
    expect(businessDaysBetween('2026-12-01', '2026-12-01')).toBe(0);
  });
});

const SCHEMA = `
create table public.profiles (id uuid primary key, name text not null default '');
create table public.clients (id uuid primary key, name text not null, phone text not null default '', archived_at timestamptz);
create table public.projects (
  id uuid primary key, name text not null, status text not null, client_id uuid,
  client_name text not null default '', client_phone text not null default '',
  archived_at timestamptz, created_at timestamptz not null default '2026-11-01', lead_user_id uuid);
create table public.project_assignees (project_id uuid, user_id uuid);
create table public.project_activity (
  id uuid primary key default gen_random_uuid(), project_id uuid not null, actor_id uuid,
  action text not null, metadata jsonb not null default '{}', created_at timestamptz not null default now());
create table public.wa_conversations (
  id uuid primary key, phone text not null default '', is_group boolean not null default false,
  is_internal boolean not null default false, project_id uuid, last_message_at timestamptz not null default now());
create table public.wa_messages (
  id uuid primary key default gen_random_uuid(), conversation_id uuid not null, direction text not null,
  sent_at timestamptz not null, error text);
create table public.personal_report_settings (user_id uuid, phone text, verified_at timestamptz);
create table public.wa_instances (id uuid primary key, connected_number text not null default '');
`;

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

it('consulta: relógio pelas mensagens nossas, grupo vinculado, telefone, pausa e um item por cliente', async () => {
  const db = new PGlite();
  try {
    await db.exec(SCHEMA);
    await db.exec(readFileSync(resolve(process.cwd(), 'migrations/0067_client_followup.sql'), 'utf8'));
    await db.exec(readFileSync(resolve(process.cwd(), 'migrations/0075_wa_team_numbers.sql'), 'utf8')
      .replace(/references public\.profiles \(id\) on delete set null/g, ''));
    await db.exec(readFileSync(resolve(process.cwd(), 'migrations/0080_client_representatives.sql'), 'utf8')
      .replace(/references public\.\w+ \(id\) on delete (set null|cascade)/g, ''));
    await db.exec(`
      insert into public.clients (id, name, phone, archived_at) values
        ('${id(90)}', 'Cliente A', '', null), ('${id(91)}', 'Cliente L', '', null),
        ('${id(92)}', 'Cliente E', '', now()), ('${id(93)}', 'Cliente F', '(21) 98888-7777', null),
        ('${id(94)}', 'Cliente G', '', null);
      insert into public.projects (id, name, status, client_id, client_phone, followup_paused) values
        ('${id(1)}', 'Site A', 'finalizado', '${id(90)}', '', false),
        ('${id(2)}', 'Loja A', 'finalizado', '${id(91)}', '', false),
        ('${id(3)}', 'Site B', 'em_andamento', null, '(11) 99999-1234', false),
        ('${id(4)}', 'Site C', 'em_andamento', null, '', false),
        ('${id(5)}', 'Site D', 'finalizado', null, '', true),
        ('${id(6)}', 'Site E', 'em_andamento', '${id(92)}', '', false),
        ('${id(7)}', 'Site F', 'em_andamento', '${id(93)}', '', false),
        ('${id(8)}', 'App G', 'em_andamento', '${id(94)}', '', false),
        ('${id(9)}', 'Site G', 'finalizado', '${id(94)}', '', false),
        ('${id(20)}', 'Site H', 'em_andamento', null, '', false);
      insert into public.project_activity (project_id, action, created_at) values
        ('${id(1)}', 'projeto_finalizado', '2026-11-20T15:00Z'),
        ('${id(2)}', 'projeto_finalizado', '2026-11-01T15:00Z');
      -- A: grupo vinculado, última mensagem nossa antes da entrega.
      insert into public.wa_conversations (id, is_group, project_id) values ('${id(11)}', true, '${id(1)}');
      insert into public.wa_messages (conversation_id, direction, sent_at) values
        ('${id(11)}', 'out', '2026-11-17T15:00Z');
      -- Loja A: falamos hoje.
      insert into public.wa_conversations (id, project_id) values ('${id(12)}', '${id(2)}');
      insert into public.wa_messages (conversation_id, direction, sent_at) values
        ('${id(12)}', 'out', '2026-12-01T12:00Z');
      -- B: casa pelo telefone, falamos sexta e o cliente respondeu segunda.
      insert into public.wa_conversations (id, phone) values ('${id(13)}', '5511999991234');
      insert into public.wa_messages (conversation_id, direction, sent_at, error) values
        ('${id(13)}', 'out', '2026-11-27T15:00Z', null),
        ('${id(13)}', 'out', '2026-11-30T15:00Z', 'falhou'),
        ('${id(13)}', 'in', '2026-11-30T16:00Z', null);
      -- F: telefone só no cadastro do cliente.
      insert into public.wa_conversations (id, phone) values ('${id(14)}', '5521988887777');
      insert into public.wa_messages (conversation_id, direction, sent_at) values
        ('${id(14)}', 'out', '2026-11-30T15:00Z');
      -- G: grupo vinculado ao outro projeto do mesmo cliente vale para os dois.
      insert into public.wa_conversations (id, is_group, project_id) values ('${id(15)}', true, '${id(9)}');
      insert into public.wa_messages (conversation_id, direction, sent_at) values
        ('${id(15)}', 'out', '2026-12-01T12:00Z');
      -- H: cliente escreveu no grupo e a equipe respondeu pelo próprio celular.
      insert into public.wa_team_numbers (member_key, phone) values ('1166665555', '5511966665555');
      insert into public.personal_report_settings values (null, '5511933332222', now());
      insert into public.wa_conversations (id, is_group, project_id) values ('${id(17)}', true, '${id(20)}');
      insert into public.wa_messages (conversation_id, direction, sent_at, sender_phone) values
        ('${id(17)}', 'in', '2026-11-27T16:00Z', '5511955554444'),
        ('${id(17)}', 'in', '2026-11-30T13:00Z', '551133332222'),
        ('${id(17)}', 'in', '2026-12-01T13:00Z', '5511955554444'),
        ('${id(17)}', 'in', '2026-12-01T14:00Z', '551166665555');
      -- Grupo interno nunca conta como contato com cliente.
      insert into public.wa_conversations (id, is_group, is_internal, project_id) values ('${id(16)}', true, true, '${id(4)}');
    `);
    const rows = await fetchFollowupRows(db as unknown as Pool, null);
    const all = buildList(rows, new Date('2026-12-01T15:00Z'));
    const h = all.find((i) => i.projectName === 'Site H')!;
    expect([h.band, h.elapsed, h.clientWaiting]).toEqual(['em_dia', 0, false]);
    const items = all.filter((i) => i !== h);
    expect(items.map((i) => [i.projectName, i.band, i.elapsed, i.clientWaiting, i.paused])).toEqual([
      ['Site B', 'critico', 2, true, false],
      ['Site F', 'contatar', 1, false, false],
      ['Site C', 'sem_conversa', 22, false, false],
      ['App G', 'em_dia', 0, false, false],
      // Entregue há 11 dias: em dia no ciclo de 2 semanas (era "contatar" no semanal).
      ['Site A', 'em_dia', 11, false, false],
      ['Loja A', 'em_dia', 0, false, false],
      ['Site D', 'sem_conversa', 31, false, true],
    ]);
    expect(items.filter(needsAction)).toHaveLength(3);
    expect(summarize(items)).toEqual({ production: 2, delivered: 0, deliveredLate: 0, unlinked: 1 });
    const byName = (name: string) => items.find((i) => i.projectName === name)!;
    expect(byName('Site A').conversationId).toBe(id(11));
    expect(byName('App G').conversationId).toBe(id(15));
    expect(statusTask(byName('Site F'))).toBe('Enviar atualização do projeto\nProjeto em andamento · 1 dia útil sem atualização');
    expect(statusTask(byName('Site B'))).toBe('Contatar\nProjeto em andamento · 2 dias úteis sem atualização');
    expect(statusTask({ ...byName('Site A'), elapsed: 14 })).toBe('Contatar\nProjeto entregue · 14 dias sem contato');

    await db.query(`insert into public.project_assignees values ($1, $2)`, [id(3), id(99)]);
    const mine = await fetchFollowupRows(db as unknown as Pool, id(99));
    expect(mine.map((r) => r.project_name)).toEqual(['Site B']);

    // Representante: a conversa individual dele conta para o cliente.
    await db.exec(`
      insert into public.clients (id, name, phone) values ('${id(95)}', 'Cliente K', '');
      insert into public.projects (id, name, status, client_id, client_phone, followup_paused) values
        ('${id(21)}', 'Site K', 'em_andamento', '${id(95)}', '', false);
      insert into public.client_representatives (client_id, phone, member_key) values
        ('${id(95)}', '5511977776666', '1177776666');
      insert into public.wa_conversations (id, phone) values ('${id(18)}', '5511977776666');
      insert into public.wa_messages (conversation_id, direction, sent_at) values
        ('${id(18)}', 'out', '2026-12-01T12:00Z');
    `);
    const siteK = async () => buildList(await fetchFollowupRows(db as unknown as Pool, null), new Date('2026-12-01T15:00Z'))
      .find((i) => i.projectName === 'Site K')!;
    expect([(await siteK()).band, (await siteK()).clientId]).toEqual(['em_dia', id(95)]);
    // O mesmo número em outro cliente fica ambíguo: não vincula sozinho.
    await db.exec(`insert into public.client_representatives (client_id, phone, member_key) values
      ('${id(90)}', '5511977776666', '1177776666')`);
    expect((await siteK()).band).toBe('sem_conversa');
  } finally {
    await db.close();
  }
});

describe('relatórios', () => {
  it('linhas resumidas, só com ocorrência', () => {
    expect(followupLines({ production: 0, delivered: 0, deliveredLate: 0, unlinked: 0 })).toEqual([]);
    expect(followupLines({ production: 1, delivered: 2, deliveredLate: 1, unlinked: 0 })).toEqual([
      '1 projeto em andamento sem atualização há pelo menos 1 dia útil',
      '2 clientes para contatar após a entrega (1 há 3 semanas ou mais sem contato)',
    ]);
    expect(followupLink('https://tenka.com.br/')).toBe('https://tenka.com.br/painel/atendimento?aba=acompanhamento');
    expect(followupLink('')).toBeNull();
  });

  it('relatório diário: seção resumida, indisponível sem virar zero', () => {
    const indicator = (key: string, value: number | null) => ({
      key, label: key, value, unit: 'count' as const, source: 'projects' as const, asOf: '',
    });
    const snapshot = (production: number | null) => ({
      date: '2026-12-01', timeZone: 'America/Sao_Paulo', asOf: '',
      indicators: [indicator('followup_production', production), indicator('followup_delivered', 2),
        indicator('followup_delivered_late', 0), indicator('followup_unlinked', 0)],
    });
    expect(renderReminderPreview(snapshot(0))).toContain('❤️ *Acompanhamento*\n• 2 clientes para contatar após a entrega');
    expect(renderReminderPreview(snapshot(null))).toContain('❤️ *Acompanhamento* — indisponível');
  });

  it('relatório pessoal: linha só quando há contato pendente', () => {
    const base = { date: '2026-12-01', name: 'Ana', tasks: [], projects: [], assignments: [] };
    expect(renderPersonalDigest({ ...base, followup: { production: 1, delivered: 0, deliveredLate: 0, unlinked: 0 } }))
      .toContain('*Acompanhamento de clientes*\n• 1 projeto em andamento');
    expect(renderPersonalDigest({ ...base, followup: { production: 0, delivered: 0, deliveredLate: 0, unlinked: 0 } }))
      .not.toContain('Acompanhamento');
  });
});
