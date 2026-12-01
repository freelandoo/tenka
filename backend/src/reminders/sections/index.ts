/**
 * Seções do relatório interno, na ordem em que aparecem na mensagem: primeiro
 * o que pede ação hoje (cobranças, projetos, diárias, acompanhamento), depois
 * dinheiro e comercial. Cada uma declara se entra no diário, no semanal ou
 * nos dois. O "Crescimento semanal" (comparação de semanas) fica em ../weekly.
 *
 * Arquivos por domínio:
 *   operations — cobranças, projetos, diárias, acompanhamento;
 *   finance    — a receber, recorrência, recebimentos, custos, vitrine;
 *   commercial — vendas e leads.
 */
import { collections, dailies, followup, projects } from './operations';
import { costs, receipts, receivables, recurring, store } from './finance';
import { leads, sales } from './commercial';
import type { SectionModule } from './types';

export const SECTION_MODULES: SectionModule[] = [
  collections, projects, dailies, followup,
  receivables, recurring, receipts, costs, store,
  sales, leads,
];

export type { SectionContext, SectionModule, SectionPart } from './types';
