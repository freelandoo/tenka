import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { adminOnly } from '../auth/middleware';
import { getPool, withActor } from '../db/pool';
import { ensureConversation } from '../whatsapp/repo';
import { listGroups } from '../whatsapp/evolution';
import { requireConnectedInstance } from '../whatsapp/outbound';
import { reminderDefinitionBaseSchema, reminderSections } from './contracts';
import { collectReminderSnapshot, localDate, renderReminderPreview } from './preview';

const previewSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  timeZone: z.string().max(100).refine((value) => {
    try { new Intl.DateTimeFormat('pt-BR', { timeZone: value }); return true; }
    catch { return false; }
  }).default('America/Sao_Paulo'),
  sectionKeys: z.array(z.enum(reminderSections)).min(1)
    .refine((keys) => new Set(keys).size === keys.length),
});

const configurationSchema = reminderDefinitionBaseSchema.omit({
  targetConversationId: true, enabled: true,
}).extend({ targetGroupJid: z.string().regex(/^[^@\s]+@g\.us$/).nullable() })
  .superRefine((value, ctx) => {
    if (value.cadence === 'weekly' && value.weekdays.length !== 1) {
      ctx.addIssue({ code: 'custom', path: ['weekdays'], message: 'Resumo semanal precisa de um dia.' });
    }
  });

interface ReminderRow {
  id: string;
  name: string;
  cadence: 'daily' | 'weekly';
  weekdays: number[];
  local_time: string;
  time_zone: string;
  section_keys: string[];
  target_conversation_id: string | null;
  target_group_jid: string | null;
  target_group_name: string | null;
  enabled: boolean;
}

const reminderSelect = `select r.id, r.name, r.cadence, r.weekdays, r.local_time,
  r.time_zone, r.section_keys, r.target_conversation_id, r.enabled,
  c.remote_jid as target_group_jid, c.push_name as target_group_name
  from public.internal_reminders r
  left join public.wa_conversations c on c.id = r.target_conversation_id`;

function toApi(row: ReminderRow) {
  return {
    id: row.id, name: row.name, cadence: row.cadence, weekdays: row.weekdays,
    localTime: row.local_time.slice(0, 5), timeZone: row.time_zone,
    sectionKeys: row.section_keys, targetGroupJid: row.target_group_jid,
    targetGroupName: row.target_group_name, enabled: row.enabled,
  };
}

async function resolveGroup(jid: string): Promise<{ instanceId: string; subject: string }> {
  const { cfg, instance } = await requireConnectedInstance();
  const group = (await listGroups(cfg, instance.evolution_instance)).find((item) => item.jid === jid);
  if (!group) throw new Error('grupo-indisponivel');
  return { instanceId: instance.id, subject: group.subject };
}

