import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { adminOnly } from '../auth/middleware';
import { getPool, withActor } from '../db/pool';
import { currentInstance, ensureConversation } from '../whatsapp/repo';
import { applyWebhook, listGroups } from '../whatsapp/evolution';
import { requireConnectedInstance } from '../whatsapp/outbound';
import { reminderDefinitionBaseSchema, reminderSections, sectionsFitCadence } from './contracts';
import { localDate } from './preview';
import { buildReminderReport } from './report';
import { sendTestReminder } from './worker';

const previewSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  reminderId: z.string().uuid().nullable().optional(),
  targetGroupJid: z.string().regex(/^[^@\s]+@g\.us$/).nullable().optional(),
  timeZone: z.string().max(100).refine((value) => {
    try { new Intl.DateTimeFormat('pt-BR', { timeZone: value }); return true; }
    catch { return false; }
  }).default('America/Sao_Paulo'),
  sectionKeys: z.array(z.enum(reminderSections)).min(1)
    .refine((keys) => new Set(keys).size === keys.length),
  /** Sem frequência, é semanal quando pede o crescimento semanal. */
  cadence: z.enum(['daily', 'weekly']).optional(),
});

const configurationSchema = reminderDefinitionBaseSchema.omit({
  targetConversationId: true, enabled: true,
}).extend({ targetGroupJid: z.string().regex(/^[^@\s]+@g\.us$/).nullable() })
  .superRefine((value, ctx) => {
    if (value.cadence === 'weekly' && value.weekdays.length !== 1) {
      ctx.addIssue({ code: 'custom', path: ['weekdays'], message: 'Resumo semanal precisa de um dia.' });
    }
    if (!sectionsFitCadence(value.cadence, value.sectionKeys)) {
      ctx.addIssue({ code: 'custom', path: ['sectionKeys'], message: 'Seções incompatíveis com a frequência.' });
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
            target_conversation_id=$8, updated_by=$9, enabled=false, enabled_at=null where id=$1`,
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
      `update public.internal_reminders set enabled = false, enabled_at = null,
        updated_by = $2 where id = $1 returning id`, [id, req.userId]);
    if (!rows[0]) return reply.code(404).send({ error: 'reminder-not-found' });
    return reply.send({ ok: true });
  });

  app.post('/internal-reminders/:id/activate', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!z.string().uuid().safeParse(id).success) return reply.code(400).send({ error: 'invalid-id' });
    const { rows } = await getPool().query<ReminderRow & {
      updated_version: string; target_instance_id: string | null; target_is_group: boolean | null;
    }>(
      `select r.*, r.updated_at::text as updated_version,
              c.remote_jid as target_group_jid, c.instance_id as target_instance_id,
              c.is_group as target_is_group
         from public.internal_reminders r
         left join public.wa_conversations c on c.id = r.target_conversation_id
        where r.id = $1`, [id]);
    const reminder = rows[0];
    if (!reminder) return reply.code(404).send({ error: 'reminder-not-found' });
    if (reminder.enabled) return reply.send({ ok: true });
    if (!sectionsFitCadence(reminder.cadence, reminder.section_keys)) {
      return reply.code(409).send({ error: 'invalid-configuration' });
    }
    if (!reminder.target_conversation_id || !reminder.target_is_group || !reminder.target_group_jid) {
      return reply.code(409).send({ error: 'group-required' });
    }
    try {
      const { cfg, instance } = await requireConnectedInstance();
      if (reminder.target_instance_id !== instance.id) {
        return reply.code(409).send({ error: 'group-from-other-instance' });
      }
      const group = (await listGroups(cfg, instance.evolution_instance))
        .find((item) => item.jid === reminder.target_group_jid);
      if (!group) return reply.code(409).send({ error: 'grupo-indisponivel' });
      if (reminder.section_keys.includes('sales')) await applyWebhook(cfg, instance.evolution_instance);
      const result = await withActor(req.userId!, (db) => db.query(
        `update public.internal_reminders
            set enabled = true, enabled_at = now(), updated_by = $2
          where id = $1 and updated_at::text = $3 and not enabled returning id`,
        [id, req.userId, reminder.updated_version]));
      if (!result.rows[0]) return reply.code(409).send({ error: 'reminder-changed' });
      return reply.send({ ok: true });
    } catch (err) {
      req.log.warn({ err }, 'lembretes.ativar.falha');
      return reply.code(503).send({ error: 'whatsapp-unavailable' });
    }
  });

  app.post('/internal-reminders/:id/test', adminOnly, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!z.string().uuid().safeParse(id).success) return reply.code(400).send({ error: 'invalid-id' });
    try {
      const result = await sendTestReminder(id, req.userId!);
      if ('error' in result) return reply.code(result.error === 'test-too-soon' ? 429 : 404).send(result);
      return reply.code(result.status === 'sent' ? 200 : 502).send(result);
    } catch (err) {
      req.log.error({ err }, 'lembretes.teste.falha');
      return reply.code(503).send({ error: 'test-unavailable' });
    }
  });

  app.get('/internal-reminders/history', adminOnly, async () => {
    const { rows } = await getPool().query<{
      id: string; reminder_id: string | null; reminder_name: string; kind: string; local_date: string;
      local_time: string; time_zone: string; group_name: string; status: string;
      message_text: string | null; error_code: string | null;
      claimed_at: Date; finished_at: Date | null;
    }>(
      `select id, reminder_id, reminder_name, kind, local_date::text as local_date,
              local_time, time_zone,
              group_name, status, message_text, error_code, claimed_at, finished_at
         from public.internal_reminder_deliveries
        order by claimed_at desc limit 50`);
    return { deliveries: rows.map((row) => ({
      id: row.id, reminderId: row.reminder_id, reminderName: row.reminder_name, kind: row.kind,
      date: row.local_date, time: row.local_time.slice(0, 5), timeZone: row.time_zone,
      groupName: row.group_name, status: row.status, text: row.message_text,
      errorCode: row.error_code, claimedAt: row.claimed_at, finishedAt: row.finished_at,
    })) };
  });

  app.post('/internal-reminders/preview', adminOnly, async (req, reply) => {
    const parsed = previewSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const { timeZone, sectionKeys } = parsed.data;
    const cadence = parsed.data.cadence ?? (sectionKeys.includes('weekly_growth') ? 'weekly' : 'daily');
    if (!sectionsFitCadence(cadence, sectionKeys)) return reply.code(400).send({ error: 'invalid-body' });
    const date = parsed.data.date ?? localDate(new Date(), timeZone);
    const parsedDate = new Date(`${date}T00:00:00Z`);
    if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
      return reply.code(400).send({ error: 'invalid-date' });
    }
    try {
      const db = getPool();
      const { targetGroupJid, reminderId } = parsed.data;
      const instance = targetGroupJid ? await currentInstance() : null;
      const target = instance ? (await db.query<{ id: string }>(
        'select id from public.wa_conversations where instance_id = $1 and remote_jid = $2 and is_group',
        [instance.id, targetGroupJid])).rows[0] : null;
      const report = await buildReminderReport(db, cadence, date, timeZone, sectionKeys, new Date(),
        target ? { conversationId: target.id, reminderId: reminderId ?? undefined } : undefined);
      return reply.send({ snapshot: report.snapshot, text: report.text });
    } catch (err) {
      req.log.error({ err }, 'lembretes.preview.falha');
      return reply.code(503).send({ error: 'preview-unavailable' });
    }
  });
}
