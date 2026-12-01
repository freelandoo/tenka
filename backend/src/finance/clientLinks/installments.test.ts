import { describe, expect, it } from 'vitest';
import { installmentSchedule } from './installments';

describe('calendário do Pix parcelado', () => {
  it('1ª parcela no próximo dia escolhido com 3 dias de prazo, depois mês a mês', () => {
    expect(installmentSchedule(60000, 3, 5, '2026-12-01').map((i) => i.dueDate)).toEqual(['2026-12-05', '2027-01-05', '2027-02-05']);
    expect(installmentSchedule(60000, 2, 5, '2026-12-03').map((i) => i.dueDate)).toEqual(['2027-01-05', '2027-02-05']);
    expect(installmentSchedule(60000, 3, 20, '2026-12-25').map((i) => i.dueDate)).toEqual(['2027-01-20', '2027-02-20', '2027-03-20']);
  });

  it('divide o total e põe o centavo que sobra na 1ª parcela', () => {
    expect(installmentSchedule(100000, 3, 10, '2026-12-01').map((i) => i.amountCents)).toEqual([33334, 33333, 33333]);
  });
});
