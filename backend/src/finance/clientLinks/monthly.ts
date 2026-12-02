import { getPool, withActor } from '../../db/pool';
import { listCandidates } from './candidates';
import { createClientLink, logEvent } from './lifecycle';
import type { Db } from './model';

/** O link do mês sai este tanto de dias antes do vencimento. */
export const MONTHLY_LINK_DAYS_BEFORE = 7;

/**
 * Link do mês de um cliente: junta num link só a mensalidade, os serviços "só
 * acompanhamento" e a parcela de Pix parcelado que vencem nos próximos 7 dias (ou já venceram sem
 * lançamento). Nada é enviado ao cliente: a equipe copia e manda.
 * Cada cobrança entra em no máximo um link automático; se a equipe revogar,
 * o sistema não gera outro sozinho. `now` (ativar ou ícone na lista) gera na
 * hora para o próximo vencimento, mesmo a mais de 7 dias.
 */
export async function ensureClientMonthlyLink(db: Db, clientId: string, now = false): Promise<string | null> {
  const today = (await db.query<{ today: string }>("select timezone('America/Sao_Paulo', now())::date::text as today")).rows[0]!.today;
  let limit = new Date(Date.parse(today) + MONTHLY_LINK_DAYS_BEFORE * 86_400_000).toISOString().slice(0, 10);
  // Mensalidade, serviço e a parcela do mês de um Pix parcelado já escolhido: tudo numa cobrança só.
  const recurring = (await listCandidates(db, clientId)).filter((c) => (c.kind !== 'stage' || c.planInstallments) && c.dueDate);
  // Pedido na hora (ativar ou ícone): vale o próximo vencimento, mesmo a mais de 7 dias.
  if (now && !recurring.some((c) => c.dueDate! <= limit)) {
    limit = recurring.map((c) => c.dueDate!).sort()[0] ?? limit;
  }
  const due = recurring.filter((c) => c.dueDate! <= limit);
  if (!due.length) return null;
  // Automático: cada cobrança uma vez só (respeita a revogação). Na hora: pedido explícito.
  const done = now ? { rows: [] as Array<{ item_key: string }> } : await db.query<{ item_key: string }>(
    'select item_key from public.finance_auto_link_keys where item_key = any($1::text[])', [due.map((c) => c.key)]);
  const fresh = due.filter((c) => !done.rows.some((row) => row.item_key === c.key)).map((c) => c.key);
  if (!fresh.length) return null;
  const link = await createClientLink(db, clientId, fresh, null, 1);
  await db.query('update public.finance_client_links set auto = true where id = $1', [link.id]);
  await logEvent(db, link.id, 'auto_month', { items: fresh.length, now });
  // Guarda as chaves pedidas e as das cobranças lançadas agora, para não repetir.
  await db.query(
    `insert into public.finance_auto_link_keys (item_key, link_id)
     select k, $2::uuid from unnest($1::text[]) k
     union select 'sp:' || i.subscription_payment_id, $2::uuid from public.finance_client_link_items i
      where i.link_id = $2::uuid and i.subscription_payment_id is not null
     on conflict (item_key) do nothing`, [fresh, link.id]);
  return link.id;
}

let lastRun = 0;

/**
 * Passa por todos os clientes com mensalidade ou serviço "só acompanhamento"
 * ativo. Chamado pelo worker no máximo a cada 10 minutos.
 */
export async function ensureMonthlyClientLinks(force = false): Promise<number> {
  if (!force && Date.now() - lastRun < 10 * 60_000) return 0;
  lastRun = Date.now();
  const clients = await getPool().query<{ client_id: string }>(
    `select distinct p.client_id from public.projects p
      where p.client_id is not null and p.archived_at is null
        and (exists (select 1 from public.project_subscriptions ps where ps.project_id = p.id
                      and ps.status = 'active' and ps.tracking_only)
          or exists (select 1 from public.client_services cs where cs.project_id = p.id
                      and cs.status = 'active' and cs.tracking_only)
          or exists (select 1 from public.project_payments pp where pp.project_id = p.id
                      and pp.installment_link_id is not null and pp.status in ('pending','overdue')))`);
  let created = 0;
  for (const row of clients.rows) {
    try {
      if (await withActor(null, (db) => ensureClientMonthlyLink(db, row.client_id))) created += 1;
    } catch {
      // Um cliente com problema não impede os outros; o próximo ciclo tenta de novo.
    }
  }
  return created;
}
