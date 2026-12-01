import type { Pool } from 'pg';
import type { ReminderIndicator, ReminderSection } from '../contracts';

export type Db = Pick<Pool, 'query'>;
export type Metric = [key: string, label: string, unit: ReminderIndicator['unit']];
export type Values = Record<string, number | null>;

/** Intervalo de datas civis [from, to). */
export interface Period { from: string; to: string }

export interface SectionContext {
  db: Db;
  /** Dia do envio (data civil no fuso do lembrete). */
  date: string;
  yesterday: string;
  timeZone: string;
  asOf: string;
  now: Date;
  /** Semana encerrada mais recente (segunda a domingo), usada no semanal. */
  week: Period;
}

export interface SectionOutput {
  values: Values;
  /** Linhas extras do bloco (ex.: por pessoa, telefones), sem nome de cliente. */
  lines?: string[];
}

/** O que uma seção mostra numa frequência: indicadores, como calcula e, se preciso, como escreve. */
export interface SectionPart {
  metrics: Metric[];
  load(ctx: SectionContext): Promise<SectionOutput>;
  /** Texto do bloco; sem ele, um item por indicador e as linhas extras no fim. */
  render?(items: ReminderIndicator[], lines: string[]): string;
  /**
   * Versão curta para o diário (o resumo inteiro cabe em ~6 linhas). Sem ela,
   * a seção vira uma linha só: título e números separados por " · ".
   */
  compact?(items: ReminderIndicator[], lines: string[]): string[];
}

/**
 * Uma seção do relatório interno. Cada uma mora no próprio arquivo, com
 * cálculo e texto juntos; `daily` e `weekly` dizem em que relatório ela entra.
 */
export interface SectionModule {
  key: ReminderSection;
  title: string;
  source: ReminderIndicator['source'];
  daily?: SectionPart;
  weekly?: SectionPart;
}
