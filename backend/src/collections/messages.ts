/**
 * Régua de cobrança (envio manual): em que etapa o cliente está e o texto fixo
 * de cada etapa. A equipe abre no WhatsApp e ajusta lá se quiser.
 */
/** `mes`: vence ainda este mês, depois dos próximos 7 dias (aparece para planejar). */
export type Bucket = 'atrasado' | 'hoje' | 'amanha' | 'semana' | 'mes';

export interface CollectionItem {
  description: string;
  amountCents: number;
  dueDate: string;
  /** Mês a que a cobrança se refere (AAAA-MM): competência da mensalidade ou mês do vencimento. */
  period: string;
  url: string | null;
  /** Etapa que o cliente ainda pode parcelar no link (até quantas vezes). */
  splitMax?: number;
  kind?: string;
  /** Projeto da cobrança (etapas e mensalidades). */
  project?: string;
}

/** Pagamento já feito que a equipe marcou no link para mostrar (ex.: sinal de entrada). */
export interface PaidBefore { url: string; project: string; label: string; amountCents: number; paidOn: string | null }

/**
 * Projeto com algo já pago marcado no link: o valor total, o que já foi pago e
 * o que falta (as etapas desta cobrança), para o cliente entender a conta.
 */
function paidLines(items: CollectionItem[], paid: PaidBefore[]): string[] {
  return [...new Set(paid.map((p) => p.project))].flatMap((project) => {
    const done = paid.filter((p) => p.project === project);
    const open = items.filter((i) => i.kind === 'project' && i.project === project).reduce((sum, i) => sum + i.amountCents, 0);
    const paidCents = done.reduce((sum, p) => sum + p.amountCents, 0);
    return [`*${project}* — valor do projeto: ${money(paidCents + open)}`,
      ...done.map((p) => `✓ ${p.label} já paga${p.paidOn ? ` em ${dayMonth(p.paidOn)}` : ''}: ${money(p.amountCents)}`),
      ...(open ? [`Falta do projeto: ${money(open)}`] : [])];
  });
}

/** Cobranças do mesmo mês e vencimento, para o cliente entender do que é cada uma. */
export interface CollectionMonth {
  period: string;
  label: string;
  dueDate: string;
  items: CollectionItem[];
}

/** Dias até o vencimento (negativo = atraso), datas AAAA-MM-DD. */
export const daysUntil = (dueDate: string, today: string) =>
  Math.round((Date.parse(dueDate) - Date.parse(today)) / 86_400_000);

export function bucketOf(days: number): Bucket {
  return days < 0 ? 'atrasado' : days === 0 ? 'hoje' : days === 1 ? 'amanha' : days <= 7 ? 'semana' : 'mes';
}

/**
 * Etapa da régua: 7 dias antes, véspera, dia, 1 dia de atraso e, a partir de
 * 7 dias de atraso, uma por semana. Marcado como enviado, o cliente só volta
 * à lista na etapa seguinte.
 */
export function stageOf(days: number): string {
  // Antes da janela de 7 dias: aviso antecipado, que não consome o lembrete d7.
  if (days > 7) return 'early';
  if (days >= 2) return 'd7';
  if (days === 1) return 'd1';
  if (days === 0) return 'd0';
  if (days > -7) return 'late1';
  return `late${Math.floor(-days / 7) * 7}`;
}

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto',
  'setembro', 'outubro', 'novembro', 'dezembro'];
