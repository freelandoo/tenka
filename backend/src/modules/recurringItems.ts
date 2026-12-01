import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { adminOnly } from '../auth/middleware';
import { withActor } from '../db/pool';
import { ensureClientMonthlyLink } from '../finance/clientLinks';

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
    // Ativou com vencimento a menos de 7 dias: o link do mês já fica pronto para copiar.
    if (body.data.active) {
      await withActor(req.userId!, async (db) => {
        const client = await db.query<{ client_id: string | null }>('select client_id from public.projects where id = $1', [id.data]);
        if (client.rows[0]?.client_id) await ensureClientMonthlyLink(db, client.rows[0].client_id);
      }).catch(() => undefined);
    }
    return { active: body.data.active };
  });
}
