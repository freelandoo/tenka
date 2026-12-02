import { listCandidates, listPaid } from './candidates';
import { ClientLinkError, type Db, PAID_SUBSCRIPTION } from './model';

export async function logEvent(db: Db, linkId: string, kind: string, detail: Record<string, unknown> = {}) {
  await db.query('insert into public.finance_client_link_events (link_id, kind, detail) values ($1, $2, $3::jsonb)',
    [linkId, kind, JSON.stringify(detail)]);
}

/** Lança em aberto a mensalidade/serviço "só acompanhamento" que entrou no link. */
async function createPendingRow(db: Db, key: string): Promise<string> {
  const [type, id, competence] = key.split(':') as ['sub' | 'svc', string, string];
  if (type === 'sub') {
    const { rows } = await db.query<{ id: string }>(
      `insert into public.subscription_payments (project_id, subscription_id, competence, amount_cents, due_date, status, source)
       select ps.project_id, ps.id, $2::date, ps.amount_cents,
              ($2::date + (least(ps.due_day, extract(day from ($2::date + interval '1 month - 1 day'))::int) - 1)
                * interval '1 day')::date, 'pending', 'manual'
         from public.project_subscriptions ps where ps.id = $1 returning id`, [id, `${competence}-01`]);
    return rows[0]!.id;
  }
  const { rows } = await db.query<{ id: string }>(
    `insert into public.subscription_payments (project_id, client_service_id, competence, amount_cents, due_date, status, source)
     select cs.project_id, cs.id, date_trunc('month', cs.next_due_date)::date, cs.amount_cents, cs.next_due_date, 'pending', 'service'
       from public.client_services cs where cs.id = $1 returning id`, [id]);
  // O período foi lançado: o próximo vencimento do serviço avança um ciclo.
  await db.query(`update public.client_services set next_due_date = (next_due_date + case frequency
      when 'monthly' then interval '1 month' when 'quarterly' then interval '3 months'
      when 'semiannual' then interval '6 months' when 'annual' then interval '1 year' else interval '0' end)::date
    where id = $1`, [id]);
  return rows[0]!.id;
}

/**
 * "Montar cobrança" juntando itens que estavam em outro link aberto: aquele
 * link é revogado (o cliente ainda não tinha escolhido como pagar). Se nesse
 * meio-tempo ele escolheu, nada muda e a equipe vê "itens indisponíveis".
 */
async function revokeRegroupedLinks(db: Db, clientId: string, keys: string[], userId: string | null): Promise<string[]> {
  const ids = (prefix: string) => keys.filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
  const { rows } = await db.query<{ id: string; method: string | null }>(
    `select l.id, l.method from public.finance_client_links l
      where l.client_id = $1 and l.status = 'open' and exists (select 1 from public.finance_client_link_items i
        where i.link_id = l.id and (i.project_payment_id = any($2::uuid[]) or i.subscription_payment_id = any($3::uuid[])))
      for update`, [clientId, ids('pp:'), ids('sp:')]);
  if (rows.some((r) => r.method)) throw new ClientLinkError('itens-indisponiveis');
  for (const old of rows) {
    await db.query(`update public.finance_client_links set status = 'revoked', revoked_at = now() where id = $1`, [old.id]);
    await logEvent(db, old.id, 'revoked', { by: userId, reason: 'reagrupado' });
  }
  return rows.map((r) => r.id);
}

/**
 * Gera o link com as cobranças escolhidas de um cliente. Só entra o que está
 * disponível agora (nenhum provedor cobrando, fora de outro link aberto).
 */
export async function createClientLink(db: Db, clientId: string, keys: string[], userId: string | null, maxInstallments = 6,
  opts: { regroup?: boolean; paidKeys?: string[] } = {}) {
  // Serializa a criação por cliente: duas abas não colocam o mesmo item em dois links.
  const client = await db.query('select id from public.clients where id = $1 and archived_at is null for update', [clientId]);
  if (!client.rows[0]) throw new ClientLinkError('cliente-inexistente');
  const available = new Map((await listCandidates(db, clientId, opts)).map((c) => [c.key, c]));
  const chosen = [...new Set(keys)].map((key) => available.get(key));
  if (chosen.some((c) => !c)) throw new ClientLinkError('itens-indisponiveis');
  // Parcela de Pix parcelado já escolhido pelo cliente: o link não oferece parcelar de novo.
  if (chosen.some((c) => c!.planInstallments)) maxInstallments = 1;
  const regrouped = await revokeRegroupedLinks(db, clientId, chosen.map((c) => c!.key), userId);
  const total = chosen.reduce((sum, c) => sum + c!.amountCents, 0);
  // Já pagos para mostrar: só os do próprio cliente.
  const paidAvailable = new Set((await listPaid(db, clientId)).map((p) => p.key));
  const paidKeys = [...new Set(opts.paidKeys ?? [])];
  if (paidKeys.some((key) => !paidAvailable.has(key))) throw new ClientLinkError('itens-indisponiveis');
  const { rows } = await db.query<{ id: string; token: string }>(
    `insert into public.finance_client_links (client_id, total_cents, created_by, max_installments, shown_paid_ids)
     values ($1, $2, $3, $4, $5::uuid[]) returning id, token`,
    [clientId, total, userId, maxInstallments, paidKeys.map((key) => key.slice(3))]);
  const link = rows[0]!;
  for (const item of chosen) {
    const c = item!;
    const [type, id] = c.key.split(':');
    const projectPaymentId = type === 'pp' ? id : null;
    const subscriptionPaymentId = type === 'sp' ? id : type === 'pp' ? null : await createPendingRow(db, c.key);
    await db.query(
      `insert into public.finance_client_link_items (link_id, project_id, project_payment_id, subscription_payment_id, description, amount_cents)
       values ($1, $2, $3, $4, $5, $6)`,
      [link.id, c.projectId, projectPaymentId, subscriptionPaymentId, `${c.projectName} · ${c.description}`, c.amountCents]);
    // Link Tenka da etapa ainda sem escolha deixa de valer: só este link cobra o item.
    if (projectPaymentId) await db.query(`update public.finance_project_payment_links set revoked_at = now()
      where project_payment_id = $1 and revoked_at is null and method is null`, [projectPaymentId]);
  }
  await logEvent(db, link.id, 'created', { items: chosen.length, totalCents: total,
    ...(regrouped.length ? { replaces: regrouped } : {}) });
  return link;
}

