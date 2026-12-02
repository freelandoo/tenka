import { getPool, withActor } from '../../db/pool';
import { queueProjectPaymentOperation } from '../queue';
import { createClientLink, logEvent } from './lifecycle';
import { ClientLinkError, type Db } from './model';

export const INSTALLMENT_DAYS = [5, 10, 15, 20] as const;
/** O Pix de cada parcela é gerado este tanto de dias antes do vencimento (como o agendador). */
export const ISSUE_DAYS_BEFORE = 7;
/** A 1ª parcela precisa de pelo menos este prazo a partir de hoje. */
const MIN_LEAD_DAYS = 3;

export interface Installment { number: number; dueDate: string; amountCents: number }

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;

/**
 * Calendário do Pix parcelado: a 1ª parcela vence no próximo dia escolhido com
 * pelo menos 3 dias de prazo; as seguintes, no mesmo dia dos meses seguintes.
 * O centavo que sobra da divisão vai na 1ª parcela.
 */
export function installmentSchedule(totalCents: number, count: number, day: number, today: string): Installment[] {
  let [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  if (daysBetween(today, iso(year, month, day)) < MIN_LEAD_DAYS) month += 1;
  const base = Math.floor(totalCents / count);
  return Array.from({ length: count }, (_, index) => {
    const m = month + index;
    return { number: index + 1, dueDate: iso(year + Math.floor((m - 1) / 12), ((m - 1) % 12) + 1, day),
      amountCents: base + (index === 0 ? totalCents - base * count : 0) };
  });
}

export const todayInSaoPaulo = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

/**
 * O cliente escolheu Pix parcelado: as etapas do link (de um mesmo projeto)
 * dão lugar às parcelas, com as datas escolhidas. As etapas originais ficam
 * canceladas como "substituídas pelo parcelamento" (nada pago é tocado).
 * Mensalidade e serviço do link não entram nas parcelas: vão para um link
 * próprio (como o link do mês), e os meses seguintes seguem pelo link do mês.
 */
export async function chooseInstallments(db: Db,
  link: { id: string; client_id: string; total_cents: number; max_installments: number },
  allItems: Array<{ project_id: string; project_payment_id: string | null; subscription_payment_id: string | null;
    description: string; amount_cents: number }>, count: number, day: number) {
  if (!INSTALLMENT_DAYS.includes(day as 5)) throw new ClientLinkError('dia-invalido');
  if (count < 2 || count > link.max_installments) throw new ClientLinkError('parcelas-invalidas');
  const items = allItems.filter((i) => i.project_payment_id);
  const others = allItems.filter((i) => !i.project_payment_id);
  if (!items.length || new Set(items.map((i) => i.project_id)).size !== 1) {
    throw new ClientLinkError('parcelamento-so-de-etapas-do-mesmo-projeto');
  }
  const stageCents = items.reduce((sum, i) => sum + Number(i.amount_cents), 0);
  const projectId = items[0]!.project_id;
  const project = await db.query<{ name: string }>('select name from public.projects where id = $1', [projectId]);
  const schedule = installmentSchedule(stageCents, count, day, todayInSaoPaulo());
  await db.query(`update public.project_payments set status = 'cancelled', provider_status = 'REPLACED_BY_INSTALLMENTS'
    where id = any($1::uuid[])`, [items.map((i) => i.project_payment_id)]);
  await db.query('delete from public.finance_client_link_items where link_id = $1', [link.id]);
  const start = await db.query<{ next: number }>(
    'select coalesce(max(position), 0) + 1 as next from public.project_payments where project_id = $1', [projectId]);
  for (const installment of schedule) {
    const name = `Parcela ${installment.number}/${count}`;
    const stage = await db.query<{ id: string }>(
      `insert into public.project_payments (project_id, name, description, amount_cents, due_date, status, position, kind, billing_type)
       values ($1, $2, $3, $4, $5::date, 'pending', $6, 'stage', 'PIX') returning id`,
      [projectId, name, `Pix parcelado pelo link de cobrança (${items.map((i) => i.description).join('; ')})`.slice(0, 500),
        installment.amountCents, installment.dueDate, Number(start.rows[0]!.next) + installment.number - 1]);
    await db.query(
      `insert into public.finance_client_link_items (link_id, project_id, project_payment_id, description, amount_cents)
       values ($1, $2, $3, $4, $5)`,
      [link.id, projectId, stage.rows[0]!.id, `${project.rows[0]!.name} · ${name}`, installment.amountCents]);
  }
  await db.query(`update public.projects set financial_plan_status = 'active' where id = $1 and financial_plan_status <> 'active'`, [projectId]);
  await db.query(`update public.finance_client_links set method = 'pix', installments = $2, installment_day = $3,
      total_cents = $4, checkout_state = 'ready', chosen_at = now() where id = $1`, [link.id, count, day, stageCents]);
  // Itens já fora deste link (apagados acima): ficam livres para o link próprio.
  const separate = others.length ? await createClientLink(db, link.client_id,
    others.map((i) => `sp:${i.subscription_payment_id}`), null, 1) : null;
  if (separate) await db.query('update public.finance_client_links set auto = true where id = $1', [separate.id]);
  await logEvent(db, link.id, 'chosen', { method: 'pix', installments: count, day, firstDue: schedule[0]!.dueDate,
    ...(separate ? { separateLinkId: separate.id } : {}) });
}

/**
 * Gera o Pix das parcelas que vencem nos próximos 7 dias, pela mesma cobrança
 * de etapa do Asaas (com QR Code na própria etapa). Chamado a cada ciclo do worker.
 */
export async function issueDueClientLinkInstallments(): Promise<number> {
  const due = await getPool().query<{ id: string; project_id: string }>(
    `select pp.id, pp.project_id
       from public.finance_client_links l
       join public.finance_client_link_items i on i.link_id = l.id
       join public.project_payments pp on pp.id = i.project_payment_id
      where l.status = 'open' and l.installments is not null
        and pp.status in ('pending','overdue') and pp.asaas_payment_id is null and pp.sync_status in ('local','failed')
        and pp.due_date <= timezone('America/Sao_Paulo', now())::date + ${ISSUE_DAYS_BEFORE}
      order by pp.due_date limit 20`);
  let issued = 0;
  for (const row of due.rows) {
    try {
      await withActor(null, async (db) => {
        await db.query(`update public.project_payments set billing_type = 'PIX', sync_status = 'queued', sync_error = null
          where id = $1 and sync_status in ('local','failed') and asaas_payment_id is null`, [row.id]);
        // Sem operação enfileirada a parcela não pode ficar "na fila": desfaz e tenta no próximo ciclo.
        if (!await queueProjectPaymentOperation(db, row.project_id, row.id, 'create_project_charge', {},
          'Parcela do link de cobrança', true)) throw new Error('parcela-nao-enfileirada');
      });
      issued += 1;
    } catch {
      // Já existe operação para a parcela, ou falha momentânea: o próximo ciclo confere de novo.
    }
  }
  return issued;
}
