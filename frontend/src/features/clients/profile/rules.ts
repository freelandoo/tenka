import { formatCurrencyFromCents as money, formatDate } from '../../panel/format';
import { isClientDocumentMissing } from '../clientHealth';
import type { ClientOverview } from './overview';

export type Section = 'resumo' | 'trabalho' | 'financeiro' | 'conversa' | 'cadastro' | 'historico';

/** O que o botão faz: abre outra tela do painel ou outra seção da ficha. */
export type Go = { to: string; state?: unknown } | { section: Section };
export interface Step { text: string; detail?: string; tone: 'urgent' | 'attention'; label: string; go: Go }

const day = (value: string) => new Date(value).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const earliest = (values: Array<string | null | undefined>) =>
  values.filter((value): value is string => Boolean(value)).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
export const openConversation = (id: string): Go => ({ to: '/painel/atendimento?conversa=' + id });
export const openProject = (id: string): Go => ({ to: '/painel/projetos', state: { openProjectId: id } });
export const openCollection = (clientId: string): Go => ({ to: '/painel/atendimento?aba=cobrancas&cobrar=' + clientId });

/** Caminho do cliente, só com fatos gravados. `null` = ainda não aconteceu. */
export function trail(o: ClientOverview): Array<{ name: string; at: string | null }> {
  const paidOrders = o.orders.map((order) => order.paid_at);
  return [
    { name: 'Contato', at: earliest([o.client.created_at, ...o.leads.map((l) => l.created_at), ...o.conversations.map((c) => c.created_at)]) },
    { name: 'Contratou', at: earliest([...o.projects.map((p) => p.created_at), ...paidOrders]) },
    { name: 'Pagou', at: earliest([o.money.first_paid_at, ...paidOrders]) },
    { name: 'Recebeu', at: earliest([...o.projects.map((p) => p.finalized_at), ...o.reviews.map((r) => r.created_at)]) },
    { name: 'Aprovou', at: earliest(o.reviews.filter((r) => r.decision === 'approved').map((r) => r.reviewed_at)) },
  ];
}

export function chargeStatus(o: ClientOverview): string {
  if (!o.collection) return '';
  const { sentAt, lastSentAt } = o.collection;
  if (sentAt) return `Avisado em ${formatDate(day(sentAt))}`;
  return lastSentAt ? `Último aviso em ${formatDate(day(lastSentAt))}, hora de avisar de novo` : 'Ainda não avisado';
}

/** Situação do dinheiro numa frase, para o topo da ficha. */
export function moneyStatus(o: ClientOverview): { text: string; tone: 'ok' | 'urgent' | 'neutral' } {
  if (o.money.overdue_cents > 0) return { text: `${money(o.money.overdue_cents)} em atraso`, tone: 'urgent' };
  if (o.money.receivable_cents > 0) return { text: 'Em dia', tone: 'ok' };
  return o.money.received_cents > 0 ? { text: 'Nada em aberto', tone: 'ok' } : { text: 'Sem cobranças', tone: 'neutral' };
}

