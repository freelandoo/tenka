import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, getPool, withActor } from '../db/pool';
import { createSeries, endSeriesFrom, generateOccurrences, updateSeriesFrom } from './dailySeries';

// Só roda contra um Postgres local descartável (mesma trava dos testes financeiros).
const databaseUrl = process.env.DATABASE_URL ?? '';
const enabled = process.env.TENKA_MONTHLY_DB_TEST === '1'
  && /^postgres(?:ql)?:\/\/[^@]+@(?:localhost|127\.0\.0\.1):\d+\/tenka_t(?:est)?$/.test(databaseUrl);

const fields = (title: string) => ({
  title, description: '', colorKey: 'azul', projectId: null, assigneeId: null, startTime: '10:00',
  reminderOffsets: [10, 60],
  reminderNotifyAssignee: true,
  reminderPersonalUserId: null as string | null,
  reminderGroups: ['120363000000000001@g.us'],
  reminderConfirmedGroups: [] as string[],
});

async function days(seriesId: string): Promise<string[]> {
  const { rows } = await getPool().query<{ day: string }>(
    'select day::text from public.daily_tasks where series_id = $1 order by day', [seriesId]);
  return rows.map((r) => r.day);
}

describe.skipIf(!enabled)('repetição dos post-its no Postgres', () => {
  let userId: string;

  beforeAll(async () => {
    const { rows } = await getPool().query<{ id: string }>(
      "insert into public.users (email) values ('serie-' || gen_random_uuid() || '@t.local') returning id");
    userId = rows[0]!.id;
    await getPool().query(
      `insert into public.profiles (id, name) values ($1, 'Teste série')
       on conflict (id) do update set name = excluded.name, active = true`, [userId]);
  });

  afterAll(async () => {
    await getPool().query('delete from public.daily_task_series where created_by = $1', [userId]);
    await getPool().query('delete from public.daily_tasks where created_by = $1', [userId]);
    await getPool().query('delete from public.users where id = $1', [userId]);
    await closeDb();
  });

  it('gera seg/qua sem duplicar e não recria ocorrência removida', async () => {
    // 2027-01-04 é segunda-feira.
    const id = await withActor(userId, (db) =>
      createSeries(db, fields('Reunião'), { frequency: 'weekly', weekdays: [3, 1], endsOn: null }, '2027-01-04'));
    await generateOccurrences('2027-01-17');
    await generateOccurrences('2027-01-17');
    expect(await days(id)).toEqual(['2027-01-04', '2027-01-06', '2027-01-11', '2027-01-13']);

    await getPool().query("delete from public.daily_tasks where series_id = $1 and day = '2027-01-06'", [id]);
    await generateOccurrences('2027-01-20');
    expect(await days(id)).toEqual(['2027-01-04', '2027-01-11', '2027-01-13', '2027-01-18', '2027-01-20']);
  });

  it('início muito antigo não gera o passado inteiro', async () => {
    const id = await withActor(userId, (db) =>
      createSeries(db, fields('Antiga'), { frequency: 'weekly', weekdays: [1, 2, 3, 4, 5, 6, 7], endsOn: null }, '1990-01-01'));
    await generateOccurrences('2026-12-31');
    expect((await days(id)).length).toBeLessThanOrEqual(31 + 31);
  });

  it('mensal no dia 31 cai no último dia de fevereiro', async () => {
    const id = await withActor(userId, (db) =>
      createSeries(db, { ...fields('Fechamento'), reminderPersonalUserId: userId },
        { frequency: 'monthly', monthDay: 31, endsOn: null }, '2027-01-01'));
    await generateOccurrences('2027-03-31');
    expect(await days(id)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31']);
    const offsets = await getPool().query<{ reminder_offsets: number[]; reminder_personal_user_id: string | null }>(
      'select reminder_offsets, reminder_personal_user_id from public.daily_tasks where series_id = $1 limit 1', [id]);
    expect(offsets.rows[0]!.reminder_offsets).toEqual([60, 10]);
    expect(offsets.rows[0]!.reminder_personal_user_id).toBe(userId);
  });

  it('propaga Equipe nas recorrências e move só a ocorrência escolhida', async () => {
    const id = await withActor(userId, (db) =>
      createSeries(db, { ...fields('Alinhamento semanal'), assignedToTeam: true },
        { frequency: 'weekly', weekdays: [1], endsOn: '2027-01-11' }, '2027-01-04'));
    await generateOccurrences('2027-01-11');
    const query = `select id, assignee_id, assigned_to_team, day::text, series_day::text
                   from public.daily_tasks where series_id = $1 order by series_day`;
    const { rows } = await getPool().query(query, [id]);
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.assigned_to_team && row.assignee_id === null)).toBe(true);
    await withActor(userId, (db) => db.query(
      "select public.move_daily_task($1, '2027-01-18', 'planejamento', 2147483647)", [rows[0]!.id]));
    const moved = await getPool().query(query, [id]);
    expect(moved.rows).toEqual([{ ...rows[0], day: '2027-01-18' }, rows[1]]);
  });

  it('trocar o dia da semana no meio da semana gera o novo dia daquela mesma semana', async () => {
    // Quinta (07/01/2027) toda semana; a partir da quinta 14/01 vira segunda.
    const id = await withActor(userId, (db) =>
      createSeries(db, fields('Alinhamento'), { frequency: 'weekly', weekdays: [4], endsOn: null }, '2027-01-07'));
    await generateOccurrences('2027-01-31');
    const { rows } = await getPool().query<{ id: string }>(
      "select id from public.daily_tasks where series_id = $1 and day = '2027-01-14'", [id]);
    await withActor(userId, (db) =>
      updateSeriesFrom(db, rows[0]!.id, fields('Alinhamento'), { frequency: 'weekly', weekdays: [1], endsOn: null }));
    await generateOccurrences('2027-01-31');
    // A segunda 11/01 (mesma semana da quinta editada) não fica de fora.
    expect(await days(id)).toEqual(['2027-01-07', '2027-01-11', '2027-01-18', '2027-01-25']);
  });

  it('"esta e as próximas" troca a regra e preserva o que já foi executado', async () => {
    const id = await withActor(userId, (db) =>
      createSeries(db, fields('Relatório'), { frequency: 'weekly', weekdays: [1], endsOn: null }, '2027-01-04'));
    await generateOccurrences('2027-01-31');
    const { rows } = await getPool().query<{ id: string; day: string }>(
      'select id, day::text from public.daily_tasks where series_id = $1 order by day', [id]);
    // 25/01 já executada; a edição parte de 11/01.
    await getPool().query("update public.daily_tasks set row_key = 'execucao' where id = $1", [rows[3]!.id]);
    await withActor(userId, (db) =>
      updateSeriesFrom(db, rows[1]!.id, fields('Relatório v2'), { frequency: 'weekly', weekdays: [5], endsOn: null }));
    await generateOccurrences('2027-01-31');
    expect(await days(id)).toEqual(['2027-01-04', '2027-01-15', '2027-01-22', '2027-01-25', '2027-01-29']);

    await withActor(userId, (db) => endSeriesFrom(db, rows[0]!.id));
    const left = await getPool().query('select 1 from public.daily_task_series where id = $1', [id]);
    expect(left.rowCount).toBe(0);
    // A executada sobrevive, desvinculada da série removida.
    const done = await getPool().query("select 1 from public.daily_tasks where id = $1 and row_key = 'execucao'", [rows[3]!.id]);
    expect(done.rowCount).toBe(1);
  });
});
