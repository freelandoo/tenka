import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { staffOnly } from '../auth/middleware';
import { getPool, withActor } from '../db/pool';
import { env } from '../env';
import { localDate } from '../reminders/preview';
import { sendPersonalText } from '../whatsapp/outbound';
import { collectPersonalDigest, renderPersonalDigest } from './digest';
import { normalizeBrazilianPhone, REPORT_TIME_ZONE } from './schedule';

interface SettingsRow {
  phone: string | null;
  verified_at: Date | string | null;
  verification_hash: string | null;
  verification_expires_at: Date | string | null;
  verification_sent_at: Date | string | null;
  verification_attempts: number;
  enabled: boolean;
  local_times: string[];
  last_test_at: Date | string | null;
}

const defaultTimes = ['08:00'];
const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const settingsSchema = z.object({
  phone: z.string().trim().max(32),
  enabled: z.boolean(),
  localTimes: z.array(timeSchema).min(1).max(3).refine((times) => new Set(times).size === times.length),
});

function toApi(row?: SettingsRow) {
  return {
    phone: row?.phone ? `+${row.phone}` : '',
    verified: Boolean(row?.verified_at),
    enabled: row?.enabled ?? false,
    localTimes: row?.local_times?.map((time) => time.slice(0, 5)) ?? defaultTimes,
    timeZone: REPORT_TIME_ZONE,
  };
}

function codeHash(userId: string, phone: string, code: string): string {
  return createHmac('sha256', env.jwtSecret).update(`personal-report:${userId}:${phone}:${code}`).digest('hex');
}

