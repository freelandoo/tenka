import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { adminOnly } from '../auth/middleware';
import { getPool, withActor } from '../db/pool';

/**
 * E-mails que clientes informaram em links públicos de pagamento. Valeram só
 * para a cobrança; entram no cadastro apenas quando a equipe aprova, porque o
 * e-mail do cadastro liga comprador da Loja ao portal do cliente.
 */
export async function clientContactSuggestionRoutes(app: FastifyInstance): Promise<void> {
  app.get('/finance/contact-suggestions', adminOnly, async () => {
    const { rows } = await getPool().query(
      `select s.id, s.client_id, s.email, s.created_at, c.name as client_name
         from public.client_contact_suggestions s join public.clients c on c.id = s.client_id
        where s.resolution is null and trim(c.email) = '' order by s.created_at desc`);
    return { items: rows };
  });

  app.post('/finance/contact-suggestions/:id/:action', adminOnly, async (req, reply) => {
    const { id, action } = req.params as { id: string; action: string };
    if (!z.string().uuid().safeParse(id).success || !['save', 'discard'].includes(action)) {
      return reply.code(400).send({ error: 'dados-invalidos' });
    }
    const result = await withActor(req.userId!, async (db) => {
      const found = await db.query<{ client_id: string; email: string }>(
        `select client_id, email from public.client_contact_suggestions
          where id = $1 and resolution is null for update`, [id]);
      const suggestion = found.rows[0];
      if (!suggestion) return 'missing' as const;
      if (action === 'save') {
        const used = await db.query('select 1 from public.clients where lower(email) = $1 and id <> $2',
          [suggestion.email, suggestion.client_id]);
        if (used.rows[0]) return 'email-em-uso' as const;
        await db.query(`update public.clients set email = $2 where id = $1 and trim(email) = ''`,
          [suggestion.client_id, suggestion.email]);
      }
      await db.query(`update public.client_contact_suggestions
          set resolution = $2, resolved_by = $3, resolved_at = now() where id = $1`,
        [id, action === 'save' ? 'saved' : 'discarded', req.userId]);
      return 'ok' as const;
    });
    if (result === 'missing') return reply.code(404).send({ error: 'sugestao-inexistente' });
    if (result === 'email-em-uso') return reply.code(409).send({ error: 'email-em-uso' });
    return { done: true };
  });
}
