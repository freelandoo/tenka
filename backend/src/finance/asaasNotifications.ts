import { getPool } from '../db/pool';
import { asaas, type AsaasNotification } from './asaas';

/** Único aviso do Asaas que segue ligado: o recibo de pagamento. */
export const KEEP_EVENTS = new Set(['PAYMENT_RECEIVED']);

/** O que mudar nos avisos de um cliente: liga o recibo e desliga o resto. */
export function notificationChanges(current: AsaasNotification[]) {
  return current.filter((n) => n.enabled !== KEEP_EVENTS.has(n.event)).map((n) => ({
    id: n.id, enabled: KEEP_EVENTS.has(n.event),
    emailEnabledForCustomer: n.emailEnabledForCustomer, smsEnabledForCustomer: n.smsEnabledForCustomer,
    phoneCallEnabledForCustomer: n.phoneCallEnabledForCustomer, whatsappEnabledForCustomer: n.whatsappEnabledForCustomer,
  }));
}

let lastRun = 0;

/**
 * A régua de cobrança é da equipe (Atendimento → Cobranças), então os
 * lembretes do Asaas ao cliente ficam desligados; só o recibo fica. Cada
 * cliente do Asaas é configurado uma vez, aos poucos, pelo worker.
 */
export async function ensureAsaasCustomerNotifications(): Promise<number> {
  if (Date.now() - lastRun < 10 * 60_000) return 0;
  lastRun = Date.now();
  const { rows } = await getPool().query<{ customer_id: string }>(
    `select distinct c.asaas_customer_id as customer_id from public.clients c
      where c.asaas_customer_id is not null
        and not exists (select 1 from public.asaas_customer_notifications n where n.customer_id = c.asaas_customer_id)
      limit 10`);
  let done = 0;
  for (const { customer_id } of rows) {
    try {
      const changes = notificationChanges((await asaas.listCustomerNotifications(customer_id)).data);
      if (changes.length) await asaas.updateCustomerNotifications(customer_id, changes);
      await getPool().query(
        'insert into public.asaas_customer_notifications (customer_id) values ($1) on conflict do nothing', [customer_id]);
      done += 1;
    } catch {
      // Tenta de novo no próximo ciclo.
    }
  }
  return done;
}