export async function personalReportRoutes(app: FastifyInstance): Promise<void> {
  app.get('/personal-reports/me', staffOnly, async (req) => {
    const { rows } = await getPool().query<SettingsRow>(
      'select * from public.personal_report_settings where user_id = $1', [req.userId]);
    return toApi(rows[0]);
  });

  app.put('/personal-reports/me', staffOnly, async (req, reply) => {
    const parsed = settingsSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const { phone: rawPhone, enabled, localTimes } = parsed.data;
    const phone = rawPhone ? normalizeBrazilianPhone(rawPhone) : null;
    if (rawPhone && !phone) return reply.code(400).send({ error: 'invalid-phone' });
    const result = await withActor(req.userId!, async (db) => {
      const { rows } = await db.query<SettingsRow>(
        'select * from public.personal_report_settings where user_id = $1 for update', [req.userId]);
      const current = rows[0];
      const verified = current?.phone === phone && Boolean(current.verified_at);
      if (enabled && (!phone || !verified)) return { error: 'phone-unverified' } as const;
      const { rows: saved } = await db.query<SettingsRow>(
        `insert into public.personal_report_settings
          (user_id, phone, enabled, local_times, verified_at, effective_at)
         values ($1,$2,$3,$4::time[],$5,$6)
         on conflict (user_id) do update set
           phone = excluded.phone, enabled = excluded.enabled,
           local_times = excluded.local_times,
           verified_at = case when personal_report_settings.phone = excluded.phone
             then personal_report_settings.verified_at else null end,
           verification_hash = case when personal_report_settings.phone = excluded.phone
             then personal_report_settings.verification_hash else null end,
           verification_expires_at = case when personal_report_settings.phone = excluded.phone
             then personal_report_settings.verification_expires_at else null end,
           verification_sent_at = personal_report_settings.verification_sent_at,
           verification_attempts = case when personal_report_settings.phone = excluded.phone
             then personal_report_settings.verification_attempts else 0 end,
           effective_at = excluded.effective_at, updated_at = now()
         returning *`,
        [req.userId, phone, enabled, localTimes.sort(), verified ? current!.verified_at : null,
          enabled ? new Date() : null]);
      return { settings: toApi(saved[0]) } as const;
    });
    return 'error' in result ? reply.code(409).send(result) : reply.send(result.settings);
  });

  app.post('/personal-reports/me/verification', staffOnly, async (req, reply) => {
    const code = String(randomInt(100000, 1000000));
    const reserved = await withActor(req.userId!, async (db) => {
      const { rows } = await db.query<SettingsRow>(
        'select * from public.personal_report_settings where user_id = $1 for update', [req.userId]);
      const current = rows[0];
      if (!current?.phone) return { error: 'phone-required' } as const;
      if (current.verified_at) return { error: 'already-verified' } as const;
      if (current.verification_sent_at
        && Date.now() - new Date(current.verification_sent_at).getTime() < 60_000) {
        return { error: 'verification-too-soon' } as const;
      }
      const hash = codeHash(req.userId!, current.phone, code);
      await db.query(
        `update public.personal_report_settings set verification_hash = $2,
           verification_expires_at = now() + interval '10 minutes',
           verification_sent_at = now(), verification_attempts = 0, updated_at = now()
         where user_id = $1`, [req.userId, hash]);
      return { phone: current.phone } as const;
    });
    if ('error' in reserved) return reply.code(409).send(reserved);
    try {
      await sendPersonalText(reserved.phone,
        `Seu código de confirmação da Tenka é *${code}*. Ele vale por 10 minutos. Não compartilhe este código.`);
      return reply.send({ ok: true });
    } catch {
      return reply.code(503).send({ error: 'whatsapp-unavailable' });
    }
  });

  app.post('/personal-reports/me/confirm', staffOnly, async (req, reply) => {
    const parsed = z.object({ code: z.string().regex(/^\d{6}$/) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid-body' });
    const result = await withActor(req.userId!, async (db) => {
      const { rows } = await db.query<SettingsRow>(
        'select * from public.personal_report_settings where user_id = $1 for update', [req.userId]);
      const current = rows[0];
      if (!current?.phone || !current.verification_hash || !current.verification_expires_at
        || new Date(current.verification_expires_at).getTime() < Date.now()
        || current.verification_attempts >= 5) return false;
      const expected = Buffer.from(current.verification_hash, 'hex');
      const actual = Buffer.from(codeHash(req.userId!, current.phone, parsed.data.code), 'hex');
      if (!timingSafeEqual(expected, actual)) {
        await db.query('update public.personal_report_settings set verification_attempts = verification_attempts + 1 where user_id = $1', [req.userId]);
        return false;
      }
      await db.query(
        `update public.personal_report_settings set verified_at = now(),
           verification_hash = null, verification_expires_at = null,
           verification_attempts = 0, updated_at = now() where user_id = $1`, [req.userId]);
      return true;
    });
    return result ? reply.send({ ok: true }) : reply.code(400).send({ error: 'invalid-or-expired-code' });
  });

  app.post('/personal-reports/me/test', staffOnly, async (req, reply) => {
    const result = await withActor(req.userId!, async (db) => {
      const { rows } = await db.query<SettingsRow>(
        'select * from public.personal_report_settings where user_id = $1 for update', [req.userId]);
      const current = rows[0];
      if (!current?.phone || !current.verified_at) return { error: 'phone-unverified' } as const;
      if (current.last_test_at && Date.now() - new Date(current.last_test_at).getTime() < 60_000) {
        return { error: 'test-too-soon' } as const;
      }
      await db.query('update public.personal_report_settings set last_test_at = now() where user_id = $1', [req.userId]);
      return { phone: current.phone } as const;
    });
    if ('error' in result) return reply.code(409).send(result);
    try {
      const now = new Date();
      const digest = await collectPersonalDigest(getPool(), req.userId!,
        localDate(now, REPORT_TIME_ZONE), req.profile!.name, now);
      await sendPersonalText(result.phone, `*TESTE — resumo pessoal*\n\n${renderPersonalDigest(digest)}`);
      return reply.send({ ok: true });
    } catch {
      return reply.code(503).send({ error: 'test-send-failed' });
    }
  });
}
