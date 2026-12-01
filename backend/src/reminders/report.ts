import type { Pool } from 'pg';
import type { ReminderCadence, ReminderSection } from './contracts';
import { collectReminderSnapshot, compactLines, renderReminderPreview } from './preview';
import { moneyShort } from './sections/format';
import { closedWeeks, collectWeeklySnapshot } from './weekly';

const day = (date: string) => date.split('-').reverse().join('/');

/**
 * Monta o relatório de um lembrete, diário ou semanal: o mesmo caminho para o
 * envio agendado, o teste e a prévia. No semanal, o "Crescimento semanal"
 * (comparação entre semanas) abre a mensagem e as demais seções vêm depois,
 * calculadas sobre a semana encerrada.
 */
export async function buildReminderReport(
  db: Pick<Pool, 'query'>, cadence: ReminderCadence, date: string, timeZone: string,
  sections: ReminderSection[], now = new Date(),
): Promise<{ snapshot: object; text: string; valuesAvailable: boolean }> {
  if (cadence === 'daily') {
    const daily = await collectReminderSnapshot(db, date, timeZone, sections, now);
    return { snapshot: daily, text: renderReminderPreview(daily),
      valuesAvailable: daily.indicators.some((item) => item.value !== null) };
  }
  const others = sections.filter((key) => key !== 'weekly_growth');
  const [growth, rest] = await Promise.all([
    sections.includes('weekly_growth') ? collectWeeklySnapshot(db, date, timeZone, now) : null,
    collectReminderSnapshot(db, date, timeZone, others, now, 'weekly'),
  ]);
  const { currentWeek } = closedWeeks(date);
  const received = growth?.metrics.find((metric) => metric.key === 'receipts');
  const text = [
    `*Tenka · semana ${day(currentWeek.from).slice(0, 5)} a ${day(currentWeek.end).slice(0, 5)}*`,
    ...(received ? [received.current === null || received.previous === null ? '💵 Recebido: indisponível'
      : `💵 Recebido: ${moneyShort(received.current)} (semana anterior: ${moneyShort(received.previous)})`] : []),
    ...compactLines(rest),
  ].join('\n');
  return {
    snapshot: { growth, sections: rest }, text,
    valuesAvailable: Boolean(growth?.metrics.some((item) => item.current !== null && item.previous !== null))
      || rest.indicators.some((item) => item.value !== null),
  };
}