/** Revoga o link; Pix já gerado no Asaas não pode ser desfeito daqui. */
export async function revokeClientLink(db: Db, linkId: string, userId: string | null) {
  const { rows } = await db.query<{ status: string; method: string | null; billing_batch_id: string | null; open_pix: boolean }>(
    `select l.status, l.method, l.billing_batch_id,
            exists (select 1 from public.finance_client_link_items i join public.project_payments pp on pp.id = i.project_payment_id
                     where i.link_id = l.id and pp.asaas_payment_id is not null and pp.status in ('pending','overdue')) as open_pix
       from public.finance_client_links l where l.id = $1 for update of l`, [linkId]);
  const link = rows[0];
  if (!link) throw new ClientLinkError('link-inexistente');
  if (link.status !== 'open') throw new ClientLinkError('link-encerrado');
  // Pix já gerado no Asaas (à vista ou de uma parcela) segue cobrando: não dá para revogar por aqui.
  if (link.method === 'pix' && (link.billing_batch_id || link.open_pix)) throw new ClientLinkError('pix-ja-gerado');
  await db.query(`update public.finance_client_links set status = 'revoked', revoked_at = now() where id = $1`, [linkId]);
  await logEvent(db, linkId, 'revoked', { by: userId });
}

/** Pix parcelado: registra na linha do tempo cada Pix de parcela gerado e cada parcela paga. */
async function logInstallmentEvents(db: Db, linkId: string) {
  const { rows } = await db.query<{ item_id: string; description: string; ready: boolean; paid: boolean;
    has_ready: boolean; has_paid: boolean }>(
    `select i.id as item_id, i.description, pp.payment_url <> '' or pp.pix_payload <> '' as ready, pp.status = 'paid' as paid,
            exists (select 1 from public.finance_client_link_events e where e.link_id = i.link_id
                     and e.kind = 'installment_pix_ready' and e.detail->>'itemId' = i.id::text) as has_ready,
            exists (select 1 from public.finance_client_link_events e where e.link_id = i.link_id
                     and e.kind = 'installment_paid' and e.detail->>'itemId' = i.id::text) as has_paid
       from public.finance_client_link_items i
       join public.finance_client_links l on l.id = i.link_id and l.installments is not null
       join public.project_payments pp on pp.id = i.project_payment_id
      where i.link_id = $1`, [linkId]);
  for (const row of rows) {
    if (row.ready && !row.has_ready && !row.paid) await logEvent(db, linkId, 'installment_pix_ready', { itemId: row.item_id, description: row.description });
    if (row.paid && !row.has_paid) await logEvent(db, linkId, 'installment_paid', { itemId: row.item_id, description: row.description });
  }
}

/**
 * Atualiza a situação do link a partir dos itens: todos pagos → pago. Também
 * registra quando o Pix ficou pronto. Chamado ao listar e ao abrir o link.
 */
export async function refreshClientLink(db: Db, linkId: string) {
  const { rows } = await db.query<{ status: string; method: string | null; unpaid: number; pix_ready: boolean; has_pix_event: boolean }>(
    `select l.status, l.method,
            (select count(*)::int from public.finance_client_link_items i
               left join public.project_payments pp on pp.id = i.project_payment_id
               left join public.subscription_payments sp on sp.id = i.subscription_payment_id
              where i.link_id = l.id and not coalesce(case when i.project_payment_id is not null
                then pp.status = 'paid' else sp.status = any($2::text[]) end, false)) as unpaid,
            coalesce((select b.payment_url <> '' or b.pix_payload <> '' from public.client_billing_batches b
               where b.id = l.billing_batch_id), false) as pix_ready,
            exists (select 1 from public.finance_client_link_events e where e.link_id = l.id and e.kind = 'pix_ready') as has_pix_event
       from public.finance_client_links l where l.id = $1`, [linkId, PAID_SUBSCRIPTION]);
  const link = rows[0];
  if (!link || link.status !== 'open') return;
  await logInstallmentEvents(db, linkId);
  if (link.method === 'pix' && link.pix_ready && !link.has_pix_event) {
    await db.query(`update public.finance_client_links set checkout_state = 'ready' where id = $1`, [linkId]);
    await logEvent(db, linkId, 'pix_ready');
  }
  if (link.method && link.unpaid === 0) {
    await db.query(`update public.finance_client_links set status = 'paid', paid_at = now() where id = $1 and status = 'open'`, [linkId]);
    await logEvent(db, linkId, 'paid', { method: link.method });
  }
}
