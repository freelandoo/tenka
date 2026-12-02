import { grossUp } from '../../store/cart';

/** Parcelas no cartão do link do cliente: a mesma regra da Loja (até 6x, juros do MP por conta do cliente). */
export const CARD_MAX_INSTALLMENTS = 6;

export interface Split { count: number; firstCents: number; otherCents: number; totalCents: number }

/** Divide o total em `count` parcelas; o centavo que sobra vai na 1ª (mesma regra do Pix parcelado). */
export function split(totalCents: number, count: number): Split {
  const otherCents = Math.floor(totalCents / count);
  return { count, firstCents: totalCents - otherCents * (count - 1), otherCents, totalCents };
}

/**
 * Formas de pagamento já calculadas para a página do cliente, para ninguém
 * precisar fazer conta: Pix à vista (total), Pix parcelado (só as etapas;
 * mensalidade e serviço seguem à parte, todo mês) e cartão. A taxa do cartão é a da Loja (`applyCardFee`): só nas
 * etapas (avulso); mensalidade e serviço saem no valor cheio. A prévia do
 * cartão é sem juros — o Mercado Pago mostra os juros antes de confirmar.
 */
export function paymentOptions(items: Array<{ amountCents: number; kind: 'stage' | 'monthly' | 'service'; cardRecurring?: boolean }>,
  feeBps: number, pixMaxInstallments: number) {
  const totalCents = items.reduce((sum, i) => sum + i.amountCents, 0);
  const stageCents = items.filter((i) => i.kind === 'stage').reduce((sum, i) => sum + i.amountCents, 0);
  const feeCents = grossUp(stageCents, feeBps) - stageCents;
  // No cartão a mensalidade em acompanhamento vai para a cobrança automática: fica fora deste pagamento.
  const cardTotal = totalCents - items.filter((i) => i.cardRecurring).reduce((sum, i) => sum + i.amountCents, 0) + feeCents;
  return {
    pix: { totalCents },
    pixInstallments: Array.from({ length: Math.max(0, pixMaxInstallments - 1) }, (_, i) => split(stageCents, i + 2)),
    card: { feeBps, feeCents, totalCents: cardTotal,
      installments: Array.from({ length: CARD_MAX_INSTALLMENTS }, (_, i) => split(cardTotal, i + 1)) },
  };
}
