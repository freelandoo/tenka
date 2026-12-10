import type { Pool } from 'pg';
import type { ReminderCadence, ReminderIndicator, ReminderSection } from './contracts';
import { SECTION_MODULES, type SectionContext } from './sections';
import { addDays, formatValue } from './sections/format';
import { closedWeeks } from './weekly';

export interface ReminderSnapshot {
  date: string;
  timeZone: string;
  asOf: string;
  cadence?: ReminderCadence;
  indicators: ReminderIndicator[];
  /** Linhas extras por seção (ex.: por pessoa, telefones novos). */
  details?: Partial<Record<ReminderSection, string[]>>;
}

export function localDate(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

const partOf = (cadence: ReminderCadence, key: ReminderSection) => {
  const module = SECTION_MODULES.find((item) => item.key === key);
  return module && (cadence === 'weekly' ? module.weekly : module.daily);
};

/**
 * Calcula as seções pedidas. Falha de uma fonte vira "indisponível" naquela
 * seção, nunca um falso zero, e não derruba as outras.
 */
export async function collectReminderSnapshot(
  db: Pick<Pool, 'query'>, date: string, timeZone: string,
  sections: ReminderSection[], now = new Date(), cadence: ReminderCadence = 'daily',
): Promise<ReminderSnapshot> {
  const asOf = now.toISOString();
  const ctx: SectionContext = { db, date, yesterday: addDays(date, -1), timeZone, asOf, now,
    week: closedWeeks(date).currentWeek };
  const indicators: ReminderIndicator[] = [];
  const details: Partial<Record<ReminderSection, string[]>> = {};
  await Promise.all(sections.map(async (key) => {
    const part = partOf(cadence, key);
    if (!part) return;
    const module = SECTION_MODULES.find((item) => item.key === key)!;
    const output = await part.load(ctx).catch(() => null);
    if (output?.lines?.length) details[key] = output.lines;
    indicators.push(...part.metrics.map(([metric, label, unit]) => ({
      key: metric, label, unit, source: module.source, value: output?.values[metric] ?? null, asOf,
    })));
  }));
  return { date, timeZone, asOf, cadence, indicators, details };
}

/**
 * Diário: curto de propósito (umas 6 linhas), com o que pede ação hoje. Cada
 * seção vira uma ou duas linhas; o detalhe fica no painel e no semanal.
 */
export function renderReminderPreview(snapshot: ReminderSnapshot, covered: ReminderSection[] = []): string {
  const detailed = snapshot.indicators.some((item) => item.key === 'projects_open' || item.key === 'tasks_pending');
  const title = detailed ? 'Projetos e diárias' : 'Resumo diário';
  const header = `*Tenka · ${title} · ${snapshot.date.split('-').reverse().join('/').slice(0, 5)}*`;
  const blocks = compactBlocks(snapshot, covered);
  return [header, ...(blocks.length ? blocks : compactBlocks(snapshot))].join('\n\n');
}

/** Cada seção ocupa um bloco, na ordem do registro. */
export function compactBlocks(snapshot: ReminderSnapshot, covered: ReminderSection[] = []): string[] {
  const cadence = snapshot.cadence ?? 'daily';
  return SECTION_MODULES.flatMap((module) => {
    if (covered.includes(module.key)) return [];
    const part = cadence === 'weekly' ? module.weekly : module.daily;
    if (!part) return [];
    const keys = part.metrics.map(([key]) => key);
    const items = snapshot.indicators.filter((indicator) => keys.includes(indicator.key));
    if (!items.length) return [];
    const extra = snapshot.details?.[module.key] ?? [];
    const lines = part.compact ? part.compact(items, extra)
      : [`${module.title}: ${items.map((item) => `${item.label.toLowerCase()} ${formatValue(item)}`).join(' · ')}`];
    if (!lines.length) return [];
    const [first, ...rest] = lines;
    return [[first!.replace(/^(\S+ )([^:\n*]+): /, '$1*$2* — '), ...rest].join('\n')];
  });
}
