import { expect, it } from 'vitest';
import { parcelar } from './parcelas';

it('mostra a mesma parcela que o cliente vê no link de pagamento', () => {
  // R$ 650: o mesmo caso de ClientLinkPaymentPage.test.tsx (684,07 no total).
  expect(parcelar(650)).toMatchObject({ parcela: '114,02', total: '684,07' });
  expect(parcelar(300).parcela).toBe('52,63');
  expect(parcelar(1000).parcela).toBe('175,41');
});

it('soma a hospedagem na mensalidade e no primeiro ano', () => {
  expect(parcelar(300)).toMatchObject({ mensal: '112,63', anoMensal: '1.035,73', anoUnico: '960' });
  expect(parcelar(650).mensal).toBe('174,02');
  expect(parcelar(1000).mensal).toBe('235,41');
});
