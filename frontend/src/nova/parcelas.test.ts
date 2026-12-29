import { expect, it } from 'vitest';
import { parcelar } from './parcelas';

it('mostra a mesma parcela que o cliente vê no link de pagamento', () => {
  // R$ 650: o mesmo caso de ClientLinkPaymentPage.test.tsx (684,07 no total).
  expect(parcelar(650)).toEqual({ parcela: '114,02', total: '684,07' });
  expect(parcelar(300).parcela).toBe('52,63');
  expect(parcelar(1000).parcela).toBe('175,41');
});
