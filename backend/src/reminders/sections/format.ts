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

/** Valor redondo para o resumo curto: R$ 1.849 em vez de R$ 1.849,40. */
export const moneyShort = (cents: number) => new Intl.NumberFormat('pt-BR', {
  style: 'currency', currency: 'BRL', maximumFractionDigits: 0,
}).format(cents / 100).replace(/\u00a0/g, ' ');

/** "1 cliente" / "2 clientes". */
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Valor de um indicador pela chave (null = indisponível ou ausente). */
export const pick = (items: ReminderIndicator[], key: string) =>
  items.find((item) => item.key === key)?.value ?? null;
