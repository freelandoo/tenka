import { projectValueChangeError } from '../projectValueChange';

/** Etapa do plano, do jeito que o ajuste de valor precisa enxergar. */
export interface PlanStage {
  id: string;
  position: number;
  amountCents: number;
  status: string;
  /** Emitida no provedor (Asaas, Mercado Pago ou link com método escolhido). */
  issued: boolean;
}

export type ValueAdjustment =
  | { error: 'abaixo-do-pago' | 'abaixo-do-emitido' }
  | { updates: Array<{ id: string; amountCents: number }>; deletes: string[]; createCents: number };

/**
 * Novo valor total do projeto sem mexer no que já aconteceu: etapas pagas e
 * cobranças emitidas no provedor ficam como estão; a diferença entra ou sai
 * das etapas em aberto locais, da última para a primeira. Aumento vai para a
 * última etapa aberta (ou vira uma etapa nova de saldo, se não houver).
 */
export function planValueAdjustment(stages: PlanStage[], newTotalCents: number): ValueAdjustment {
  const live = stages.filter((s) => !['cancelled', 'refunded'].includes(s.status));
  const paid = live.filter((s) => s.status === 'paid').reduce((sum, s) => sum + s.amountCents, 0);
  const open = live.filter((s) => s.status !== 'paid');
  const locked = open.filter((s) => s.issued).reduce((sum, s) => sum + s.amountCents, 0);
  const adjustable = open.filter((s) => !s.issued).sort((a, b) => a.position - b.position);
  if (projectValueChangeError(newTotalCents, 0, paid) === 'abaixo-do-pago') return { error: 'abaixo-do-pago' };
  const target = newTotalCents - paid - locked;
  if (target < 0) return { error: 'abaixo-do-emitido' };

  const current = adjustable.reduce((sum, s) => sum + s.amountCents, 0);
  let delta = target - current;
  const updates: Array<{ id: string; amountCents: number }> = [];
  const deletes: string[] = [];
  if (delta > 0) {
    const last = adjustable.at(-1);
    if (!last) return { updates, deletes, createCents: delta };
    updates.push({ id: last.id, amountCents: last.amountCents + delta });
    return { updates, deletes, createCents: 0 };
  }
  for (const stage of [...adjustable].reverse()) {
    if (delta === 0) break;
    const cut = Math.min(stage.amountCents, -delta);
    delta += cut;
    if (cut === stage.amountCents) deletes.push(stage.id);
    else updates.push({ id: stage.id, amountCents: stage.amountCents - cut });
  }
  return { updates, deletes, createCents: 0 };
}
