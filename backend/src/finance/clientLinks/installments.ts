import { getPool, withActor } from '../../db/pool';
import { queueProjectPaymentOperation } from '../queue';
import { ClientLinkError, type Db } from './model';

export const INSTALLMENT_DAYS = [5, 10, 15, 20] as const;
/** O Pix de cada parcela é gerado este tanto de dias antes do vencimento (como o agendador). */
export const ISSUE_DAYS_BEFORE = 7;
/** A 1ª parcela (paga agora, com o resto do link) vence neste prazo, como o Pix consolidado. */
const MIN_LEAD_DAYS = 3;

export interface Installment { number: number; dueDate: string; amountCents: number }

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);

export const todayInSaoPaulo = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

/**
 * Calendário do Pix parcelado escolhido na página do cliente: a 1ª parcela é
 * paga agora (vence em 3 dias, junto com o resto do link, num Pix só); as
 * seguintes vencem no dia escolhido dos meses seguintes. O centavo que sobra
 * da divisão vai na 1ª.
 */
export function planSchedule(totalCents: number, count: number, day: number, today: string): Installment[] {
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const base = Math.floor(totalCents / count);
  return Array.from({ length: count }, (_, index) => ({ number: index + 1,
    dueDate: index === 0 ? new Date(Date.parse(today) + MIN_LEAD_DAYS * 86_400_000).toISOString().slice(0, 10)
      : iso(year, month + index, day),
    amountCents: base + (index === 0 ? totalCents - base * count : 0) }));
}

/**
 * O cliente escolheu Pix parcelado: as etapas do link (de um mesmo projeto)
 * dão lugar às parcelas, marcadas com este link (`installment_link_id`) para
 * nunca serem parceladas de novo. As etapas originais ficam canceladas como
 * "substituídas pelo parcelamento" (nada pago é tocado).
 *
 * O link passa a cobrar a 1ª parcela + a mensalidade/serviço que já estavam
 * nele (o Pix sai em seguida, num só). As outras parcelas ficam no financeiro
 * e entram, cada mês, no link do mês junto com a mensalidade (ver monthly.ts).
 */
export async function chooseInstallments(db: Db,
  link: { id: string; max_installments: number },
  allItems: Array<{ project_id: string; project_payment_id: string | null; description: string; amount_cents: number }>,
  count: number, day: number) {
  if (!INSTALLMENT_DAYS.includes(day as 5)) throw new ClientLinkError('dia-invalido');
  if (count < 2 || count > link.max_installments) throw new ClientLinkError('parcelas-invalidas');
  const items = allItems.filter((i) => i.project_payment_id);
  if (!items.length || new Set(items.map((i) => i.project_id)).size !== 1) {
    throw new ClientLinkError('parcelamento-so-de-etapas-do-mesmo-projeto');
  }
  const stageCents = items.reduce((sum, i) => sum + Number(i.amount_cents), 0);
  const projectId = items[0]!.project_id;
  const project = await db.query<{ name: string }>('select name from public.projects where id = $1', [projectId]);
  const schedule = planSchedule(stageCents, count, day, todayInSaoPaulo());
  const replaced = items.map((i) => i.project_payment_id);
  await db.query(`update public.project_payments set status = 'cancelled', provider_status = 'REPLACED_BY_INSTALLMENTS'
    where id = any($1::uuid[])`, [replaced]);
  await db.query('delete from public.finance_client_link_items where link_id = $1 and project_payment_id = any($2::uuid[])',
    [link.id, replaced]);
  const start = await db.query<{ next: number }>(
    'select coalesce(max(position), 0) + 1 as next from public.project_payments where project_id = $1', [projectId]);
  const origin = items.map((i) => i.description).join('; ');
  for (const installment of schedule) {
    const name = `Parcela ${installment.number}/${count}`;
    const stage = await db.query<{ id: string }>(
      `insert into public.project_payments (project_id, name, description, amount_cents, due_date, status, position, kind,
         billing_type, installment_link_id)
       values ($1, $2, $3, $4, $5::date, 'pending', $6, 'stage', 'PIX', $7) returning id`,
      [projectId, name, `Pix parcelado em ${count}x, escolhido pelo cliente no link de cobrança (${origin})`.slice(0, 500),
        installment.amountCents, installment.dueDate, Number(start.rows[0]!.next) + installment.number - 1, link.id]);
    if (installment.number === 1) {
      await db.query(
        `insert into public.finance_client_link_items (link_id, project_id, project_payment_id, description, amount_cents)
         values ($1, $2, $3, $4, $5)`,
        [link.id, projectId, stage.rows[0]!.id, `${project.rows[0]!.name} · ${name}`, installment.amountCents]);
    }
  }
  await db.query(`update public.projects set financial_plan_status = 'active' where id = $1 and financial_plan_status <> 'active'`, [projectId]);
  await db.query(`update public.finance_client_links set installments = $2, installment_day = $3, max_installments = 1,
      total_cents = (select sum(amount_cents) from public.finance_client_link_items where link_id = $1)
    where id = $1`, [link.id, count, day]);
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
        and pp.installment_link_id is null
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
