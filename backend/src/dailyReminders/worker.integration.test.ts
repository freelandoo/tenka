import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../whatsapp/outbound', () => ({
  sendPersonalText: vi.fn(async () => undefined),
  sendGroupText: vi.fn(async () => undefined),
  // Sem Evolution no teste: a lista de grupos volta vazia e o JID salvo vale.
  requireConnectedInstance: vi.fn(async () => { throw new Error('offline'); }),
  WhatsappUnavailable: class extends Error {},
}));

import { closeDb, getPool } from '../db/pool';
import { sendGroupText, sendPersonalText } from '../whatsapp/outbound';
import { formatOffset, renderReminder, runDailyReminderWorker } from './worker';
import { confirmGroupSelection } from './groups';

// Só roda contra um Postgres local descartável (mesma trava dos testes financeiros).
const databaseUrl = process.env.DATABASE_URL ?? '';
const enabled = process.env.TENKA_MONTHLY_DB_TEST === '1'
  && /^postgres(?:ql)?:\/\/[^@]+@(?:localhost|127\.0\.0\.1):\d+\/tenka_t(?:est)?$/.test(databaseUrl);

it('formata antecedência e mensagem', () => {
  expect([10, 60, 90, 1440].map(formatOffset)).toEqual(['10 min', '1 h', '1 h 30 min', '1 dia']);
  expect(renderReminder({ title: 'Reunião', start_time: '10:00:00', offset_minutes: 60, project_name: 'Tenka' }))
    .toBe('*Reunião*\n⏰ *10:00* · em 1 h\n\nProjeto: Tenka');
  expect(renderReminder({ title: 'Reunião', start_time: '10:00', offset_minutes: 10, project_name: null, user_name: 'Ana' }))
    .toBe('*Reunião*\n⏰ *10:00* · em 10 min\n\nResponsável: Ana');
});