/** O que pede ação agora, do mais urgente ao menos. */
export function nextSteps(o: ClientOverview): Step[] {
  const steps: Step[] = [];
  const { client, followup, collection, money: m, today } = o;
  const conversation = followup?.conversationId ?? o.conversations[0]?.id;
  if (followup?.clientWaiting && conversation) {
    steps.push({ text: 'Esperando resposta', detail: 'A última mensagem é do cliente.', tone: 'urgent',
      label: 'Responder', go: openConversation(conversation) });
  }
  if (m.overdue_cents > 0) {
    steps.push({ text: `${money(m.overdue_cents)} em atraso`, tone: 'urgent',
      detail: [m.overdue_since && `Desde ${formatDate(m.overdue_since)}`, chargeStatus(o)].filter(Boolean).join(' · '),
      ...(collection ? { label: 'Ver cobrança', go: openCollection(client.id) }
        : { label: 'Ver valores', go: { section: 'financeiro' as const } }) });
  } else if (collection && !collection.sentAt && collection.days <= 7) {
    steps.push({ text: `Avisar sobre ${money(collection.totalCents)}`, detail: `Vence em ${formatDate(collection.dueDate)}`,
      tone: 'attention', label: 'Ver cobrança', go: openCollection(client.id) });
  }
  // Só a última versão de cada projeto conta; as anteriores são histórico.
  const seen = new Set<string>();
  for (const review of o.reviews) {
    if (seen.has(review.project_id)) continue;
    seen.add(review.project_id);
    if (review.decision === 'changes') steps.push({ text: `Pediu ajustes em ${review.project_name}`, tone: 'urgent',
      detail: review.feedback, label: 'Ver entrega', go: { section: 'trabalho' } });
    if (!review.decision) steps.push({ text: `${review.project_name} aguarda aprovação`, tone: 'attention',
      detail: `Versão ${review.version}, enviada em ${formatDate(day(review.created_at))}`, label: 'Ver entrega', go: { section: 'trabalho' } });
  }
  for (const project of o.projects) {
    if (project.archived_at || project.finalized_at || project.status === 'finalizado' || project.due_date >= today) continue;
    steps.push({ text: `${project.name} passou do prazo`, detail: `Entrega prevista para ${formatDate(project.due_date)}`,
      tone: 'urgent', label: 'Abrir projeto', go: openProject(project.id) });
  }
  if (followup && !followup.paused && !followup.clientWaiting) {
    if (followup.band === 'sem_conversa') steps.push({ text: 'Sem conversa ligada a este cliente', tone: 'attention',
      detail: 'Informe o telefone ou um representante.', label: 'Ver cadastro', go: { section: 'cadastro' } });
    else if (!['em_dia', 'chegando'].includes(followup.band)) steps.push({ text: 'Está na hora de dar notícia', tone: 'attention',
      detail: followup.elapsed ? `${followup.elapsed} ${followup.phase === 'producao' ? 'dias úteis' : 'dias'} sem mensagem nossa` : undefined,
      ...(conversation ? { label: 'Abrir conversa', go: openConversation(conversation) }
        : { label: 'Abrir projeto', go: openProject(followup.projectId) }) });
  }
  if (isClientDocumentMissing(client.cpf_cnpj)) steps.push({ text: 'Falta o CPF ou CNPJ', detail: 'Necessário para cobrar pelo Asaas.',
    tone: 'attention', label: 'Completar', go: { section: 'cadastro' } });
  return steps;
}

const EVERY: Record<number, string> = { 1: 'mês', 3: 'trimestre', 6: 'semestre', 12: 'ano' };
const FREQUENCY: Record<string, number> = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 };
export interface Recurring { id: string; name: string; from: string; cents: number; every: string; status: string; ok: boolean; lastPaidAt?: string | null }

/** Tudo que o cliente paga de tempos em tempos: mensalidade, serviços e assinaturas da Loja. */
export function recurring(o: ClientOverview): Recurring[] {
  return [
    ...o.projects.filter((p) => p.monthly_fee_cents > 0 && !p.archived_at).map((p) => ({ id: p.id, name: 'Mensalidade', from: p.name,
      cents: p.monthly_fee_cents, every: 'mês', status: p.subscription_active ? 'Ativa' : 'Inativa', ok: p.subscription_active })),
    ...o.services.filter((s) => s.frequency !== 'once').map((s) => ({ id: s.id, name: s.name, from: s.project_name, cents: s.amount_cents,
      every: EVERY[FREQUENCY[s.frequency] ?? 1]!, status: s.status === 'active' ? 'Ativo' : 'Pausado', ok: s.status === 'active' })),
    ...o.orders.flatMap((order) => order.charges.filter((c) => c.kind === 'subscription').map((c) => ({ id: c.id,
      name: c.description || 'Assinatura', from: 'Loja', cents: c.amount_cents,
      every: EVERY[c.interval_months ?? 1] ?? `${c.interval_months} meses`, lastPaidAt: c.last_paid_at, ...subscription(c) }))),
  ];
}

function subscription(c: ClientOverview['orders'][number]['charges'][number]): { status: string; ok: boolean } {
  if (c.status === 'refunded') return { status: 'Estornada', ok: false };
  if (c.subscription_status === 'cancelled' || c.status === 'canceled') return { status: 'Cancelada', ok: false };
  if (c.status !== 'paid') return { status: 'Não assinou', ok: false };
  if (c.subscription_status === 'paused') return { status: 'Pausada', ok: false };
  if (c.cancel_at) return { status: `Termina em ${formatDate(day(c.cancel_at))}`, ok: true };
  return { status: 'Assinada', ok: true };
}
