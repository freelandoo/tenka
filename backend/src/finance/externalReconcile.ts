import { z } from 'zod';

type Db = { query: <R = Record<string, unknown>>(sql: string, values?: unknown[]) => Promise<{ rows: R[] }> };

export class ReconcileError extends Error {}

const RECEIVED = `('RECEIVED','CONFIRMED','RECEIVED_IN_CASH')`;

/**
 * Tudo do cliente que um pagamento externo pode explicar: projetos, o que está
 * em aberto e as baixas manuais próximas da data que ainda não têm comprovante.
 */
export async function reconcileContext(db: Db, paymentId: string, clientId: string) {
  const external = await db.query<{ payment_date: string | null }>(
    `select coalesce(payment_date, due_date)::text as payment_date
       from public.asaas_external_payments where asaas_payment_id = $1`, [paymentId]);
  const date = external.rows[0]?.payment_date ?? null;
  const [projects, openStages, openMonths, paidStages, paidMonths, subscriptions] = await Promise.all([
    db.query(`select id, name, archived_at is not null as archived from public.projects
       where client_id = $1 order by archived_at nulls first, created_at desc`, [clientId]),
    db.query(`select pp.id, pp.project_id, p.name as project_name, pp.name, pp.amount_cents,
         pp.due_date::text as due_date, pp.status,
         (pp.asaas_payment_id is not null or pp.mp_payment_id is not null or exists (
           select 1 from public.finance_project_payment_links l where l.project_payment_id = pp.id
              and l.revoked_at is null and l.method is not null)) as issued
       from public.project_payments pp join public.projects p on p.id = pp.project_id
      where p.client_id = $1 and pp.status in ('pending','overdue') order by pp.due_date nulls last`, [clientId]),
    db.query(`select sp.id, sp.project_id, p.name as project_name, sp.competence::text as competence,
         sp.amount_cents, sp.due_date::text as due_date, sp.status,
         (sp.asaas_payment_id is not null or sp.mp_payment_id is not null or exists (
           select 1 from public.finance_subscription_links l where l.first_payment_id = sp.id)) as issued
       from public.subscription_payments sp join public.projects p on p.id = sp.project_id
      where p.client_id = $1 and sp.status in ('pending','overdue') order by sp.competence`, [clientId]),
    db.query(`select pp.id, pp.project_id, p.name as project_name, pp.name, pp.amount_cents,
         coalesce(pp.payment_date, pp.paid_at::date)::text as paid_on
       from public.project_payments pp join public.projects p on p.id = pp.project_id
      where p.client_id = $1 and pp.status = 'paid' and pp.asaas_payment_id is null and pp.mp_payment_id is null
        and not exists (select 1 from public.external_payment_allocations a where a.project_payment_id = pp.id)
        and ($2::date is null or abs(coalesce(pp.payment_date, pp.paid_at::date) - $2::date) <= 60)
      order by paid_on desc`, [clientId, date]),
    db.query(`select sp.id, sp.project_id, p.name as project_name, sp.competence::text as competence,
         sp.amount_cents, coalesce(sp.payment_date, sp.client_payment_date, sp.paid_at::date)::text as paid_on
       from public.subscription_payments sp join public.projects p on p.id = sp.project_id
      where p.client_id = $1 and sp.status in ('legacy_paid','received','confirmed') and sp.source = 'manual'
        and sp.asaas_payment_id is null
        and not exists (select 1 from public.external_payment_allocations a where a.subscription_payment_id = sp.id)
        and ($2::date is null or abs(coalesce(sp.payment_date, sp.client_payment_date, sp.paid_at::date) - $2::date) <= 60)
      order by paid_on desc`, [clientId, date]),
    db.query(`select ps.id, ps.project_id, p.name as project_name, ps.amount_cents, ps.service_name
       from public.project_subscriptions ps join public.projects p on p.id = ps.project_id
      where p.client_id = $1 and p.archived_at is null`, [clientId]),
  ]);
  return { paymentDate: date, projects: projects.rows, openStages: openStages.rows, openMonths: openMonths.rows,
    paidStages: paidStages.rows, paidMonths: paidMonths.rows, subscriptions: subscriptions.rows };
}