describe.skipIf(!enabled)('avisos das diárias no Postgres', () => {
  let withPhone: string;
  let noPhone: string;

  async function user(email: string): Promise<string> {
    const { rows } = await getPool().query<{ id: string }>(
      'insert into public.users (email) values ($1) returning id', [`${email}-${Date.now()}@t.local`]);
    await getPool().query(
      `insert into public.profiles (id, name) values ($1, $2)
       on conflict (id) do update set name = excluded.name, active = true, role = 'staff'`,
      [rows[0]!.id, email]);
    return rows[0]!.id;
  }

  /** Post-it cujo aviso de `offset` minutos venceu há `lateMinutes`. */
  async function task(assignee: string, offset: number, lateMinutes: number, row = 'planejamento'): Promise<string> {
    const { rows } = await getPool().query<{ id: string }>(
      `with at as (select timezone('America/Sao_Paulo', now()) + make_interval(mins => $2::int - $3::int) as local)
       insert into public.daily_tasks (title, day, row_key, assignee_id, created_by, start_time, reminder_offsets)
       select 'Aviso teste', local::date, $4::text, $1, $1, local::time, array[$2::int]::smallint[] from at
       returning id`,
      [assignee, offset, lateMinutes, row]);
    return rows[0]!.id;
  }

  async function reminders(taskId: string) {
    const { rows } = await getPool().query<{ target: string; status: string; error_code: string | null }>(
      'select target, status, error_code from public.daily_task_reminders where task_id = $1 order by target', [taskId]);
    return rows;
  }

  beforeAll(async () => {
    withPhone = await user('aviso-com-numero');
    noPhone = await user('aviso-sem-numero');
    await getPool().query(
      `insert into public.personal_report_settings (user_id, phone, verified_at)
       values ($1, '5511999999999', now())`, [withPhone]);
  });

  beforeEach(() => {
    vi.mocked(sendPersonalText).mockClear();
    vi.mocked(sendGroupText).mockClear();
  });

  it('avisa grupos e segura grupo de cliente não confirmado', async () => {
    const instance = await getPool().query<{ id: string }>(
      `insert into public.wa_instances (evolution_instance) values ('teste-avisos-' || gen_random_uuid()) returning id`);
    const project = await getPool().query<{ id: string }>(
      "insert into public.projects (name, due_date) values ('Cliente avisos', current_date) returning id");
    const free = `1203630${Date.now()}1@g.us`;
    const client = `1203630${Date.now()}2@g.us`;
    await getPool().query(
      `insert into public.wa_conversations (instance_id, remote_jid, is_group, project_id)
       values ($1, $2, true, $3)`, [instance.rows[0]!.id, client, project.rows[0]!.id]);

    const id = await task(withPhone, 10, 1);
    await getPool().query(
      `update public.daily_tasks set reminder_notify_assignee = false, reminder_groups = $2::text[]
        where id = $1`, [id, [free, client]]);
    await runDailyReminderWorker(new Date(), { groupGapMs: 0 });
    expect(sendPersonalText).not.toHaveBeenCalled();
    expect(vi.mocked(sendGroupText).mock.calls.map((c) => c[0])).toEqual([free]);
    expect(vi.mocked(sendGroupText).mock.calls[0]![1]).toContain('Responsável: aviso-com-numero');
    expect(await reminders(id)).toEqual([
      { target: free, status: 'sent', error_code: null },
      { target: client, status: 'failed', error_code: 'grupo-de-cliente-sem-confirmacao' },
    ].sort((a, b) => a.target.localeCompare(b.target)));

    const confirmed = await task(withPhone, 10, 1);
    await getPool().query(
      `update public.daily_tasks set reminder_notify_assignee = false, reminder_groups = $2::text[],
              reminder_confirmed_groups = $2::text[] where id = $1`, [confirmed, [client]]);
    vi.mocked(sendGroupText).mockClear();
    await runDailyReminderWorker(new Date(), { groupGapMs: 0 });
    expect(vi.mocked(sendGroupText).mock.calls.map((c) => c[0])).toEqual([client]);

    await expect(confirmGroupSelection(getPool(), [free, client], false))
      .rejects.toMatchObject({ groups: [{ jid: client, client: 'Cliente avisos' }] });
    expect(await confirmGroupSelection(getPool(), [free, client], true)).toEqual([client]);

    await getPool().query('delete from public.wa_instances where id = $1', [instance.rows[0]!.id]);
    await getPool().query('delete from public.projects where id = $1', [project.rows[0]!.id]);
  });

  afterAll(async () => {
    await getPool().query('delete from public.daily_tasks where created_by = any($1)', [[withPhone, noPhone]]);
    await getPool().query('delete from public.users where id = any($1)', [[withPhone, noPhone]]);
    await closeDb();
  });

  it('envia uma vez só, no número verificado', async () => {
    const id = await task(withPhone, 60, 1);
    await runDailyReminderWorker();
    await runDailyReminderWorker();
    expect(sendPersonalText).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendPersonalText).mock.calls[0]![0]).toBe('5511999999999');
    expect(await reminders(id)).toEqual([{ target: 'pessoal', status: 'sent', error_code: null }]);
  });

  it('envia ao destinatário escolhido, mesmo quando não é o responsável', async () => {
    const id = await task(noPhone, 10, 1);
    await getPool().query(
      'update public.daily_tasks set reminder_personal_user_id = $2 where id = $1',
      [id, withPhone],
    );
    await runDailyReminderWorker();
    expect(sendPersonalText).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendPersonalText).mock.calls[0]![0]).toBe('5511999999999');
    expect(await reminders(id)).toEqual([{ target: 'pessoal', status: 'sent', error_code: null }]);
  });

  it('pula aviso atrasado e post-it em Execução', async () => {
    const late = await task(withPhone, 60, 30);
    const done = await task(withPhone, 10, 1, 'execucao');
    await runDailyReminderWorker();
    expect(sendPersonalText).not.toHaveBeenCalled();
    expect(await reminders(late)).toEqual([]);
    expect(await reminders(done)).toEqual([]);
  });

  it('sem número verificado registra a falha e não envia', async () => {
    const id = await task(noPhone, 10, 1);
    await runDailyReminderWorker();
    expect(sendPersonalText).not.toHaveBeenCalled();
    expect(await reminders(id)).toEqual([{ target: 'pessoal', status: 'failed', error_code: 'sem-numero-verificado' }]);
  });
});
