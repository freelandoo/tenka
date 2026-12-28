import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite, type Extension } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { collectReminderSnapshot } from '../preview';
import { buildReminderReport } from '../report';
import { sectionsFitCadence } from '../contracts';

// Quarta, 02/12/2026: semana encerrada = 23/11 a 29/11; ontem = 01/12.
const DATE = '2026-12-02';
let db: PGlite;
const pool = () => ({ query: (sql: string, args?: unknown[]) => db.query(sql, args) }) as unknown as Pick<Pool, 'query'>;
const values = (snapshot: { indicators: Array<{ key: string; value: number | null }> }) =>
  Object.fromEntries(snapshot.indicators.map((item) => [item.key, item.value]));

beforeAll(async () => {
  // @ts-ignore -- export map of PGlite is available at runtime.
  const { pgcrypto } = (await import('@electric-sql/pglite/contrib/pgcrypto')) as { pgcrypto: Extension };
  db = new PGlite({ extensions: { pgcrypto }, parsers: { 20: (v: string) => Number(v), 1082: (v: string) => v } });
  const dir = resolve(__dirname, '../../../migrations');
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(resolve(dir, file), 'utf8'));
  }
  // As migrações trazem exemplos; o teste parte de base limpa para contar exato.
  await db.exec('truncate public.projects, public.clients cascade');
  const user = await db.query<{ id: string }>(`insert into users (email, password_hash) values ('ana@t.test', null) returning id`);
  await db.query(`update profiles set name = 'Ana' where id = $1`, [user.rows[0]!.id]);
  const client = await db.query<{ id: string }>(
    `insert into clients (name, cpf_cnpj, created_at) values ('Cliente', '52998224725', '2026-12-01 15:00-03') returning id`);
  const [running, starting, done] = await Promise.all(['em_andamento', 'inicio', 'finalizado'].map(async (status, i) =>
    (await db.query<{ id: string }>(`insert into projects (name, due_date, status, client_id, value_cents, created_at)
      values ($1, $2, $3, $4, 100000, '2026-11-25 10:00-03') returning id`,
    [`P${i}`, i === 0 ? '2026-11-30' : '2099-01-01', status, client.rows[0]!.id])).rows[0]!.id));
  await db.query(`insert into project_activity (project_id, action, created_at) values
    ($1, 'projeto_finalizado', '2026-12-01 12:00-03'), ($1, 'projeto_finalizado', '2026-11-26 12:00-03')`, [done]);
  await db.query(`insert into project_activity (project_id, action, created_at, metadata) values
    ($1, 'status_alterado', '2026-11-26 22:00-03', '{"from":"inicio","to":"em_andamento"}')`, [running]);
  void starting;
  await db.query(`insert into daily_tasks (title, day, row_key, assignee_id) values
    ('a', '2026-12-02', 'planejamento', $1), ('b', '2026-11-30', 'planejamento', $1),
    ('c', '2026-12-01', 'execucao', $1), ('d', '2026-11-24', 'execucao', $1), ('e', '2026-12-02', 'planejamento', null)`,
  [user.rows[0]!.id]);
  await db.query(`insert into site_leads (source, name, created_at) values ('contato', 'X', '2026-12-01 09:00-03'),
    ('contato', 'Y', '2026-11-27 09:00-03')`);
}, 60_000);

afterAll(async () => { await db.close(); });

describe('mensagem "Projetos e diárias"', () => {
  it('lista prazos em ordem, distingue início de cadastro e separa diárias de acompanhamento', async () => {
    const { text } = await buildReminderReport(pool(), 'daily', DATE, 'America/Sao_Paulo',
      ['projects_list', 'agenda_list'], new Date('2026-12-02T11:00:00Z'));
    expect(text).toBe([
      '*Tenka · Projetos e diárias · 02/12*',
      '📁 *Projetos em aberto*',
      '*P0*\nEntrega 30/11 · 2 dias de atraso\nInício 26/11',
      '*P1*\nEntrega 01/01\nCadastro 25/11 · Começando',
      '🗓️ *Ana · Diárias*',
      '*Atrasadas*\n• b — 30/11',
      '*Hoje*\n• a',
      '🗓️ *Sem responsável · Diárias*',
      '*Hoje*\n• e',
      '❤️ *Acompanhamento · Sem responsável*',
      '*Cliente* — Contatar e vincular a conversa\nSem conversa vinculada',
    ].join('\n\n'));
    expect(sectionsFitCadence('weekly', ['agenda_list'])).toBe(false);
  });

  it('repetição atrasada vira uma linha, adiada aparece e a Equipe tem bloco próprio', async () => {
    const series = (await db.query<{ id: string }>(
      `insert into daily_task_series (title, frequency, weekdays, starts_on, generated_until)
       values ('Stories', 'weekly', '{1,2,3}', '2026-11-20', '2099-01-01') returning id`)).rows[0]!.id;
    const added = await db.query<{ id: string }>(`insert into daily_tasks (title, day, series_id, series_day, assigned_to_team) values
      ('Stories', '2026-11-23', $1, '2026-11-23', true), ('Stories', '2026-11-24', $1, '2026-11-24', true),
      ('Proposta', '2026-11-25', null, null, true) returning id`, [series]);
    await db.query(`insert into daily_task_carries (task_id, from_day, to_day) values ($1, '2026-11-18', '2026-11-25')`,
      [added.rows[2]!.id]);
    const { text } = await buildReminderReport(pool(), 'daily', DATE, 'America/Sao_Paulo',
      ['agenda_list'], new Date('2026-12-02T11:00:00Z'));
    expect(text).toContain('🗓️ *Equipe · Diárias*');
    expect(text).toContain('• Stories — 2 vezes desde 23/11\n• Proposta — 25/11 · adiada 1 vez');
    await db.query('delete from daily_tasks where id = any($1::uuid[])', [added.rows.map((row) => row.id)]);
    await db.query('delete from daily_task_series where id = $1', [series]);
  });

  it('o responsável principal recebe "avisar o status do projeto" no próprio bloco', async () => {
    const ana = (await db.query<{ id: string }>("select id from profiles where name = 'Ana'")).rows[0]!.id;
    await db.query('update projects set lead_user_id = $1', [ana]);
    const { text } = await buildReminderReport(pool(), 'daily', DATE, 'America/Sao_Paulo',
      ['agenda_list'], new Date('2026-12-02T11:00:00Z'));
    expect(text).toContain('❤️ *Acompanhamento · Ana*\n\n*Cliente* — Contatar e vincular a conversa');
    expect(text).not.toContain('❤️ *Acompanhamento · Sem responsável*');
    await db.query('update projects set lead_user_id = null');
  });

  it('mostra o total a partir do quinto projeto', async () => {
    for (let i = 1; i <= 3; i++) {
      await db.query("insert into projects (name, due_date) values ($1, '2026-12-10')", [`Contagem ${i}`]);
      if (i === 1) continue;
      const { text } = await buildReminderReport(pool(), 'daily', DATE, 'America/Sao_Paulo', ['projects_list']);
      expect(text.split('\n')[2]).toBe(i === 2 ? '📁 *Projetos em aberto*' : '📁 *Projetos em aberto (5)*');
    }
    await db.query("delete from projects where name like 'Contagem %'");
  });
});