export const reconcileBody = z.object({
  clientId: z.string().uuid(),
  lines: z.array(z.object({
    kind: z.enum(['existing', 'settled', 'created', 'other']),
    projectPaymentId: z.string().uuid().optional(),
    subscriptionPaymentId: z.string().uuid().optional(),
    subscriptionId: z.string().uuid().optional(),
    competence: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
    projectId: z.string().uuid().optional(),
    amountCents: z.number().int().positive(),
    note: z.string().trim().max(300).optional(),
  })).min(1).max(30),
});

/**
 * Grava a divisão do pagamento externo. Roda dentro da transação do chamador:
 * qualquer linha inválida desfaz tudo. Cobrança já emitida (Asaas, Mercado
 * Pago ou link com método escolhido) não é quitada aqui, para o provedor não
 * continuar cobrando: ela recebe a baixa no fluxo próprio e depois entra como
 * "já registrado".
 */
export async function reconcileExternalPayment(
  db: Db, paymentId: string, userId: string | null, body: z.infer<typeof reconcileBody>,
): Promise<void> {
  const found = await db.query<{ value_cents: number; payment_date: string; resolution: string }>(
    `select value_cents, coalesce(payment_date, due_date)::text as payment_date, resolution
       from public.asaas_external_payments
      where asaas_payment_id = $1 and provider_status in ${RECEIVED} for update`, [paymentId]);
  const external = found.rows[0];
  if (!external) throw new ReconcileError('pagamento-nao-recebido');
  if (external.resolution !== 'pending') throw new ReconcileError('ja-conciliado');
  const total = body.lines.reduce((sum, line) => sum + line.amountCents, 0);
  if (total !== Number(external.value_cents)) throw new ReconcileError('valor-nao-fecha');

  const ownProject = async (projectId: string | null | undefined) => {
    if (!projectId) throw new ReconcileError('projeto-obrigatorio');
    const ok = await db.query('select 1 from public.projects where id = $1 and client_id = $2', [projectId, body.clientId]);
    if (!ok.rows[0]) throw new ReconcileError('projeto-de-outro-cliente');
    return projectId;
  };
  const date = external.payment_date;
  let firstProject: string | null = null;

  for (const line of body.lines) {
    let projectPaymentId: string | null = null;
    let subscriptionPaymentId: string | null = null;
    let projectId: string;
    if (line.kind === 'other') {
      projectId = await ownProject(line.projectId);
    } else if (line.kind === 'created') {
      const sub = await db.query<{ project_id: string; due_day: number }>(
        'select project_id, due_day from public.project_subscriptions where id = $1', [line.subscriptionId ?? null]);
      if (!sub.rows[0] || !line.competence) throw new ReconcileError('mensalidade-invalida');
      projectId = await ownProject(sub.rows[0].project_id);
      const busy = await db.query(`select 1 from public.subscription_payments
        where project_id = $1 and client_service_id is null and competence = $2::date and status <> 'cancelled'`,
      [projectId, `${line.competence}-01`]);
      if (busy.rows[0]) throw new ReconcileError('competencia-ocupada');
      const inserted = await db.query<{ id: string }>(
        `insert into public.subscription_payments
           (project_id, subscription_id, competence, amount_cents, due_date, status, paid_at, paid_by,
            received_at, source, payment_date, client_payment_date, billing_type)
         values ($1, $2, $3::date, $4,
           ($3::date + (least($5::int, extract(day from ($3::date + interval '1 month - 1 day'))::int) - 1)
             * interval '1 day')::date,
           'legacy_paid', $6::date::timestamptz, $7, $6::date::timestamptz, 'manual', $6::date, $6::date, 'PIX')
         returning id`,
        [projectId, line.subscriptionId, `${line.competence}-01`, line.amountCents, sub.rows[0].due_day, date, userId]);
      subscriptionPaymentId = inserted.rows[0]!.id;
    } else if (line.projectPaymentId) {
      const row = await db.query<{ project_id: string; status: string; amount_cents: number; name: string;
        provider: boolean; chosen: boolean }>(
        `select pp.project_id, pp.status, pp.amount_cents, pp.name,
                (pp.asaas_payment_id is not null or pp.mp_payment_id is not null) as provider,
                exists (select 1 from public.finance_project_payment_links l where l.project_payment_id = pp.id
                         and l.revoked_at is null and l.method is not null) as chosen
           from public.project_payments pp where pp.id = $1 for update`, [line.projectPaymentId]);
      const target = row.rows[0];
      if (!target) throw new ReconcileError('cobranca-inexistente');
      projectId = await ownProject(target.project_id);
      if (Number(target.amount_cents) !== line.amountCents) throw new ReconcileError('valor-diferente-da-cobranca');
      if (line.kind === 'existing') {
        if (target.status !== 'paid' || target.provider) throw new ReconcileError('baixa-invalida');
      } else {
        if (!['pending', 'overdue'].includes(target.status)) throw new ReconcileError('cobranca-nao-esta-em-aberto');
        if (target.provider || target.chosen) throw new ReconcileError('cobranca-emitida');
        await db.query(`update public.project_payments set status = 'paid', paid_at = $2::date::timestamptz,
            payment_date = $2::date, billing_type = 'PIX', external_receipt_pending_at = null where id = $1`,
        [line.projectPaymentId, date]);
        // Link Tenka ainda sem método escolhido deixa de oferecer pagamento.
        await db.query(`update public.finance_project_payment_links set revoked_at = now()
            where project_payment_id = $1 and revoked_at is null`, [line.projectPaymentId]);
        await db.query(`insert into public.project_activity (project_id, actor_id, action, metadata)
            values ($1, $2, 'pagamento_baixa_local', $3::jsonb)`,
        [projectId, userId, JSON.stringify({ source: 'pix-direto', asaasPaymentId: paymentId,
          paymentName: target.name, amountCents: line.amountCents, paymentDate: date })]);
      }
      projectPaymentId = line.projectPaymentId;
    } else if (line.subscriptionPaymentId) {
      const row = await db.query<{ project_id: string; status: string; amount_cents: number; source: string;
        provider: boolean; linked: boolean }>(
        `select sp.project_id, sp.status, sp.amount_cents, sp.source,
                (sp.asaas_payment_id is not null or sp.mp_payment_id is not null) as provider,
                exists (select 1 from public.finance_subscription_links l where l.first_payment_id = sp.id) as linked
           from public.subscription_payments sp where sp.id = $1 for update`, [line.subscriptionPaymentId]);
      const target = row.rows[0];
      if (!target) throw new ReconcileError('cobranca-inexistente');
      projectId = await ownProject(target.project_id);
      if (Number(target.amount_cents) !== line.amountCents) throw new ReconcileError('valor-diferente-da-cobranca');
      if (line.kind === 'existing') {
        if (!['legacy_paid', 'received', 'confirmed'].includes(target.status) || target.provider
          || target.source !== 'manual') throw new ReconcileError('baixa-invalida');
      } else {
        if (!['pending', 'overdue'].includes(target.status)) throw new ReconcileError('cobranca-nao-esta-em-aberto');
        if (target.provider || target.linked) throw new ReconcileError('cobranca-emitida');
        await db.query(`update public.subscription_payments set status = 'legacy_paid', source = 'manual',
            paid_at = $2::date::timestamptz, received_at = $2::date::timestamptz, paid_by = $3,
            payment_date = $2::date, client_payment_date = $2::date, billing_type = 'PIX', updated_at = now()
          where id = $1`, [line.subscriptionPaymentId, date, userId]);
      }
      subscriptionPaymentId = line.subscriptionPaymentId;
    } else {
      throw new ReconcileError('linha-sem-cobranca');
    }
    firstProject ??= projectId;
    await db.query(
      `insert into public.external_payment_allocations
         (asaas_payment_id, kind, project_payment_id, subscription_payment_id, project_id, amount_cents, note, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [paymentId, line.kind, projectPaymentId, subscriptionPaymentId, projectId, line.amountCents,
        line.note ?? null, userId]);
  }
  await db.query(
    `update public.asaas_external_payments
        set resolution = 'linked', client_id = $2, project_id = $3, resolved_by = $4, resolved_at = now(),
            resolution_note = null, updated_at = now()
      where asaas_payment_id = $1`, [paymentId, body.clientId, firstProject, userId]);
}

/**
 * Projeto criado a partir de um Pix: o plano nasce com o que já foi pago.
 * Entrada = o valor do Pix (até o valor do projeto), já quitada por ele;
 * Restante = o que falta, em aberto e sem vencimento (nada é emitido sozinho).
 * Se o Pix passar do valor do projeto, a diferença fica como avulso dele.
 */
export async function startProjectFromExternalPayment(
  db: Db, paymentId: string, projectId: string, userId: string | null,
): Promise<{ paidCents: number; remainingCents: number }> {
  const found = await db.query<{ client_id: string | null; value_cents: number; payment_date: string }>(
    `select client_id, value_cents, coalesce(payment_date, due_date)::text as payment_date
       from public.asaas_external_payments where asaas_payment_id = $1 and resolution = 'pending'
        and provider_status in ${RECEIVED} for update`, [paymentId]);
  const external = found.rows[0];
  if (!external?.client_id) throw new ReconcileError('pagamento-sem-cliente');
  const project = await db.query<{ value_cents: number }>(
    `select value_cents from public.projects where id = $1 and client_id = $2 for update`, [projectId, external.client_id]);
  if (!project.rows[0]) throw new ReconcileError('projeto-de-outro-cliente');
  const existing = await db.query('select 1 from public.project_payments where project_id = $1 limit 1', [projectId]);
  if (existing.rows[0]) throw new ReconcileError('projeto-ja-tem-pagamentos');
  const pix = Number(external.value_cents);
  const total = Number(project.rows[0].value_cents);
  const paid = total > 0 ? Math.min(pix, total) : 0;
  const lines: z.infer<typeof reconcileBody>['lines'] = [];
  if (paid > 0) {
    const entry = await db.query<{ id: string }>(
      `insert into public.project_payments (project_id, name, description, amount_cents, due_date, status, position, created_by, kind)
       values ($1, 'Entrada', $2, $3, null, 'pending', 1, $4, 'stage') returning id`,
      [projectId, `Paga por Pix em ${external.payment_date.split('-').reverse().join('/')}`, paid, userId]);
    lines.push({ kind: 'settled', projectPaymentId: entry.rows[0]!.id, amountCents: paid });
    if (total > paid) {
      await db.query(
        `insert into public.project_payments (project_id, name, description, amount_cents, due_date, status, position, created_by, kind)
         values ($1, 'Restante', '', $2, null, 'pending', 2, $3, 'stage')`, [projectId, total - paid, userId]);
    }
    await db.query(`update public.projects set financial_plan_status = 'active' where id = $1`, [projectId]);
  }
  if (pix > paid) lines.push({ kind: 'other', projectId, amountCents: pix - paid, note: 'Valor acima do total do projeto' });
  await reconcileExternalPayment(db, paymentId, userId, { clientId: external.client_id, lines });
  return { paidCents: paid, remainingCents: Math.max(total - paid, 0) };
}