export const monthLabel = (period: string) => {
  const name = MONTHS[Number(period.slice(5, 7)) - 1] ?? period;
  return `${name[0]!.toUpperCase()}${name.slice(1)}/${period.slice(0, 4)}`;
};
const money = (cents: number) =>
  (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ');
export const dayMonth = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

/** Agrupa por mês de referência e vencimento, do mais antigo ao mais novo. */
export function groupByMonth(items: CollectionItem[]): CollectionMonth[] {
  const groups = new Map<string, CollectionMonth>();
  for (const item of [...items].sort((a, b) => a.dueDate.localeCompare(b.dueDate))) {
    const key = `${item.period}|${item.dueDate}`;
    const group = groups.get(key) ?? { period: item.period, label: monthLabel(item.period), dueDate: item.dueDate, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/**
 * Fim da mensagem. Link do cliente (/pagar/): a página mostra cada cobrança e
 * as formas de pagamento já calculadas, então a mensagem só convida a abrir.
 */
function payLines(url: string, items: CollectionItem[]): string[] {
  if (!url.includes('/pagar/')) return [`Para pagar: ${url}`];
  const split = splitLines(items);
  return [...split, `Para pagar, é só abrir o link: ${url}`,
    `Lá você vê cada cobrança com o valor e escolhe como prefere pagar: ${split.length
      ? 'Pix à vista, Pix parcelado ou cartão de crédito (em até 6x)' : 'Pix ou cartão de crédito (em até 6x)'}.`];
}

/**
 * A oferta do parcelamento, com a conta feita: o projeto dividido no máximo de
 * vezes + a mensalidade = quanto fica por mês, e depois só a mensalidade.
 * Mesma divisão da página (o centavo que sobra vai na 1ª parcela).
 */
export function splitLines(items: CollectionItem[]): string[] {
  const stages = items.filter((i) => i.splitMax);
  if (!stages.length) return [];
  const times = Math.min(...stages.map((i) => i.splitMax!), 6);
  const stageCents = stages.reduce((sum, i) => sum + i.amountCents, 0);
  const part = Math.floor(stageCents / times);
  const monthly = items.filter((i) => i.kind === 'monthly').reduce((sum, i) => sum + i.amountCents, 0);
  if (!monthly) return [`Se preferir, o projeto (${money(stageCents)}) pode ser dividido em até ${times}x de ${money(part)}.`];
  return [`Se preferir parcelar: o projeto (${money(stageCents)}) em ${times}x de ${money(part)} + a mensalidade de ${money(monthly)}`
    + ` = ${money(part + monthly)} por mês.`,
  `Depois das ${times} parcelas, fica só a mensalidade: ${money(monthly)} por mês.`];
}

export function messageFor(clientName: string, items: CollectionItem[], today: string, paidBefore: PaidBefore[] = []): string {
  const months = groupByMonth(items);
  const days = daysUntil(months[0]!.dueDate, today);
  const name = clientName.trim().split(/\s+/)[0] ?? '';
  const header = days >= 2 ? 'Passando para lembrar do pagamento que está chegando:'
    : days === 1 ? 'Amanhã é o dia do pagamento:'
      : days === 0 ? 'Hoje é o dia do pagamento:'
        : `Consta pagamento em atraso há ${-days} ${days === -1 ? 'dia' : 'dias'}:`;
  const urls = [...new Set(items.map((item) => item.url).filter(Boolean))];
  // Um link para tudo vai no fim; links diferentes vão em cada item.
  const blocks = months.map((month) => [
    `*${month.label}* — ${month.dueDate < today ? 'venceu' : 'vence'} em ${dayMonth(month.dueDate)}`,
    ...month.items.map((item) => `• ${item.description} — ${money(item.amountCents)}`
      + (urls.length > 1 && item.url ? `\n  ${item.url}` : '')),
  ].join('\n'));
  const total = items.reduce((sum, item) => sum + item.amountCents, 0);
  // Já pago marcado no link: só quando a mensagem leva um link só (o desse pagamento).
  const paid = urls.length === 1 ? paidBefore.filter((p) => p.url === urls[0]) : [];
  return [
    `Olá, ${name}! Tudo bem?`,
    header,
    ...blocks,
    ...paidLines(items, paid),
    ...(items.length > 1 || paid.length ? [`${paid.length ? 'Total desta cobrança' : 'Total'}: ${money(total)}`] : []),
    ...(urls.length === 1 ? payLines(urls[0]!, items) : []),
    ...(days < 0 ? ['Se já pagou, pode desconsiderar esta mensagem.'] : []),
  ].join('\n');
}

/**
 * E-mail semi-automático: assunto e corpo para copiar no seu e-mail. Mesmo
 * conteúdo da mensagem do WhatsApp, sem a marcação de negrito.
 */
export function emailFor(clientName: string, items: CollectionItem[], today: string,
  paidBefore: PaidBefore[] = []): { subject: string; body: string } {
  const months = groupByMonth(items);
  const total = items.reduce((sum, item) => sum + item.amountCents, 0);
  const days = daysUntil(months[0]!.dueDate, today);
  const what = days < 0 ? 'Pagamento em atraso' : 'Lembrete de pagamento';
  return {
    subject: `${what} · ${months.map((m) => m.label).join(', ')} · ${money(total)}`,
    body: `${messageFor(clientName, items, today, paidBefore).replace(/\*/g, '')}\n\nAtenciosamente,\nEquipe Tenka`,
  };
}

/** Número para o wa.me: só dígitos, com 55 quando vier sem o país. */
export function whatsappNumber(phone: string | null): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return digits.length >= 12 ? digits : null;
}
