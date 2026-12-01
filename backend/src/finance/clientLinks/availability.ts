/**
 * Quando uma cobrança pode ser paga por um link do cliente: em aberto, sem
 * cobrança no provedor (Asaas, Mercado Pago, link Tenka com método escolhido),
 * fora de cobrança consolidada ativa e fora de outro link do cliente aberto.
 * A mesma regra vale ao listar, ao escolher o pagamento e ao dar baixa,
 * para nenhum item ser cobrado por dois caminhos.
 */

const busyBatch = (column: string, ref: string) => `exists (select 1 from public.client_billing_batch_items bi
  join public.client_billing_batches b on b.id = bi.batch_id
  where bi.${column} = ${ref} and bi.status = 'active' and b.status in ('draft','queued','synced','overdue')
    and ($OWN_BATCH::uuid is null or b.id <> $OWN_BATCH::uuid))`;

const inOtherOpenLink = (column: string, ref: string) => `exists (select 1 from public.finance_client_link_items i
  join public.finance_client_links l on l.id = i.link_id
  where i.${column} = ${ref} and l.status = 'open' and ($OWN_LINK::uuid is null or l.id <> $OWN_LINK::uuid))`;

/**
 * SQL que é verdadeiro quando a etapa `pp` está livre. `ownLink`/`ownBatch`
 * são parâmetros posicionais ("$2") do link e da cobrança consolidada que
 * estão sendo avaliados, para não se bloquearem.
 */
export function stageAvailable(ownLink: string, ownBatch: string, alias = 'pp') {
  return `(${alias}.status in ('pending','overdue') and ${alias}.amount_cents > 0
    and ${alias}.asaas_payment_id is null and ${alias}.mp_payment_id is null
    and ${alias}.sync_status in ('local','failed')
    and not exists (select 1 from public.finance_project_payment_links fl where fl.project_payment_id = ${alias}.id
                     and fl.revoked_at is null and fl.method is not null)
    and not ${busyBatch('project_payment_id', `${alias}.id`)}
    and not ${inOtherOpenLink('project_payment_id', `${alias}.id`)})`
    .replaceAll('$OWN_LINK', ownLink).replaceAll('$OWN_BATCH', ownBatch);
}

/** O mesmo para a cobrança mensal `sp` (mensalidade ou serviço). */
export function monthAvailable(ownLink: string, ownBatch: string, alias = 'sp') {
  return `(${alias}.status in ('pending','overdue') and ${alias}.asaas_payment_id is null and ${alias}.mp_payment_id is null
    and not exists (select 1 from public.finance_subscription_links fl where fl.first_payment_id = ${alias}.id)
    and not ${busyBatch('subscription_payment_id', `${alias}.id`)}
    and not ${inOtherOpenLink('subscription_payment_id', `${alias}.id`)})`
    .replaceAll('$OWN_LINK', ownLink).replaceAll('$OWN_BATCH', ownBatch);
}

/** Item numa cobrança/link aberto do cliente: outros fluxos (conciliação, link de etapa) não podem cobrar. */
export const IN_OPEN_CLIENT_LINK = (column: 'project_payment_id' | 'subscription_payment_id', ref: string) =>
  `exists (select 1 from public.finance_client_link_items i join public.finance_client_links l on l.id = i.link_id
    where i.${column} = ${ref} and l.status = 'open')`;