describe('responsável principal acompanha os atribuídos (gatilho)', () => {
  it('quem entra num projeto sem principal vira principal; se o principal sai, o próximo assume', async () => {
    const ana = (await db.query<{ id: string }>("select id from profiles where name = 'Ana'")).rows[0]!.id;
    const other = await db.query<{ id: string }>(`insert into users (email, password_hash) values ('bia@t.test', null) returning id`);
    const bia = other.rows[0]!.id;
    const project = await db.query<{ id: string }>(
      `insert into projects (name, due_date, status, value_cents) values ('Lead', '2099-01-01', 'inicio', 1) returning id`);
    const id = project.rows[0]!.id;
    const lead = async () => (await db.query<{ lead_user_id: string | null }>('select lead_user_id from projects where id = $1', [id])).rows[0]!.lead_user_id;
    await db.query(`insert into project_assignees (project_id, user_id, assigned_at) values ($1, $2, '2026-12-01')`, [id, ana]);
    await db.query(`insert into project_assignees (project_id, user_id, assigned_at) values ($1, $2, '2026-12-02')`, [id, bia]);
    expect(await lead()).toBe(ana);
    await db.query('delete from project_assignees where project_id = $1 and user_id = $2', [id, ana]);
    expect(await lead()).toBe(bia);
    await db.query('delete from project_assignees where project_id = $1', [id]);
    expect(await lead()).toBeNull();
    await db.query('delete from projects where id = $1', [id]);
  });
});

describe('relatório diário: projetos, diárias e leads', () => {
  it('conta andamento, entregas de ontem e prazo vencido; diárias por pessoa; entrada de clientes', async () => {
    const snapshot = await collectReminderSnapshot(pool(), DATE, 'America/Sao_Paulo', ['projects', 'agenda', 'leads'],
      new Date('2026-12-02T11:00:00Z'));
    expect(values(snapshot)).toMatchObject({
      projects_in_progress: 1, projects_starting: 1, projects_finalized_yesterday: 1, projects_finalized_month: 1,
      projects_late: 1,
      tasks_done_yesterday: 1, tasks_today: 2, tasks_overdue: 1,
      leads_new_clients_yesterday: 1, leads_site_forms_yesterday: 1, leads_active_clients: 1,
    });
    expect(snapshot.details?.agenda).toEqual(['• Ana — 1 hoje, 1 atrasada', '• Sem responsável — 1 hoje']);
  });
});

describe('relatório semanal', () => {
  it('aceita várias seções e calcula sobre a semana encerrada', async () => {
    expect(sectionsFitCadence('weekly', ['weekly_growth', 'projects', 'sales', 'billing_links'])).toBe(true);
    expect(sectionsFitCadence('weekly', ['receivables'])).toBe(false);
    expect(sectionsFitCadence('daily', ['weekly_growth'])).toBe(false);

    const report = await buildReminderReport(pool(), 'weekly', DATE, 'America/Sao_Paulo',
      ['projects', 'agenda', 'leads', 'sales', 'billing_links', 'recurring'], new Date('2026-12-02T11:00:00Z'));
    const rest = (report.snapshot as { sections: { indicators: Array<{ key: string; value: number | null }> } }).sections;
    expect(values(rest)).toMatchObject({
      projects_started_week: 3, projects_finalized_week: 1, projects_in_progress_now: 1,
      tasks_done_week: 1, tasks_overdue_now: 1, tasks_carried_week: 0,
      leads_new_clients_week: 0, leads_site_forms_week: 1,
      sales_projects_week: 3, sales_projects_cents_week: 300000,
      collections_sent_week: 0, recurring_clients: 0,
    });
    expect(report.text).toContain('*Tenka · semana 23/11 a 29/11*');
    expect(report.text).toContain('📞 *Vendas* — 0 contatos novos · 3 projetos vendidos (R$ 3.000)');
    expect(report.text).toContain('📁 *Projetos* — 3 novos · 1 entregue · 1 em andamento');
    expect(report.text).toContain('• Ana — 1 feita');
    expect(report.valuesAvailable).toBe(true);
  });
});
