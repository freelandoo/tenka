/**
 * Produtos da loja cadastrados pelo admin (botão "Adicionar produto").
 *
 *  GET    /admin/store/products        lista os cadastrados pelo painel
 *  POST   /admin/store/products        cria (nome, descrição, valor, recorrente/única, thumbnail)
 *  PATCH  /admin/store/products/:id    edita / ativa / desativa
 *  DELETE /admin/store/products/:id    apaga (só se nunca entrou num pedido)
 *  GET/PUT /admin/store/settings       taxa do cartão repassada ao comprador
 *
 * Só admin (`adminOnly`): o botão na vitrine é escondido para os outros, mas é
 * esta checagem que protege.
 */

import type { FastifyInstance, FastifyReply } from 'fastify';
import { adminOnly } from '../auth/middleware';
import { getPool, withActor } from '../db/pool';
import { z } from 'zod';
import { STORE_CARD_FEE_KEY, readCardFeeBps, writeSetting } from '../db/settings';
import {
  ProductError,
  createCustomProduct,
  deleteCustomProduct,
  listCustomProducts,
  productInputSchema,
  productPatchSchema,
  updateCustomProduct,
} from '../store/adminProducts';
import { getOrCreateClientLink, revokeClientLink, rotateClientLink } from '../store/clientLinks';