export async function reminderRoutes(app: FastifyInstance): Promise<void> {
  app.get('/internal-reminders', adminOnly, async () => {
    const { rows } = await getPool().query<ReminderRow>(`${reminderSelect} order by r.created_at, r.id`);
    return { reminders: rows.map(toApi) };
  });

  app.post('/internal-reminders', adminOnly, async (req, reply) => {
    const parsed = configurationSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const input = parsed.data;
    try {
      const group = input.targetGroupJid ? await resolveGroup(input.targetGroupJid) : null;
      const id = await withActor(req.userId!, async (db) => {
        const conversation = group ? await ensureConversation(db, {
          instanceId: group.instanceId, remoteJid: input.targetGroupJid!, pushName: group.subject,
        }) : null;
        if (conversation) await db.query('update public.wa_conversations set push_name = $2 where id = $1', [conversation.id, group!.subject]);
        const { rows } = await db.query<{ id: string }>(
          `insert into public.internal_reminders
            (name, cadence, weekdays, local_time, time_zone, section_keys,
             target_conversation_id, created_by, updated_by)
           values ($1,$2,$3::smallint[],$4::time,$5,$6::text[],$7,$8,$8) returning id`,
          [input.name, input.cadence, input.weekdays, input.localTime,
            input.timeZone, input.sectionKeys, conversation?.id ?? null, req.userId],
        );
        return rows[0]!.id;
      });
      return reply.code(201).send({ id });
    } catch (err) {
      if (err instanceof Error && err.message === 'grupo-indisponivel') return reply.code(409).send({ error: err.message });
      req.log.error({ err }, 'lembretes.criar.falha');
      return reply.code(503).send({ error: 'reminder-unavailable' });
    }
  });

  app.put('/internal-reminders/:id', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!z.string().uuid().safeParse(id).success) return reply.code(400).send({ error: 'invalid-id' });
    const parsed = configurationSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const input = parsed.data;
    try {
      const current = await getPool().query<ReminderRow>(`${reminderSelect} where r.id = $1`, [id]);
      const existing = current.rows[0];
      if (!existing) return reply.code(404).send({ error: 'reminder-not-found' });
      const sameGroup = input.targetGroupJid === existing.target_group_jid;
      const group = input.targetGroupJid && !sameGroup ? await resolveGroup(input.targetGroupJid) : null;
      await withActor(req.userId!, async (db) => {
        const conversation = group ? await ensureConversation(db, {
          instanceId: group.instanceId, remoteJid: input.targetGroupJid!, pushName: group.subject,
        }) : null;
        if (conversation) await db.query('update public.wa_conversations set push_name = $2 where id = $1', [conversation.id, group!.subject]);
        await db.query(
          `update public.internal_reminders set name=$2, cadence=$3, weekdays=$4::smallint[],
            local_time=$5::time, time_zone=$6, section_keys=$7::text[],
            target_conversation_id=$8, updated_by=$9 where id=$1`,
          [id, input.name, input.cadence, input.weekdays, input.localTime,
            input.timeZone, input.sectionKeys,
            sameGroup ? existing.target_conversation_id : conversation?.id ?? null, req.userId],
        );
      });
      return reply.send({ ok: true });
    } catch (err) {
      if (err instanceof Error && err.message === 'grupo-indisponivel') return reply.code(409).send({ error: err.message });
      req.log.error({ err }, 'lembretes.editar.falha');
      return reply.code(503).send({ error: 'reminder-unavailable' });
    }
  });

  app.post('/internal-reminders/:id/duplicate', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!z.string().uuid().safeParse(id).success) return reply.code(400).send({ error: 'invalid-id' });
    const { rows } = await getPool().query<{ id: string }>(
      `insert into public.internal_reminders
        (name, cadence, weekdays, local_time, time_zone, section_keys,
         target_conversation_id, created_by, updated_by)
       select left(name || ' (cópia)', 120), cadence, weekdays, local_time, time_zone,
              section_keys, target_conversation_id, $2, $2
         from public.internal_reminders where id = $1 returning id`, [id, req.userId]);
    if (!rows[0]) return reply.code(404).send({ error: 'reminder-not-found' });
    return reply.code(201).send({ id: rows[0].id });
  });

  app.post('/internal-reminders/:id/pause', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!z.string().uuid().safeParse(id).success) return reply.code(400).send({ error: 'invalid-id' });
    const { rows } = await getPool().query<{ id: string }>(
      `update public.internal_reminders set enabled = false, updated_by = $2 where id = $1 returning id`, [id, req.userId]);
    if (!rows[0]) return reply.code(404).send({ error: 'reminder-not-found' });
    return reply.send({ ok: true });
  });

  app.post('/internal-reminders/preview', adminOnly, async (req, reply) => {
    const parsed = previewSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const { timeZone, sectionKeys } = parsed.data;
    const date = parsed.data.date ?? localDate(new Date(), timeZone);
    const parsedDate = new Date(`${date}T00:00:00Z`);
    if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
      return reply.code(400).send({ error: 'invalid-date' });
    }
    try {
      const snapshot = await collectReminderSnapshot(getPool(), date, timeZone, sectionKeys);
      return reply.send({ snapshot, text: renderReminderPreview(snapshot) });
    } catch (err) {
      req.log.error({ err }, 'lembretes.preview.falha');
      return reply.code(503).send({ error: 'preview-unavailable' });
    }
  });
}
