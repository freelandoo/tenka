import { describe, expect, it } from 'vitest';
import { installmentSchedule } from './installments';
import { paymentOptions } from './paymentOptions';

describe('formas de pagamento do link do cliente', () => {
  const items = [{ amountCents: 65000, kind: 'stage' as const }, { amountCents: 6000, kind: 'monthly' as const }];

  it('Pix à vista, Pix em 6x só da etapa e cartão com taxa só na etapa', () => {
    const o = paymentOptions(items, 498, 6);
    expect(o.pix.totalCents).toBe(71000);
    expect(o.pixInstallments.at(-1)).toEqual({ count: 6, firstCents: 10835, otherCents: 10833, totalCents: 65000 });
    expect(o.card).toMatchObject({ feeCents: 3407, totalCents: 74407 });
    expect(o.card.installments.at(-1)).toEqual({ count: 6, firstCents: 12402, otherCents: 12401, totalCents: 74407 });
  });

  it('Pix parcelado bate com o calendário que é gerado ao confirmar', () => {
    const o = paymentOptions(items, 0, 6);
    const schedule = installmentSchedule(65000, 6, 10, '2026-12-02');
    expect(o.pixInstallments.at(-1)!.firstCents).toBe(schedule[0]!.amountCents);
    expect(o.pixInstallments.at(-1)!.otherCents).toBe(schedule[1]!.amountCents);
  });

  it('só mensalidade: cartão sem taxa; sem parcelamento no Pix', () => {
    const o = paymentOptions([{ amountCents: 6000, kind: 'monthly' }], 498, 1);
    expect(o.card).toMatchObject({ feeCents: 0, totalCents: 6000 });
    expect(o.pixInstallments).toEqual([]);
  });
});
