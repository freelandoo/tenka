import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify, { type FastifyRequest } from 'fastify';
import { PGlite, type Extension } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ db: null as unknown as PGlite }));
vi.mock('../db/pool', () => {
  const db = { query: async (sql: string, args?: unknown[]) => {
    const result = await state.db.query(sql, args);
    return { ...result, rowCount: result.affectedRows ?? result.rows.length };
  } };
  return { getPool: () => db,
    withActor: async (_actor: unknown, fn: (client: typeof db) => Promise<unknown>) => fn(db) };
});
vi.mock('../auth/middleware', () => ({ adminOnly: {} }));

import { collectionRoutes } from './routes';
import { bucketOf, emailFor, groupByMonth, messageFor, stageOf, whatsappNumber } from './messages';
import { notificationChanges } from '../finance/asaasNotifications';

describe('régua de cobrança', () => {
  it('etapas: 7 dias antes, véspera, dia, 1 dia de atraso e depois uma por semana', () => {
    expect([7, 3, 1, 0, -1, -6, -7, -13, -14].map(stageOf))
      .toEqual(['d7', 'd7', 'd1', 'd0', 'late1', 'late1', 'late7', 'late7', 'late14']);
  });

  it('mais de 7 dias: aparece no mês como aviso antecipado, sem gastar o lembrete de 7 dias', () => {
    expect([8, 25].map(stageOf)).toEqual(['early', 'early']);
    expect([8, 7, -1].map(bucketOf)).toEqual(['mes', 'semana', 'atrasado']);
  });

  it('e-mail: assunto com mês e total; corpo igual ao WhatsApp sem negrito e com assinatura', () => {
    const items = [{ description: 'Mensalidade · Site', amountCents: 30000, dueDate: '2026-12-20', period: '2026-12', url: 'https://t/pagar/a' }];
    const mail = emailFor('Ana Souza', items, '2026-12-02');
    expect(mail.subject).toBe('Lembrete de pagamento · Dezembro/2026 · R$ 300,00');
    expect(mail.body).not.toContain('*');
    expect(mail.body).toContain('Para pagar, é só abrir o link: https://t/pagar/a');
    expect(mail.body.endsWith('Atenciosamente,\nEquipe Tenka')).toBe(true);
  });

  it('já pago marcado no link: valor do projeto, entrada paga e quanto falta', () => {
    const url = 'https://tenka.test/pagar/abc';
    const text = messageFor('Rodrigo Machado', [
      { description: 'Restante · MFE Refrigeração', amountCents: 34000, dueDate: '2026-12-02', period: '2026-12', url, kind: 'project', project: 'MFE Refrigeração' },
      { description: 'Hospedagem · MFE Refrigeração', amountCents: 6000, dueDate: '2026-12-10', period: '2026-12', url, kind: 'monthly', project: 'MFE Refrigeração' },
    ], '2026-12-02', [{ url, project: 'MFE Refrigeração', label: 'Entrada', amountCents: 6000, paidOn: '2026-11-23' }]);
    expect(text).toContain(['*MFE Refrigeração* — valor do projeto: R$ 400,00', '✓ Entrada já paga em 23/11: R$ 60,00',
      'Falta do projeto: R$ 340,00', 'Total desta cobrança: R$ 400,00'].join('\n'));
  });

  it('link com etapa parcelável: a mensagem já traz o projeto em 6x + mensalidade por mês e o depois', () => {
    const url = 'https://tenka.test/pagar/abc';
    const text = messageFor('Rodrigo Machado', [
      { description: 'Restante · MFE Refrigeração', amountCents: 34000, dueDate: '2026-12-02', period: '2026-12', url, splitMax: 6, kind: 'project' },
      { description: 'Hospedagem · MFE Refrigeração', amountCents: 6000, dueDate: '2026-12-10', period: '2026-12', url, kind: 'monthly' },
    ], '2026-12-02');
    expect(text).toContain('Total: R$ 400,00');
    expect(text).toContain('Se preferir parcelar: o projeto (R$ 340,00) em 6x de R$ 56,66 + a mensalidade de R$ 60,00 = R$ 116,66 por mês.');
    expect(text).toContain('Depois das 6 parcelas, fica só a mensalidade: R$ 60,00 por mês.');
    expect(text).toContain('Pix à vista, Pix parcelado ou cartão de crédito (em até 6x)');
  });

  it('texto fixo por etapa, agrupado por mês, com um link só no fim quando todos usam o mesmo', () => {
    const items = [
      { description: 'Mensalidade · Site', amountCents: 10000, dueDate: '2026-12-01', period: '2026-12', url: 'https://t/pagar/a' },
      { description: 'Domínio · Site', amountCents: 8000, dueDate: '2026-12-01', period: '2026-12', url: 'https://t/pagar/a' },
    ];
    expect(messageFor('Ana Souza', items, '2026-12-01')).toBe(['Olá, Ana! Tudo bem?', 'Hoje é o dia do pagamento:',
      '*Dezembro/2026* — vence em 01/12',
      '• Mensalidade · Site — R$ 100,00', '• Domínio · Site — R$ 80,00', 'Total: R$ 180,00',
      'Para pagar, é só abrir o link: https://t/pagar/a',
      'Lá você vê cada cobrança com o valor e escolhe como prefere pagar: Pix ou cartão de crédito (em até 6x).'].join('\n'));
    expect(messageFor('Ana', items, '2026-11-30')).toContain('Amanhã é o dia do pagamento:');
    expect(messageFor('Ana', items, '2026-11-24')).toContain('lembrar do pagamento que está chegando');
    const late = messageFor('Ana', items, '2026-12-08');
    expect(late).toContain('Consta pagamento em atraso há 7 dias');
    expect(late).toContain('*Dezembro/2026* — venceu em 01/12');
    expect(late).toContain('Se já pagou');
  });

  it('atraso de meses diferentes vira um bloco por mês, do mais antigo ao mais novo', () => {
    const months = groupByMonth([
      { description: 'Mensalidade · Site', amountCents: 10000, dueDate: '2026-10-10', period: '2026-10', url: null },
      { description: 'Mensalidade · Site', amountCents: 10000, dueDate: '2026-09-10', period: '2026-09', url: null },
    ]);
    expect(months.map((m) => [m.label, m.dueDate])).toEqual([['Setembro/2026', '2026-09-10'], ['Outubro/2026', '2026-10-10']]);
  });

  it('número do WhatsApp com 55 e só recibo ligado no Asaas', () => {
    expect(whatsappNumber('(11) 98888-7777')).toBe('5511988887777');
    expect(whatsappNumber('')).toBeNull();
    const base = { customer: 'c', emailEnabledForCustomer: true, smsEnabledForCustomer: true,
      phoneCallEnabledForCustomer: false, whatsappEnabledForCustomer: false };
    const changes = notificationChanges([
      { ...base, id: '1', event: 'PAYMENT_CREATED', enabled: true },
      { ...base, id: '2', event: 'PAYMENT_RECEIVED', enabled: true },
      { ...base, id: '3', event: 'PAYMENT_OVERDUE', enabled: false },
      { ...base, id: '4', event: 'PAYMENT_DUEDATE_WARNING', enabled: true },
    ]);
    expect(changes.map((c) => [c.id, c.enabled])).toEqual([['1', false], ['4', false]]);
  });
});

