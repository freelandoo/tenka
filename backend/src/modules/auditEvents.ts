import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { adminOnly } from '../auth/middleware';
import { getPool } from '../db/pool';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});
const filtersSchema = z.object({
  from: date.optional(),
  to: date.optional(),
  area: z.enum(['loja', 'financeiro', 'atendimento', 'whatsapp', 'projetos', 'diarias', 'clientes', 'configuracoes']).optional(),
  status: z.enum(['success', 'failed', 'uncertain', 'skipped', 'pending']).optional(),
  origin: z.enum(['manual', 'system', 'integration', 'unknown']).optional(),
  suspicious: z.enum(['true']).optional(),
  q: z.string().trim().max(100).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const cursorSchema = z.object({ at: z.string().datetime({ offset: true }), id: z.string().uuid() });

export function decodeAuditCursor(cursor: string): z.infer<typeof cursorSchema> | null {
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
  } catch {
    return null;
  }
}

interface AuditRow {
  id: string;
  occurred_at: Date;
  area: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  entity_label: string;
  origin: string;
  actor_id: string | null;
  actor_name: string | null;
  responsible_id: string | null;
  responsible_name: string | null;
  status: string;
  quantity: number;
  expected_quantity: number | null;
  correlation_id: string | null;
  operation_key: string | null;
  attempt: number | null;
  error_code: string | null;
  metadata: Record<string, unknown>;
  repeat_count: number;
}

export async function auditEventRoutes(app: FastifyInstance): Promise<void> {
  app.get('/admin/audit-events', adminOnly, async (req, reply) => {
    const parsed = filtersSchema.safeParse(req.query);
    if (!parsed.success) return reply.code(400).send({ error: 'filtros-invalidos' });
    const { from, to, area, status, origin, suspicious, q, limit } = parsed.data;
    if (from && to && from > to) return reply.code(400).send({ error: 'periodo-invalido' });
    const cursor = parsed.data.cursor ? decodeAuditCursor(parsed.data.cursor) : null;
    if (parsed.data.cursor && !cursor) return reply.code(400).send({ error: 'cursor-invalido' });
    const search = q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : null;
    const { rows } = await getPool().query<AuditRow>(
      `select e.id, e.occurred_at, e.area, e.action, e.entity_type, e.entity_id,
              e.entity_label, e.origin, e.actor_id, e.actor_name, e.responsible_id,
              e.responsible_name, e.status, e.quantity, e.expected_quantity,
              e.correlation_id, e.operation_key, e.attempt, e.error_code, e.metadata,
              case when e.operation_key is null then 1 else
                (select count(distinct coalesce(other.entity_id, other.id))::int from public.audit_events other
                  where other.operation_key = e.operation_key and other.action = e.action)
              end as repeat_count
         from public.audit_events e
        where ($1::date is null or e.occurred_at >= ($1::date::timestamp at time zone 'America/Sao_Paulo'))
          and ($2::date is null or e.occurred_at < (($2::date + 1)::timestamp at time zone 'America/Sao_Paulo'))
          and ($3::text is null or e.area = $3)
          and ($4::text is null or e.status = $4)
          and ($5::text is null or e.origin = $5)
          and ($6::text is null or e.entity_label ilike $6 escape '\\'
            or e.action ilike $6 escape '\\' or e.actor_name ilike $6 escape '\\'
            or e.entity_id::text ilike $6 escape '\\'
            or e.correlation_id ilike $6 escape '\\'
            or e.operation_key ilike $6 escape '\\')
          and ($7::timestamptz is null or (e.occurred_at, e.id) < ($7::timestamptz, $8::uuid))
          and ($10::boolean is null or e.attempt > 2 or (
            e.operation_key is not null and
            (select count(distinct coalesce(other.entity_id, other.id)) from public.audit_events other
              where other.operation_key = e.operation_key and other.action = e.action) > 1))
        order by e.occurred_at desc, e.id desc
        limit $9`,
      [from ?? null, to ?? null, area ?? null, status ?? null, origin ?? null,
        search, cursor?.at ?? null, cursor?.id ?? null, limit + 1, suspicious ? true : null],
    );
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      events: page.map((row) => ({
        id: row.id, occurredAt: row.occurred_at.toISOString(), area: row.area,
        action: row.action, entityType: row.entity_type, entityId: row.entity_id,
        entityLabel: row.entity_label, origin: row.origin, actorId: row.actor_id,
        actorName: row.actor_name, responsibleId: row.responsible_id,
        responsibleName: row.responsible_name, status: row.status,
        quantity: row.quantity, expectedQuantity: row.expected_quantity,
        correlationId: row.correlation_id, operationKey: row.operation_key,
        attempt: row.attempt, errorCode: row.error_code, metadata: row.metadata,
        repeatCount: row.repeat_count, suspicious: row.repeat_count > 1 || (row.attempt ?? 0) > 2,
      })),
      nextCursor: rows.length > limit && last
        ? Buffer.from(JSON.stringify({ at: last.occurred_at.toISOString(), id: last.id })).toString('base64url')
        : null,
    };
  });
}
