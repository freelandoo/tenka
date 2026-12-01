import { describe, expect, it } from 'vitest';
import { planValueAdjustment, type PlanStage } from './adjustValue';

const stage = (id: string, amountCents: number, status = 'pending', issued = false, position = 0): PlanStage =>
  ({ id, amountCents, status, issued, position });

describe('ajuste do valor total do projeto', () => {
  const plan = [stage('entrada', 3000, 'paid', false, 1), stage('etapa2', 25000, 'paid', false, 2),
    stage('saldo', 2000, 'pending', false, 3), stage('antiga', 3000, 'cancelled', false, 0)];

  it('reduz só o que está em aberto, da última etapa para trás, e apaga etapa zerada', () => {
    expect(planValueAdjustment(plan, 28000)).toEqual({ updates: [], deletes: ['saldo'], createCents: 0 });
    expect(planValueAdjustment(plan, 29000)).toEqual({ updates: [{ id: 'saldo', amountCents: 1000 }], deletes: [], createCents: 0 });
  });

  it('aumento vai para a última etapa aberta ou vira saldo novo', () => {
    expect(planValueAdjustment(plan, 32000)).toEqual({ updates: [{ id: 'saldo', amountCents: 4000 }], deletes: [], createCents: 0 });
    expect(planValueAdjustment([stage('pago', 1000, 'paid')], 1500)).toEqual({ updates: [], deletes: [], createCents: 500 });
  });

  it('não deixa o projeto valer menos que o pago nem mexe em cobrança emitida', () => {
    expect(planValueAdjustment(plan, 27000)).toEqual({ error: 'abaixo-do-pago' });
    const issued = [stage('pago', 1000, 'paid'), stage('boleto', 5000, 'pending', true)];
    expect(planValueAdjustment(issued, 4000)).toEqual({ error: 'abaixo-do-emitido' });
  });
});
