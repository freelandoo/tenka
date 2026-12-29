import { formatCents, grossUp } from '../store/catalog';

/**
 * 6x no cartão, com a mesma conta do link de pagamento (`paymentOptions` no back).
 * ponytail: taxa fixa no padrão do sistema (4,98%); se mudar no painel da loja, mudar aqui.
 * Os juros do parcelamento são do Mercado Pago, que só os mostra no pagamento.
 */
export const VEZES = 6;
const TAXA_BPS = 498;

export function parcelar(precoReais: number) {
  const total = grossUp(precoReais * 100, TAXA_BPS);
  return { parcela: formatCents(Math.ceil(total / VEZES)), total: formatCents(total) };
}