describe('Atendimento → Cobranças', () => {
  let app: ReturnType<typeof Fastify>;
  let clientId: string;
  let today: string;

  beforeAll(async () => {
    // @ts-ignore -- export map of PGlite is available at runtime.
    const { pgcrypto } = (await import('@electric-sql/pglite/contrib/pgcrypto')) as { pgcrypto: Extension };
    state.db = new PGlite({ extensions: { pgcrypto }, parsers: { 20: (v: string) => Number(v), 1082: (v: string) => v } });
    const dir = resolve(__dirname, '../../migrations');
    for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) {
      await state.db.exec(readFileSync(resolve(dir, file), 'utf8'));
    }
    const admin = await state.db.query<{ id: string }>(`insert into users (email, password_hash) values ('c@example.com', null) returning id`);
    app = Fastify();
    app.addHook('preHandler', async (req: FastifyRequest) => { req.userId = admin.rows[0]!.id; });
    await app.register(collectionRoutes);
    today = (await state.db.query<{ t: string }>("select timezone('America/Sao_Paulo', now())::date::text as t")).rows[0]!.t;
    const client = await state.db.query<{ id: string }>(
      `insert into clients(name, cpf_cnpj, phone) values ('Bruna Lima', '52998224725', '11988887777') returning id`);
    clientId = client.rows[0]!.id;
    const project = await state.db.query<{ id: string }>(
      `insert into projects(name,due_date,client_id,value_cents) values ('Loja','2099-01-01',$1,1000) returning id`, [clientId]);
    // Etapa vencida há 1 dia sem link; outra que vence em 40 dias (fora do mês) fica fora.
    await state.db.query(`insert into project_payments (project_id, name, amount_cents, due_date, status, position)
      values ($1, 'Entrada', 50000, $2::date - 1, 'pending', 0), ($1, 'Final', 50000, $2::date + 40, 'pending', 1)`,
    [project.rows[0]!.id, today]);
  }, 60_000);

  afterAll(async () => { await app.close(); await state.db.close(); });

  it('lista o cliente em atrasados, com a mensagem pronta, e some ao marcar enviado', async () => {
    const res = await app.inject({ method: 'GET', url: '/admin/collections' });
    expect(res.statusCode, res.body).toBe(200);
    const [entry] = res.json().items;
    expect(entry).toMatchObject({ clientId, bucket: 'atrasado', days: -1, stage: 'late1', sentAt: null,
      needsLink: true, whatsapp: '5511988887777', totalCents: 50000 });
    expect(entry.items).toHaveLength(1);
    expect(entry.message).toContain('Consta pagamento em atraso há 1 dia');
    expect(entry.months).toHaveLength(1);

    const sent = await app.inject({ method: 'POST', url: '/admin/collections/sent',
      payload: { clientId, dueDate: entry.dueDate, stage: entry.stage } });
    expect(sent.statusCode, sent.body).toBe(200);
    const after = (await app.inject({ method: 'GET', url: '/admin/collections' })).json().items[0];
    expect(after.sentAt).not.toBeNull();
  });

  it('abrir no WhatsApp: confirma sozinho quando o Evolution recebe a mensagem que saiu; "Não enviei" desfaz', async () => {
    // Próxima etapa (outro vencimento) para não colidir com o marcado acima.
    const project = await state.db.query<{ id: string }>('select id from projects where client_id = $1', [clientId]);
    await state.db.query(`insert into project_payments (project_id, name, amount_cents, due_date, status, position)
      values ($1, 'Parcela', 30000, $2::date - 3, 'pending', 2)`, [project.rows[0]!.id, today]);
    const entry = (await app.inject({ method: 'GET', url: '/admin/collections' })).json().items[0];
    expect(entry.sentAt).toBeNull();
    const key = { clientId, dueDate: entry.dueDate, stage: entry.stage };

    await app.inject({ method: 'POST', url: '/admin/collections/opened', payload: { ...key, open: false } });
    await app.inject({ method: 'POST', url: '/admin/collections/opened', payload: key });
    let after = (await app.inject({ method: 'GET', url: '/admin/collections' })).json().items[0];
    expect(after.openedAt).not.toBeNull();
    expect(after.sentAt).toBeNull();

    const instance = await state.db.query<{ id: string }>(`insert into wa_instances (evolution_instance) values ('tenka') returning id`);
    const conversation = await state.db.query<{ id: string }>(`insert into wa_conversations (instance_id, remote_jid, phone)
      values ($1, '5511988887777@s.whatsapp.net', '5511988887777') returning id`, [instance.rows[0]!.id]);
    await state.db.query(`insert into wa_messages (conversation_id, direction, author, body, sent_at)
      values ($1, 'out', 'agent', 'Olá, Bruna!', now() + interval '1 second')`, [conversation.rows[0]!.id]);
    after = (await app.inject({ method: 'GET', url: '/admin/collections' })).json().items[0];
    expect(after).toMatchObject({ sentVia: 'whatsapp', openedAt: null });
    expect(after.sentAt).not.toBeNull();
  });

  it('mensagem nossa no grupo vinculado ao projeto do cliente também confirma o envio', async () => {
    const project = await state.db.query<{ id: string }>('select id from projects where client_id = $1', [clientId]);
    await state.db.query(`insert into project_payments (project_id, name, amount_cents, due_date, status, position)
      values ($1, 'Saldo', 20000, $2::date - 2, 'pending', 3)`, [project.rows[0]!.id, today]);
    const entry = (await app.inject({ method: 'GET', url: '/admin/collections' })).json().items[0];
    await app.inject({ method: 'POST', url: '/admin/collections/opened',
      payload: { clientId, dueDate: entry.dueDate, stage: entry.stage } });
    const instance = await state.db.query<{ id: string }>('select id from wa_instances limit 1');
    const group = await state.db.query<{ id: string }>(`insert into wa_conversations (instance_id, remote_jid, is_group, push_name, project_id)
      values ($1, '120363000000000001@g.us', true, 'Bruna x Tenka', $2) returning id`, [instance.rows[0]!.id, project.rows[0]!.id]);
    await state.db.query(`insert into wa_messages (conversation_id, direction, author, body, sent_at)
      values ($1, 'out', 'agent', 'Olá, Bruna!', now() + interval '1 second')`, [group.rows[0]!.id]);
    const after = (await app.inject({ method: 'GET', url: '/admin/collections' })).json().items[0];
    expect(after).toMatchObject({ dueDate: entry.dueDate, sentVia: 'whatsapp', openedAt: null });
  });

  it('gera o link para os itens sem link e a mensagem passa a levá-lo', async () => {
    const res = await app.inject({ method: 'POST', url: `/admin/collections/${clientId}/link` });
    expect(res.statusCode, res.body).toBe(200);
    const entry = (await app.inject({ method: 'GET', url: '/admin/collections' })).json().items[0];
    expect(entry.needsLink).toBe(false);
    expect(entry.message).toContain(`Para pagar, é só abrir o link: ${res.json().url}`);
  });

  it('montar cobrança: tudo que entrou no link vai na mensagem, mesmo vencendo mais adiante ou sem data', async () => {
    const client = await state.db.query<{ id: string }>(
      `insert into clients(name, cpf_cnpj, phone) values ('Rafael Henrique', '52998224725', '11977776666') returning id`);
    const project = await state.db.query<{ id: string }>(
      `insert into projects(name,due_date,client_id,value_cents) values ('RH climatização','2099-01-01',$1,1000) returning id`,
    [client.rows[0]!.id]);
    await state.db.query(`insert into project_payments (project_id, name, amount_cents, due_date, status, position)
      values ($1, 'Etapa 1', 30000, $2::date + 2, 'pending', 0), ($1, 'Etapa 2', 40000, $2::date + 60, 'pending', 1),
             ($1, 'Ajuste', 5000, null, 'pending', 2)`, [project.rows[0]!.id, today]);
    const ids = await state.db.query<{ id: string }>('select id from project_payments where project_id = $1', [project.rows[0]!.id]);
    const { createClientLink } = await import('../finance/clientLinks');
    const link = await createClientLink({ query: (sql: string, args?: unknown[]) => state.db.query(sql, args) } as never,
      client.rows[0]!.id, ids.rows.map((r) => `pp:${r.id}`), null);
    const entry = (await app.inject({ method: 'GET', url: '/admin/collections' })).json().items
      .find((e: { clientId: string }) => e.clientId === client.rows[0]!.id);
    expect(entry.items).toHaveLength(3);
    expect(entry).toMatchObject({ totalCents: 75000, needsLink: false });
    expect(entry.message).toContain('• Etapa 2 · RH climatização — R$ 400,00');
    expect(entry.message).toContain('Total: R$ 750,00');
    expect(entry.message).toContain(`Para pagar, é só abrir o link: https://`);
    expect(entry.message).toContain(`/pagar/${link.token}`);
    expect(entry.message.split('/pagar/')).toHaveLength(2);
    // Etapa sem vencimento vence com a primeira data do link (não "hoje").
    const firstDue = new Date(Date.parse(today) + 2 * 86_400_000).toISOString().slice(0, 10);
    expect(entry.items.find((i: { description: string }) => i.description.startsWith('Ajuste')).dueDate).toBe(firstDue);
    // Etapas que ainda podem ser parceladas no link: a mensagem já traz a conta.
    expect(entry.message).toContain('Se preferir, o projeto (R$ 750,00) pode ser dividido em até 6x de R$ 125,00.');
  });

  it('histórico do cliente: cobranças por vencimento, canal, ordem e pagamento', async () => {
    await state.db.query(`update project_payments set status = 'paid' where name = 'Parcela'`);
    const res = await app.inject({ method: 'GET', url: `/admin/collections/${clientId}/history` });
    expect(res.statusCode, res.body).toBe(200);
    const history = res.json();
    expect(history.clientName).toBe('Bruna Lima');
    expect(history.summary).toMatchObject({ sent: 2, whatsapp: 1, manual: 1, awaiting: 0 });
    expect(history.dues.map((d: { dueDate: string; paid: boolean; totalCents: number; sends: unknown[] }) =>
      [d.paid, d.totalCents, d.sends.length])).toEqual([
      [false, 50000, 1], [true, 30000, 1],
    ]);
    expect(history.dues[0].sends[0]).toMatchObject({ order: 1, stage: 'late1', via: 'manual' });
    expect(history.dues[1].sends[0]).toMatchObject({ order: 1, via: 'whatsapp' });

    const missing = await app.inject({ method: 'GET', url: '/admin/collections/00000000-0000-4000-8000-000000000000/history' });
    expect(missing.statusCode).toBe(404);
  });

  it('nota fiscal: só PDF, fica na cobrança atual, no histórico e baixa de volta', async () => {
    const entry = (await app.inject({ method: 'GET', url: '/admin/collections' })).json().items[0];
    expect(entry).toMatchObject({ requiresInvoice: false, invoiceCount: 0 });
    const key = { clientId, dueDate: entry.dueDate, stage: entry.stage };

    const notPdf = await app.inject({ method: 'POST', url: '/admin/collections/invoices',
      payload: { ...key, fileName: 'nota.png', contentBase64: Buffer.from('PNG...').toString('base64') } });
    expect(notPdf.statusCode).toBe(400);

    const pdf = Buffer.from('%PDF-1.4 nota fiscal de teste');
    const saved = await app.inject({ method: 'POST', url: '/admin/collections/invoices',
      payload: { ...key, number: 'NF 123', fileName: 'nf-123.pdf', contentBase64: pdf.toString('base64') } });
    expect(saved.statusCode, saved.body).toBe(200);

    const required = await app.inject({ method: 'PUT', url: `/admin/collections/${clientId}/requires-invoice`,
      payload: { requires: true } });
    expect(required.statusCode).toBe(200);
    const after = (await app.inject({ method: 'GET', url: '/admin/collections' })).json().items[0];
    expect(after).toMatchObject({ requiresInvoice: true, invoiceCount: 1 });

    const history = (await app.inject({ method: 'GET', url: `/admin/collections/${clientId}/history` })).json();
    const due = history.dues.find((d: { dueDate: string }) => d.dueDate === entry.dueDate);
    expect(due.invoices).toEqual([expect.objectContaining({ stage: entry.stage, number: 'NF 123', fileName: 'nf-123.pdf' })]);

    const download = (await app.inject({ method: 'GET', url: `/admin/collections/invoices/${due.invoices[0].id}` })).json();
    expect(download.fileName).toBe('nf-123.pdf');
    expect(Buffer.from(download.contentBase64, 'base64').toString()).toBe(pdf.toString());
  });

  it('mês inteiro na lista e cobrança marcada como enviada por e-mail', async () => {
    const other = await state.db.query<{ id: string }>(
      `insert into clients(name, cpf_cnpj, phone, email) values ('Carlos Dias', '11144477735', '11977776666', 'carlos@example.com') returning id`);
    const project = await state.db.query<{ id: string }>(
      `insert into projects(name,due_date,client_id,value_cents) values ('App','2099-01-01',$1,1000) returning id`, [other.rows[0]!.id]);
    // Último dia do mês corrente: sempre entra (pelos 7 dias ou pelo mês).
    await state.db.query(`insert into project_payments (project_id, name, amount_cents, due_date, status, position)
      values ($1, 'Parcela', 40000, (date_trunc('month', $2::date) + interval '1 month - 1 day')::date, 'pending', 0)`,
    [project.rows[0]!.id, today]);
    const entry = (await app.inject({ method: 'GET', url: '/admin/collections' })).json().items
      .find((e: { clientName: string }) => e.clientName === 'Carlos Dias');
    expect(entry).toMatchObject({ email: 'carlos@example.com', totalCents: 40000 });
    expect(entry.emailSubject).toContain('R$ 400,00');
    expect(entry.emailBody).toContain('Olá, Carlos!');

    const sent = await app.inject({ method: 'POST', url: '/admin/collections/sent',
      payload: { clientId: entry.clientId, dueDate: entry.dueDate, stage: entry.stage, via: 'email' } });
    expect(sent.statusCode, sent.body).toBe(200);
    const history = (await app.inject({ method: 'GET', url: `/admin/collections/${entry.clientId}/history` })).json();
    expect(history.summary).toMatchObject({ sent: 1, email: 1 });
    expect(history.dues[0].sends[0].via).toBe('email');
  });
});
