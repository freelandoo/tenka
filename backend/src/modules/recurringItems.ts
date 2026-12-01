import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { adminOnly } from '../auth/middleware';
import { getPool, withActor } from '../db/pool';
import { ensureClientMonthlyLink } from '../finance/clientLinks';
import { SITE_URL } from '../store/checkout';

/**
 * Ativar/pausar a mensalidade pela lista de Mensalidades, item a item, em modo
 * "só acompanhamento": ela aparece todo mês como a receber, sem cobrança
 * automática no provedor. Mensalidade já cobrada pelo provedor (assinatura
 * Asaas, link Tenka com método escolhido ou assinatura da Loja) segue pela
 * gestão própria.
 */
export async function recurringItemRoutes(app: FastifyInstance): Promise<void> {
  app.post('/projects/:id/subscription/tracking', adminOnly, async (req, reply) => {
    const id = z.string().uuid().safeParse((req.params as { id: string }).id);
    const body = z.object({ active: z.boolean() }).safeParse(req.body);
    if (!id.success || !body.success) return reply.code(400).send({ error: 'dados-invalidos' });
    const result = await withActor(req.userId!, async (db) => {
      const found = await db.query<{ id: string; status: string; service_name: string; amount_cents: number;
        managed: boolean }>(
        `select ps.id, ps.status, ps.service_name, ps.amount_cents,
                (ps.asaas_subscription_id is not null
                 or exists (select 1 from public.finance_subscription_links l where l.subscription_id = ps.id
                             and l.revoked_at is null and l.method is not null)
                 or exists (select 1 from public.store_charges sc where sc.project_id = ps.project_id
                             and sc.kind = 'subscription' and sc.status = 'paid')) as managed
           from public.project_subscriptions ps join public.projects p on p.id = ps.project_id
          where ps.project_id = $1 and p.archived_at is null and p.archive_requested_at is null
          for update of ps`, [id.data]);
      const subscription = found.rows[0];
      if (!subscription) return 'sem-mensalidade' as const;
      if (subscription.managed) return 'mensalidade-gerenciada' as const;
      if (body.data.active && !subscription.service_name?.trim()) return 'descricao-obrigatoria' as const;
      if (body.data.active && Number(subscription.amount_cents) <= 0) return 'valor-obrigatorio' as const;
      await db.query(
        `update public.project_subscriptions
            set status = $2, tracking_only = case when $3 then true else tracking_only end,
                -- A primeira competência acompanhada é o mês atual (no dia de vencimento).
                first_due_date = coalesce(first_due_date, (date_trunc('month', timezone('America/Sao_Paulo', now()))
                  + (least(due_day, 28) - 1) * interval '1 day')::date)
          where id = $1`, [subscription.id, body.data.active ? 'active' : 'inactive', body.data.active]);
      await db.query('update public.projects set subscription_active = $2 where id = $1', [id.data, body.data.active]);
      await db.query(`insert into public.project_activity (project_id, actor_id, action, metadata)
          values ($1, $2, 'assinatura_configurada', $3::jsonb)`,
      [id.data, req.userId, JSON.stringify({ event: body.data.active ? 'tracking_activated' : 'tracking_paused' })]);
      return 'ok' as const;
    });
    if (result !== 'ok') return reply.code(409).send({ error: result });
    // Ativou: o link do próximo vencimento já fica pronto para copiar.
    if (body.data.active) await generateNow(req.userId!, id.data).catch(() => undefined);
    return { active: body.data.active };
  });

  /** Ícone na lista: gera agora o link do próximo vencimento (ou devolve o aberto). */
  app.post('/projects/:id/monthly-link', adminOnly, async (req, reply) => {
    const id = z.string().uuid().safeParse((req.params as { id: string }).id);
    if (!id.success) return reply.code(400).send({ error: 'dados-invalidos' });
    await generateNow(req.userId!, id.data);
    const link = (await openMonthlyLinks(id.data))[0];
    if (!link) return reply.code(409).send({ error: 'nada-a-cobrar' });
    return { link };
  });

  /** Link aberto de cada projeto (mensalidade/serviço), para copiar ao lado do item. */
  app.get('/projects/monthly-links', adminOnly, async () => ({ links: await openMonthlyLinks(null) }));
}

/** Gera o link do próximo vencimento, a menos que o projeto já tenha um aberto. */
async function generateNow(userId: string, projectId: string): Promise<void> {
  if ((await openMonthlyLinks(projectId)).length) return;
  await withActor(userId, async (db) => {
    const client = await db.query<{ client_id: string | null }>('select client_id from public.projects where id = $1', [projectId]);
    if (client.rows[0]?.client_id) await ensureClientMonthlyLink(db, client.rows[0].client_id, true);
  });
}

function openMonthlyLinks(projectId: string | null) {
  return getPool().query<{ project_id: string; id: string; url: string; sent_at: string | null; opened: boolean; due_date: string | null }>(
    `select distinct on (sp.project_id) sp.project_id, l.id, $2 || '/pagar/' || l.token as url, l.sent_at,
            exists (select 1 from public.finance_client_link_events e where e.link_id = l.id and e.kind = 'opened') as opened,
            sp.due_date::text as due_date
       from public.finance_client_link_items i
       join public.finance_client_links l on l.id = i.link_id and l.status = 'open'
       join public.subscription_payments sp on sp.id = i.subscription_payment_id
      where $1::uuid is null or sp.project_id = $1::uuid
      order by sp.project_id, l.created_at desc`, [projectId, SITE_URL]).then((r) => r.rows);
}
