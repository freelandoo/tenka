import { env } from '../../env';
import type { ReminderIndicator } from '../contracts';

export const money = (cents: number) => new Intl.NumberFormat('pt-BR', {
  style: 'currency', currency: 'BRL',
}).format(cents / 100);

export function addDays(date: string, amount: number): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

export const formatValue = (item: ReminderIndicator) => item.value === null ? 'indisponível'
  : item.unit === 'cents' ? money(item.value) : item.unit === 'percent' ? `${item.value}%` : String(item.value);

/** Um item por indicador; usado quando a seção não tem texto próprio. */
export const bulletList = (items: ReminderIndicator[]) =>
  items.map((item) => `• ${item.label}: ${formatValue(item)}`).join('\n');

/** Valor de um indicador pela chave (null = indisponível ou ausente). */
export const pick = (items: ReminderIndicator[], key: string) =>
  items.find((item) => item.key === key)?.value ?? null;

/** Link do painel, só quando a URL pública está configurada. */
export function panelLink(path: string): string | null {
  const base = env.panelUrl.replace(/\/+$/, '');
  return /^https?:\/\//.test(base) ? `${base}${path}` : null;
}
