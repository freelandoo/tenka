import { resetClientLinkMethod } from './checkout';
import { logEvent } from './lifecycle';
import { ClientLinkError, PAID_SUBSCRIPTION, type Db } from './model';

/**
 * Cobrança de um link aberto paga por fora (ex.: Pix direto para a chave,
 * conciliado no Financeiro). Nada é cancelado: a cobrança fica paga e o link
 * se resolve junto.
 *
 *   1. `releaseItemPaidOutside` (antes de dar baixa no item): se o cliente já
 *      escolheu a forma de pagamento, desfaz a escolha pela rotina de sempre —
 *      o Pix do link é apagado no Asaas, o checkout do cartão expira. Se o
 *      link já tem pagamento (ou em andamento), recusa: seria pagamento em dobro.
 *   2. `settleLinkPaidOutside` (depois da baixa): todos os itens pagos → link
 *      pago; senão o link fica aberto só com o que falta, para nova escolha.
 */
export type OutsideItem = 'project_payment_id' | 'subscription_payment_id';

/** Motivos do link que viram recusa da conciliação (textos no frontend). */
const REFUSALS: Record<string, string> = {
  'pagamento-em-andamento': 'link-ja-pago',
  'troca-tente-novamente': 'link-tente-novamente',
  // Pix escolhido mas sem cobrança gerada ainda (ou forma sem volta): não mexe.
  'troca-indisponivel': 'cobranca-em-link-do-cliente',
  'checkout-incerto-revisao-necessaria': 'link-em-revisao',
};

export class PaidOutsideRefusal extends Error {}

export async function releaseItemPaidOutside(db: Db, column: OutsideItem, itemId: string): Promise<string | null> {
  const { rows } = await db.query<{ id: string; token: string; method: string | null; installments: number | null }>(
    `select l.id, l.token, l.method, l.installments from public.finance_client_links l
       join public.finance_client_link_items i on i.link_id = l.id
      where i.${column} = $1 and l.status = 'open' for update of l`, [itemId]);
  const link = rows[0];
  if (!link) return null;
  // Pix parcelado: cada parcela tem a própria cobrança; a baixa é pela parcela.
  if (link.installments) throw new PaidOutsideRefusal('link-parcelado');
  if (link.method) {
    try {
      await resetClientLinkMethod(db, link.token);
    } catch (error) {
      if (error instanceof ClientLinkError) throw new PaidOutsideRefusal(REFUSALS[error.message] ?? 'cobranca-em-link-do-cliente');
      throw error;
    }
  }
  return link.id;
}

export async function settleLinkPaidOutside(db: Db, linkId: string, detail: { description: string; asaasPaymentId: string; paidOn: string }) {
  const { rows } = await db.query<{ unpaid: number }>(
    `select count(*)::int as unpaid from public.finance_client_link_items i
       left join public.project_payments pp on pp.id = i.project_payment_id
       left join public.subscription_payments sp on sp.id = i.subscription_payment_id
      where i.link_id = $1 and not coalesce(case when i.project_payment_id is not null
        then pp.status = 'paid' else sp.status = any($2::text[]) end, false)`, [linkId, PAID_SUBSCRIPTION]);
  await logEvent(db, linkId, 'item_paid_outside', detail);
  if (rows[0]!.unpaid === 0) {
    await db.query(`update public.finance_client_links set status = 'paid', paid_at = now() where id = $1 and status = 'open'`, [linkId]);
    await logEvent(db, linkId, 'paid', { method: 'pix_direto', asaasPaymentId: detail.asaasPaymentId });
  }
}

/** Desfazer a conciliação: a cobrança volta a abrir; um link que ela tinha quitado fica encerrado. */
export async function undoLinkPaidOutside(db: Db, linkId: string, userId: string | null) {
  const { rows } = await db.query<{ id: string }>(
    `update public.finance_client_links set status = 'revoked', revoked_at = now()
      where id = $1 and status = 'paid' returning id`, [linkId]);
  if (rows[0]) await logEvent(db, linkId, 'revoked', { by: userId, reason: 'conciliacao-desfeita' });
}
