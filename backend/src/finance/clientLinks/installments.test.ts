import { describe, expect, it } from 'vitest';
import { planSchedule } from './installments';

describe('calendário do Pix parcelado', () => {
  it('1ª parcela agora (vence em 3 dias); as outras no dia escolhido dos meses seguintes', () => {
    expect(planSchedule(60000, 3, 10, '2026-12-02').map((i) => i.dueDate)).toEqual(['2026-12-05', '2027-01-10', '2027-02-10']);
    expect(planSchedule(60000, 3, 20, '2026-12-30').map((i) => i.dueDate)).toEqual(['2027-01-02', '2027-01-20', '2027-02-20']);
  });

  it('divide o total e põe o centavo que sobra na 1ª parcela', () => {
    expect(planSchedule(100000, 3, 10, '2026-12-01').map((i) => i.amountCents)).toEqual([33334, 33333, 33333]);
  });
});
