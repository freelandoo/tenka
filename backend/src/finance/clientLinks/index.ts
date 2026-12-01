/**
 * Link de cobrança do cliente: várias cobranças de um cliente num link só.
 *   candidates — o que pode entrar no link;
 *   lifecycle  — criar, revogar, situação e linha do tempo;
 *   checkout   — página do cliente e escolha (Pix consolidado no Asaas ou cartão no Mercado Pago);
 *   mpPayment  — confirmação do pagamento no cartão;
 *   installments — Pix parcelado: calendário, troca das etapas por parcelas e Pix de cada parcela.
 */
export { listCandidates } from './candidates';
export { createClientLink, refreshClientLink, revokeClientLink } from './lifecycle';
export { chooseClientLinkMethod, createClientLinkCheckout, publicClientLink } from './checkout';
export { applyMpClientLinkPayment, reconcileMpClientLinks } from './mpPayment';
export { installmentSchedule, issueDueClientLinkInstallments, todayInSaoPaulo, INSTALLMENT_DAYS } from './installments';
export { ClientLinkError, createLinkBody } from './model';
