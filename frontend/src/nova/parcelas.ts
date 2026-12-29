import { HOSTING } from '../pricing/plans';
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
  const parcela = Math.ceil(total / VEZES);
  const hospedagem = HOSTING.monthly * 100;
  return {
    parcela: formatCents(parcela),
    total: formatCents(total),
    /** Parcela do site e hospedagem somadas: o que sai por mês até o site estar pago. */
    mensal: formatCents(parcela + hospedagem),
    /** Primeiros 12 meses. No pagamento único a hospedagem começa no 2º mês. */
    anoMensal: formatCents(total + 12 * hospedagem),
    anoUnico: formatCents(precoReais * 100 + 11 * hospedagem),
  };
}
