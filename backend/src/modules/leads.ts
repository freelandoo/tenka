/**
 * Leads do site institucional.
 *
 * `POST /leads` é a única rota pública de escrita do backend — todo o resto
 * exige JWT. Isso a torna a superfície de abuso da API, então ela tem três
 * defesas, nesta ordem de custo:
 *
 *  1. Honeypot (`website`): campo escondido no formulário. Humano nunca
 *     preenche; robô que preenche formulário por `name=` quase sempre preenche.
 *     Resposta é 201 normal — dizer "spam detectado" ensina o robô a contornar.
 *  2. Rate limit por IP, em memória.
 *  3. Zod com teto de tamanho em todo campo — é o que impede alguém de usar o
 *     formulário para gravar megabytes no Postgres.
 *
 * Deliberadamente fora: captcha (atrito em formulário que já tem cinco passos)
 * e notificação por e-mail (o WhatsApp já avisa em tempo real; o banco é a
 * rede de segurança de quando o WhatsApp falha, não o canal de aviso).
 */

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getPool } from '../db/pool';
import { adminOnly } from '../auth/middleware';
import { MEMBER_KEY_SQL, TEAM_KEYS_SQL } from '../whatsapp/memberKey';
import { sendDbError } from './dbError';

const createSchema = z.object({
  source: z.string().trim().min(1).max(40),
  division: z.string().trim().max(20).default(''),
  name: z.string().trim().min(2).max(120),
  // Vazio é aceito: o lead ainda vale pelo que foi dito, e o WhatsApp carrega
  // a identidade de quem enviou. O que não pode é um texto qualquer no lugar.
  email: z.union([z.string().trim().email().max(180), z.literal('')]).default(''),
  company: z.string().trim().max(160).default(''),
  message: z.string().trim().max(5_000).default(''),
  answers: z.record(z.unknown()).default({}),
  pagePath: z.string().trim().max(300).default(''),
  referrer: z.string().trim().max(500).default(''),
  /** Honeypot. Preenchido = robô. */
  website: z.string().max(200).optional(),
});

const STATUSES = ['novo', 'contatado', 'qualificado', 'proposta', 'venda', 'perdido', 'descartado'] as const;

const updateSchema = z.object({
  status: z.enum(STATUSES),
  valueCents: z.number().int().min(0).max(100_000_000_00).nullable().optional(),
  lossReason: z.string().trim().max(300).optional(),
});

/**
 * Pessoas que nos escreveram primeiro nos últimos 30 dias e não trouxeram
 * código do site. É "origem não identificada" — nunca contada como orgânica.
 */
const UNIDENTIFIED_SQL = `select count(*)::int as total from public.wa_conversations c
  where not c.is_group and c.first_inbound_at >= now() - interval '30 days'
    and not exists (select 1 from public.site_leads l where l.conversation_id = c.id)
    and not exists (select 1 from public.wa_messages m
      where m.conversation_id = c.id and m.direction = 'out' and m.sent_at < c.first_inbound_at)
    and not exists (select 1 from (${TEAM_KEYS_SQL}) team
      where team.member_key = ${MEMBER_KEY_SQL('c.phone')})`;

const WINDOW_MS = 10 * 60_000;
const MAX_PER_WINDOW = 5;

// ponytail: rate limit em memória, por instância. Com mais de uma réplica no
// Railway o teto efetivo é MAX_PER_WINDOW × réplicas. Se isso virar problema,
// trocar por uma contagem em Postgres (`site_leads` já tem created_at) ou Redis.
const hits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((at) => now - at < WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  // Poda grosseira: sem isso o Map cresce para sempre num processo de meses.
  if (hits.size > 5_000) {
    for (const [key, times] of hits) {
      if (times.every((at) => now - at >= WINDOW_MS)) hits.delete(key);
    }
  }
  return recent.length > MAX_PER_WINDOW;
}

function clientIp(req: FastifyRequest): string {
  // Atrás do proxy do Railway, `req.ip` é o IP do proxy. O primeiro item de
  // x-forwarded-for é o cliente. Vale só para rate limit — não é autenticação,
  // e o cabeçalho é forjável; o honeypot e os tetos do zod cobrem o resto.
  const forwarded = req.headers['x-forwarded-for'];
  const first = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0];
  return (first ?? req.ip ?? 'desconhecido').trim();
}

export async function leadRoutes(app: FastifyInstance): Promise<void> {
  app.post('/leads', async (req, reply) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'dados-invalidos' });
    }

    const lead = parsed.data;

    // Robô: responde como se tivesse dado certo e não grava nada.
    if (lead.website) {
      req.log.info({ source: lead.source }, 'lead descartado pelo honeypot');
      return reply.code(201).send({ stored: false });
    }

    if (rateLimited(clientIp(req))) {
      return reply.code(429).send({ error: 'muitas-tentativas' });
    }

    try {
      const { rows } = await getPool().query(
        `insert into public.site_leads
           (source, division, name, email, company, message, answers, page_path, referrer)
         values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)
         returning id`,
        [
          lead.source,
          lead.division,
          lead.name,
          lead.email,
          lead.company,
          lead.message,
          JSON.stringify(lead.answers),
          lead.pagePath,
          lead.referrer,
        ],
      );
      return reply.code(201).send({ stored: true, id: rows[0].id });
    } catch (err) {
      return sendDbError(err, reply);
    }
  });

  /** Contatos do site no painel. Só admin: traz telefone de conversa, como a aba Atendimento. */
  app.get('/leads', adminOnly, async (_req, reply) => {
    try {
      const [leads, unidentified] = await Promise.all([
        getPool().query(
          `select l.*, coalesce(c.phone, '') as phone, d.day as first_daily_day,
                  coalesce(
                    (select p.client_id from public.projects p where p.id = l.converted_project_id),
                    (select p.client_id from public.projects p where p.id = c.project_id),
                    (select k.id from public.clients k where l.email <> '' and lower(k.email) = lower(l.email)
                      and k.archived_at is null order by k.created_at limit 1)) as client_id
             from public.site_leads l
             left join public.wa_conversations c on c.id = l.conversation_id
             left join public.daily_tasks d on d.id = l.first_daily_id
            order by l.created_at desc
            limit 200`),
        getPool().query<{ total: number }>(UNIDENTIFIED_SQL),
      ]);
      return reply.send({ leads: leads.rows, unidentified: unidentified.rows[0]!.total });
    } catch (err) {
      return sendDbError(err, reply);
    }
  });

  app.patch('/leads/:id', adminOnly, async (req, reply) => {
    const id = z.string().uuid().safeParse((req.params as { id: string }).id);
    const parsed = updateSchema.safeParse(req.body);
    if (!id.success || !parsed.success) return reply.code(400).send({ error: 'dados-invalidos' });
    const { status, valueCents, lossReason } = parsed.data;
    try {
      // Valor só existe em venda e motivo só em perda: mudar de etapa limpa o que não vale mais.
      const { rows } = await getPool().query(
        `update public.site_leads
            set status = $2,
                value_cents = case when $2 = 'venda' then coalesce($3::bigint, value_cents) end,
                loss_reason = case when $2 = 'perdido' then coalesce($4::text, loss_reason) else '' end
          where id = $1 and converted_project_id is null returning id`,
        [id.data, status, valueCents ?? null, lossReason ?? null]);
      if (!rows[0]) return reply.code(404).send({ error: 'lead-nao-encontrado' });
      return reply.send({ ok: true });
    } catch (err) {
      return sendDbError(err, reply);
    }
  });
}
