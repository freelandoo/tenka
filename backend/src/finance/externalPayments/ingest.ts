import { getPool } from '../../db/pool';
import { asaas } from '../asaas';
import { onlyDigits } from '../clientContact';

/**
 * Cobranças do Asaas que não nasceram na Tenka. Cada aviso atualiza uma linha
 * por cobrança (o mais recente vence) e a pendência fica para o operador:
 * vincular, criar cliente, cancelar ou arquivar.
 */
export type ExternalKind = 'pix_direct' | 'manual_charge' | 'external_subscription';

export const RECEIVED_STATUSES = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'];

export function externalKind(payment: Record<string, unknown>): ExternalKind {
  if (payment.subscription) return 'external_subscription';
  if (payment.pixTransaction && !payment.externalReference) return 'pix_direct';
  return 'manual_charge';
}

const text = (value: unknown) => (typeof value === 'string' ? value : null);

export async function recordExternalAsaasPayment(
  event: { event_at: string }, payment: Record<string, unknown>, providerStatus: string,
): Promise<void> {
  const id = String(payment.id);
  const customer = text(payment.customer);
  const subscription = text(payment.subscription);
  const known = await getPool().query<{ payer_name: string }>(
    'select payer_name from public.asaas_external_payments where asaas_payment_id = $1', [id]);
  let payer = { name: '', document: '', email: '' };
  if (customer && !known.rows[0]?.payer_name) {
    // Uma falha aqui volta o aviso para a fila; a próxima tentativa busca de novo.
    const found = await asaas.getCustomer(customer);
    payer = { name: found.name ?? '', document: onlyDigits(found.cpfCnpj), email: found.email ?? '' };
  }
  const newer = (column: string) =>
    `case when excluded.last_event_at >= t.last_event_at then excluded.${column} else t.${column} end`;
  await getPool().query(
    `insert into public.asaas_external_payments as t
       (asaas_payment_id, kind, asaas_subscription_id, asaas_customer_id, payer_name, payer_document,
        payer_email, description, value_cents, billing_type, provider_status, due_date, payment_date,
        invoice_url, last_event_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::date,$13::date,$14,$15)
     on conflict (asaas_payment_id) do update set
       payer_name = coalesce(nullif(excluded.payer_name, ''), t.payer_name),
       payer_document = coalesce(nullif(excluded.payer_document, ''), t.payer_document),
       payer_email = coalesce(nullif(excluded.payer_email, ''), t.payer_email),
       description = ${newer('description')}, value_cents = ${newer('value_cents')},
       billing_type = ${newer('billing_type')}, provider_status = ${newer('provider_status')},
       due_date = ${newer('due_date')},
       payment_date = coalesce(${newer('payment_date')}, t.payment_date),
       invoice_url = coalesce(excluded.invoice_url, t.invoice_url),
       last_event_at = greatest(excluded.last_event_at, t.last_event_at), updated_at = now()`,
    [id, externalKind(payment), subscription, customer, payer.name, payer.document, payer.email,
      text(payment.description) ?? '', Math.round(Number(payment.value ?? 0) * 100),
      text(payment.billingType), providerStatus, text(payment.dueDate),
      text(payment.paymentDate) ?? text(payment.clientPaymentDate) ?? text(payment.confirmedDate),
      text(payment.invoiceUrl), event.event_at],
  );
  // Cliente já cadastrado: pelo cliente do Asaas ou pelo CPF/CNPJ do pagador.
  await getPool().query(
    `update public.asaas_external_payments e
        set client_id = m.id, client_match = m.how
       from (select c.id, case when c.asaas_customer_id = e2.asaas_customer_id
                               then 'asaas_customer' else 'document' end as how
               from public.asaas_external_payments e2
               join public.clients c on c.archived_at is null
                and (c.asaas_customer_id = e2.asaas_customer_id
                  or (length(e2.payer_document) >= 11
                      and regexp_replace(c.cpf_cnpj, '\\D', '', 'g') = e2.payer_document))
              where e2.asaas_payment_id = $1
              order by (c.asaas_customer_id = e2.asaas_customer_id) desc nulls last limit 1) m
      where e.asaas_payment_id = $1 and e.client_id is null`, [id]);
  // Uma assinatura decidida pela equipe não volta a pedir decisão a cada mês.
  // Só decisão humana se propaga: o arquivamento automático de uma cobrança
  // removida não diz nada sobre as próximas cobranças da assinatura.
  await getPool().query(
    `update public.asaas_external_payments e
        set resolution = s.resolution, resolution_note = s.resolution_note,
            client_id = coalesce(e.client_id, s.client_id), project_id = coalesce(e.project_id, s.project_id),
            resolved_by = s.resolved_by, resolved_at = now()
       from (select * from public.asaas_external_payments
              where asaas_subscription_id = $2 and resolution <> 'pending' and resolved_by is not null
              order by resolved_at desc nulls last limit 1) s
      where e.asaas_payment_id = $1 and e.resolution = 'pending'`, [id, subscription]);
  await getPool().query(
    `update public.asaas_external_payments
        set resolution = 'archived', resolution_note = 'Removida no Asaas.', resolved_at = now()
      where asaas_payment_id = $1 and resolution = 'pending' and provider_status = 'DELETED'`, [id]);
}