const clientLinkSchema = z.object({
  clientId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
  slugs: z.array(z.string().trim().min(1).max(60)).min(1).max(8),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Thumbnail vem em base64 dentro do JSON (≤ 800 KB decodificada). */
const BODY_LIMIT = 2 * 1024 * 1024;

function fail(reply: FastifyReply, err: unknown) {
  if (err instanceof ProductError) return reply.code(err.status).send({ error: err.code });
  throw err;
}

export async function storeAdminRoutes(app: FastifyInstance): Promise<void> {
  app.get('/admin/store/subscriptions', adminOnly, async () => {
    const { rows } = await getPool().query(
      `select sc.id, sc.order_id, sc.project_id, sc.product_slug, sc.description,
              sc.amount_cents, sc.interval_months, sc.status, sc.subscription_status,
              coalesce(o.client_id, (select id from public.clients buyer
                where lower(buyer.email) = lower(o.customer_email)
                  and buyer.archived_at is null)) as client_id,
              coalesce(c.name, o.customer_name) as client_name,
              p.name as project_name
         from public.store_charges sc
         join public.store_orders o on o.id = sc.order_id
         left join public.clients c on c.id = coalesce(o.client_id,
           (select id from public.clients buyer
             where lower(buyer.email) = lower(o.customer_email)
               and buyer.archived_at is null))
         left join public.projects p on p.id = sc.project_id
        where sc.kind = 'subscription' and sc.status = 'paid'
        order by sc.created_at desc limit 200`,
    );
    return { subscriptions: rows };
  });

  app.post('/admin/store/subscriptions/:id/project', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!UUID.test(id)) return reply.code(404).send({ error: 'assinatura-nao-encontrada' });
    const parsed = z.object({ projectId: z.string().uuid() }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'dados-invalidos' });
    const result = await withActor(req.userId!, async (db) => {
      const { rows } = await db.query<{ client_id: string | null; project_id: string | null }>(
        `select coalesce(o.client_id, (select id from public.clients buyer
                 where lower(buyer.email) = lower(o.customer_email)
                   and buyer.archived_at is null)) as client_id,
                sc.project_id from public.store_charges sc
          join public.store_orders o on o.id = sc.order_id
         where sc.id = $1 and sc.kind = 'subscription' and sc.status = 'paid'
           and coalesce(sc.subscription_status, '') <> 'cancelled'
         for update of sc`, [id]);
      const charge = rows[0];
      if (!charge) return 'missing' as const;
      if (!charge.client_id) return 'client-unlinked' as const;
      if (charge.project_id && charge.project_id !== parsed.data.projectId) return 'already-linked' as const;
      const project = await db.query<{ id: string }>(
        `select id from public.projects where id = $1 and client_id = $2
          and archived_at is null for update`, [parsed.data.projectId, charge.client_id]);
      if (!project.rows[0]) return 'project-mismatch' as const;
      const conflict = await db.query(
        `select 1 from public.project_subscriptions ps
          where ps.project_id = $1 and
            (ps.status in ('active', 'pending_activation') or ps.asaas_subscription_id is not null
             or exists (select 1 from public.finance_subscription_links l
                        where l.subscription_id = ps.id and l.revoked_at is null))
          limit 1`, [parsed.data.projectId]);
      if (conflict.rows[0]) return 'finance-active' as const;
      await db.query('update public.store_charges set project_id = $2, updated_at = now() where id = $1',
        [id, parsed.data.projectId]);
      return 'linked' as const;
    }).catch((error: unknown) => {
      if ((error as { code?: string }).code === '23505') return 'duplicate-product' as const;
      throw error;
    });
    if (result === 'missing') return reply.code(404).send({ error: 'assinatura-nao-encontrada' });
    if (result === 'duplicate-product') return reply.code(409).send({ error: 'produto-ja-vinculado-ao-projeto' });
    if (result !== 'linked') return reply.code(409).send({ error: result });
    return { linked: true };
  });

  app.get('/admin/store/settings', adminOnly, async () => ({ cardFeeBps: await readCardFeeBps() }));

  app.put('/admin/store/settings', adminOnly, async (req, reply) => {
    const parsed = z.object({ cardFeeBps: z.number().int().min(0).max(2999) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'dados-invalidos' });
    await writeSetting(STORE_CARD_FEE_KEY, { bps: parsed.data.cardFeeBps }, req.userId ?? null);
    return { cardFeeBps: parsed.data.cardFeeBps };
  });

  app.get('/admin/store/products', adminOnly, async () => ({ products: await listCustomProducts(getPool()) }));

  app.post('/admin/store/products', { ...adminOnly, bodyLimit: BODY_LIMIT }, async (req, reply) => {
    const parsed = productInputSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'dados-invalidos', issues: parsed.error.flatten().fieldErrors });
    try {
      const product = await withActor(req.userId!, (db) => createCustomProduct(db, parsed.data));
      req.log.info({ product: product.slug, admin: req.userId }, 'loja.produto.criado');
      return reply.code(201).send({ product });
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.patch('/admin/store/products/:id', { ...adminOnly, bodyLimit: BODY_LIMIT }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!UUID.test(id)) return reply.code(404).send({ error: 'produto-nao-encontrado' });
    const parsed = productPatchSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'dados-invalidos', issues: parsed.error.flatten().fieldErrors });
    try {
      const product = await withActor(req.userId!, (db) => updateCustomProduct(db, id, parsed.data));
      if (!product) return reply.code(404).send({ error: 'produto-nao-encontrado' });
      return { product };
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.delete('/admin/store/products/:id', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!UUID.test(id)) return reply.code(404).send({ error: 'produto-nao-encontrado' });
    const r = await withActor(req.userId!, (db) => deleteCustomProduct(db, id));
    if (r === 'not-found') return reply.code(404).send({ error: 'produto-nao-encontrado' });
    if (r === 'has-orders') return reply.code(409).send({ error: 'produto-com-pedidos' });
    return reply.code(204).send();
  });

  // ------------------------------------- link único por cliente (conjunto)

  app.post('/admin/store/client-links', adminOnly, async (req, reply) => {
    const parsed = clientLinkSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'dados-invalidos' });
    try {
      const link = await withActor(req.userId!, (db) =>
        getOrCreateClientLink(db, parsed.data.clientId, parsed.data.slugs));
      return reply.code(201).send({ id: link.id, token: link.token, slugs: link.slugs });
    } catch (err) {
      if ((err as { code?: string }).code === '23503') return reply.code(404).send({ error: 'cliente-nao-encontrado' });
      throw err;
    }
  });

  app.post('/admin/store/client-links/:id/rotate', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!UUID.test(id)) return reply.code(404).send({ error: 'link-nao-encontrado' });
    const link = await withActor(req.userId!, (db) => rotateClientLink(db, id));
    if (!link) return reply.code(404).send({ error: 'link-nao-encontrado' });
    return { id: link.id, token: link.token, slugs: link.slugs };
  });

  app.delete('/admin/store/client-links/:id', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!UUID.test(id)) return reply.code(404).send({ error: 'link-nao-encontrado' });
    if (!(await withActor(req.userId!, (db) => revokeClientLink(db, id)))) {
      return reply.code(404).send({ error: 'link-nao-encontrado' });
    }
    return reply.code(204).send();
  });
}
