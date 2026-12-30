import { useEffect, useState, type ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { originLabel } from '../../../config/waOrigin';
import { apiRequest } from '../../../lib/api/client';
import { PANEL_ROLE_LABELS } from '../../../lib/supabase/database.types';
import { fetchHistory, stageLabel, type CollectionHistory } from '../../collections/collectionsService';
import { actionName, areaName } from '../../panel/auditLabels';
import { formatCurrencyFromCents as money, formatDate, formatDateTime } from '../../panel/format';
import { useToast } from '../../panel/ToastContext';
import { COLUMN_LABELS } from '../../projects/hooks/useKanban';
import { ClientForm } from '../ClientDrawer';
import { CostList } from '../CostList';
import { RepresentativesSection } from '../RepresentativesSection';
import { LEAD_STATUS } from '../siteLeadsService';
import type { ClientOverview } from './overview';
import { chargeStatus, nextSteps, openConversation, openProject, recurring, trail, type Go } from './rules';

interface Props { data: ClientOverview; go(target: Go): void }
const REVIEW = { approved: 'Aprovada', changes: 'Pediu ajustes', open: 'Aguardando' } as const;
const MOVEMENT = { paid: 'Pago', pending: 'Pendente', overdue: 'Em atraso', refunded: 'Estornado',
  unreconciled: 'A conferir', other: 'Outro' } as const;
const ORDER: Record<string, string> = { pending: 'Não finalizou', paid: 'Pago', expired: 'Expirou',
  refunded: 'Estornado', canceled: 'Cancelado', failed: 'Falhou' };

function Block({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return <section className="profile-block"><header><h3>{title}</h3>{aside}</header>{children}</section>;
}

/** Linha padrão: o que é, detalhe, e à direita valor ou situação. Vira botão quando leva a algum lugar. */
function Row({ title, detail, side, tone, note, onClick }: { title: ReactNode; detail?: ReactNode; side?: ReactNode;
  tone?: 'ok' | 'urgent' | 'attention'; note?: ReactNode; onClick?(): void }) {
  const body = <>
    <span><strong>{title}</strong>{detail && <small>{detail}</small>}</span>
    {(side || note) && <span className="profile-side">{side}{note && <small data-tone={tone}>{note}</small>}</span>}
  </>;
  return <li>{onClick ? <button type="button" className="profile-row" onClick={onClick}>{body}</button>
    : <div className="profile-row">{body}</div>}</li>;
}

/** Lista curta com "ver mais", para a ficha não virar um rolo. */
function List<T>({ items, empty, limit = 6, children }: { items: T[]; empty: string; limit?: number; children(item: T): ReactNode }) {
  const [all, setAll] = useState(false);
  if (!items.length) return <p className="profile-empty">{empty}</p>;
  return <>
    <ul className="profile-list">{(all ? items : items.slice(0, limit)).map(children)}</ul>
    {items.length > limit && <button type="button" className="panel-link" onClick={() => setAll(!all)}>
      {all ? 'Mostrar menos' : `Ver mais ${items.length - limit}`}</button>}
  </>;
}

function Numbers({ items }: { items: Array<[string, string, string?]> }) {
  return <dl className="profile-numbers">{items.map(([label, value, note]) =>
    <div key={label}><dt>{label}</dt><dd>{value}{note && <small>{note}</small>}</dd></div>)}</dl>;
}

const when = (value: string) => new Date(value).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
const daily = (d: ClientOverview['dailies'][number], go: Props['go']) => <Row key={d.id} title={d.title}
  detail={[d.project_name, d.assignee_name].filter(Boolean).join(' · ')} side={formatDate(d.day)}
  onClick={() => go({ to: '/painel/diarias', state: { openDaily: { id: d.id, day: d.day } } })} />;

export function SummarySection({ data, go }: Props) {
  const steps = nextSteps(data);
  const path = trail(data);
  const last = path.map((step) => Boolean(step.at)).lastIndexOf(true);
  const { money: m } = data;
  const upcoming = data.dailies.filter((d) => d.day >= data.today).reverse();
  const lead = data.leads[0];
  const talk = data.conversations[0];
  return <>
    <ol className="profile-trail" aria-label="Caminho do cliente">{path.map((step, index) =>
      <li key={step.name} data-done={index <= last || undefined}><span>{step.name}</span>
        <small>{step.at ? when(step.at) : index < last ? 'Sem registro' : ''}</small></li>)}</ol>
    <Block title="Agora">
      {!steps.length && <p className="profile-empty">Nada pendente com este cliente.</p>}
      <ul className="profile-steps">{steps.map((step) => <li key={step.text} data-tone={step.tone}>
        <span><strong>{step.text}</strong>{step.detail && <small>{step.detail}</small>}</span>
        <button type="button" className="panel-btn panel-btn--sm" onClick={() => go(step.go)}>{step.label}</button>
      </li>)}</ul>
    </Block>
    <Numbers items={[
      ['Recebido', money(m.received_cents)], ['A receber', money(m.receivable_cents)],
      ['Custos', money(m.cost_cents)], ['Resultado', money(m.received_cents - m.cost_cents)],
    ]} />
    {lead?.message && <Block title="O que pediu"><blockquote>{lead.message}</blockquote>
      <p className="profile-empty">{when(lead.created_at)} · {origin(lead)}</p></Block>}
    {talk && <Block title="Última conversa"><ul className="profile-list">{conversation(talk, go)}</ul></Block>}
    {upcoming.length > 0 && <Block title="Próximas diárias"><List items={upcoming} empty="" limit={3}>{(d) => daily(d, go)}</List></Block>}
  </>;
}

export function WorkSection({ data, go }: Props) {
  const upcoming = data.dailies.filter((d) => d.day >= data.today).reverse();
  const past = data.dailies.filter((d) => d.day < data.today);
  return <>
    <Block title="Projetos"><List items={data.projects} empty="Nenhum projeto para este cliente.">{(p) => {
      const done = Boolean(p.finalized_at) || p.status === 'finalizado';
      const late = !done && !p.archived_at && p.due_date < data.today;
      return <Row key={p.id} title={p.name} detail={[done && p.finalized_at ? `Entregue em ${when(p.finalized_at)}` : `Entrega ${formatDate(p.due_date)}`,
        p.lead_name].filter(Boolean).join(' · ')} side={money(p.value_cents)} tone={late ? 'urgent' : done ? 'ok' : undefined}
        note={p.archived_at ? 'Arquivado' : late ? 'Fora do prazo' : COLUMN_LABELS[p.status]}
        onClick={p.archived_at ? undefined : () => go(openProject(p.id))} />;
    }}</List></Block>
    <Block title="Entregas" aside={<button type="button" className="panel-link" onClick={() => go({ to: '/painel/entregas' })}>Ver todas</button>}>
      <List items={data.reviews} empty="Nenhuma versão publicada para aprovação.">{(r) =>
        <Row key={r.id} title={`${r.title} · versão ${r.version}`} detail={<>{r.project_name}, {when(r.created_at)}
          {r.feedback && <q>{r.feedback}</q>}{r.link && <a href={r.link} target="_blank" rel="noreferrer">Abrir o que foi enviado</a>}</>}
          tone={r.decision === 'approved' ? 'ok' : r.decision ? 'urgent' : 'attention'} note={REVIEW[r.decision ?? 'open']} />}</List></Block>
    <Block title="Diárias por vir"><List items={upcoming} empty="Nenhuma diária marcada daqui para a frente.">{(d) => daily(d, go)}</List></Block>
    {past.length > 0 && <Block title="Diárias anteriores"><List items={past} empty="" limit={4}>{(d) => daily(d, go)}</List></Block>}
  </>;
}

export function MoneySection({ data, go, reload }: Props & { reload(): void }) {
  const { money: m, client } = data;
  const [history, setHistory] = useState<CollectionHistory | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { fetchHistory(client.id).then(setHistory).catch(() => setFailed(true)); }, [client.id]);
  const repeats = recurring(data);
  const punctual = m.due_paid_count ? `${Math.round(m.on_time_count / m.due_paid_count * 100)}%` : 'Sem histórico';
  const sends = history?.dues.flatMap((due) => due.sends.map((send) => ({ ...send, due: due.dueDate, paid: due.paid }))) ?? [];
  return <>
    <Numbers items={[
      ['Recebido', money(m.received_cents), `${money(m.received_year_cents)} em 12 meses`],
      ['A receber', money(m.receivable_cents), m.next_due ? `Próximo em ${formatDate(m.next_due)}` : undefined],
      ['Em atraso', money(m.overdue_cents), m.overdue_since ? `Desde ${formatDate(m.overdue_since)}` : undefined],
      ['Custos', money(m.cost_cents), `${money(m.cost_month_cents)} neste mês`],
      ['Resultado', money(m.received_cents - m.cost_cents), 'Recebido menos custos'],
      ['Paga em dia', punctual, m.due_paid_count ? `${m.on_time_count} de ${m.due_paid_count} pagamentos` : undefined],
    ]} />
    <Block title="Pagamentos que se repetem"><List items={repeats} empty="Sem mensalidade, serviço ou assinatura da Loja.">{(r) =>
      <Row key={r.id} title={r.name} detail={[r.from, r.lastPaidAt && `último pagamento em ${when(r.lastPaidAt)}`].filter(Boolean).join(', ')}
        side={`${money(r.cents)} por ${r.every}`} note={r.status} tone={r.ok ? 'ok' : 'attention'} />}</List></Block>
    <Block title="Cobranças enviadas" aside={data.collection && <small>{chargeStatus(data)}</small>}>
      {failed ? <p className="profile-empty">Não foi possível consultar os avisos.</p>
        : !history ? <p className="profile-empty">Consultando os avisos…</p>
          : <List items={sends} empty="Nenhum aviso de cobrança registrado." limit={4}>{(s) =>
            <Row key={s.due + s.stage} title={`Vencimento ${formatDate(s.due)}`} detail={`${s.order}º aviso · ${stageLabel(s.stage)}`}
              side={s.sentAt ? when(s.sentAt) : 'Sem confirmação'} note={s.paid ? 'Pago' : 'Em aberto'} tone={s.paid ? 'ok' : 'attention'} />}</List>}</Block>
    <Block title="Movimentações">
      <List items={data.movements} empty="Nenhuma cobrança ou pagamento." limit={8}>{(f) => {
        const late = f.status === 'overdue' || (f.status === 'pending' && f.due_date !== null && f.due_date < data.today);
        return <Row key={f.id} title={f.description} detail={[f.context_name, f.paid_at ? `pago em ${when(f.paid_at)}`
          : f.due_date ? `vence em ${formatDate(f.due_date)}` : 'sem vencimento'].join(', ')} side={money(f.amount_cents)}
          note={late ? 'Em atraso' : MOVEMENT[f.status]} tone={late ? 'urgent' : f.status === 'paid' ? 'ok' : 'attention'} />;
      }}</List>
      {m.movement_count > data.movements.length && <p className="profile-empty">Mostrando as {data.movements.length} mais recentes de {m.movement_count}.</p>}
    </Block>
    <Block title="Compras na Loja"><List items={data.orders} empty="Nunca comprou na Loja.">{(o) =>
      <Row key={o.id} title={o.items.map((item) => item.name).filter(Boolean).join(', ') || 'Pedido da Loja'} detail={when(o.created_at)}
        side={money(o.total_cents)} note={ORDER[o.status] ?? o.status} tone={o.status === 'paid' ? 'ok' : 'attention'} />}</List></Block>
    <Block title="Custos deste cliente">
      <CostList costs={data.costs} projectId={null} clients={[client]} defaultClientId={client.id} defaultIncurredOn={data.today}
        totalLabel="" emptyMessage="Nenhum custo lançado para este cliente." onChanged={reload} /></Block>
    <button type="button" className="panel-link" onClick={() => go({ to: '/painel/admin/financeiro' })}>Abrir o Financeiro</button>
  </>;
}

const origin = (lead: ClientOverview['leads'][number]) =>
  lead.origin_code ? originLabel(lead.origin_code) : lead.page_path || 'Origem desconhecida';
const conversation = (c: ClientOverview['conversations'][number], go: Props['go']) => <Row key={c.id}
  title={c.push_name || c.phone || 'Conversa'} detail={c.last_message_preview || 'Sem mensagens'} side={when(c.last_message_at)}
  note={c.unread ? `${c.unread} não ${c.unread === 1 ? 'lida' : 'lidas'}` : c.is_group ? 'Grupo' : undefined}
  tone={c.unread ? 'attention' : undefined} onClick={() => go(openConversation(c.id))} />;

export function TalkSection({ data, go, reload }: Props & { reload(): void }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const { followup } = data;
  const register = async () => {
    setBusy(true);
    try {
      await apiRequest(`/followup/${followup!.projectId}/contact`, { method: 'POST', body: {} });
      toast('success', 'Contato registrado.');
      reload();
    } catch { toast('error', 'Não foi possível registrar o contato.'); }
    finally { setBusy(false); }
  };
  return <>
    <Block title="Acompanhamento">
      {followup ? <ul className="profile-list"><Row title={followup.paused ? 'Pausado' : followup.clientWaiting ? 'Cliente esperando resposta'
        : followup.lastContactAt ? 'Última notícia nossa' : 'Ainda sem contato registrado'}
        detail={followup.lastContactAt ? formatDateTime(followup.lastContactAt) : undefined}
        side={<button type="button" className="panel-btn panel-btn--sm" disabled={busy} onClick={() => void register()}>Registrar contato</button>} /></ul>
        : <p className="profile-empty">Começa quando o cliente tem um projeto.</p>}
      <p className="profile-empty">Use Registrar contato para ligação, reunião ou conversa fora do WhatsApp.</p>
    </Block>
    <Block title="Conversas no WhatsApp"><List items={data.conversations}
      empty="Nenhuma conversa ligada. Ela aparece quando o telefone do cadastro ou de um representante escreve.">{(c) => conversation(c, go)}</List></Block>
    <Block title="Pedidos recebidos">
      {!data.leads.length && <p className="profile-empty">Este cliente não veio pelo site nem por contato comercial registrado.</p>}
      {data.leads.map((lead) => <article key={lead.id} className="profile-lead">
        <p><strong>{LEAD_STATUS[lead.status]}</strong> · {when(lead.created_at)} · {origin(lead)}
          {lead.value_cents !== null && ` · ${money(lead.value_cents)}`}</p>
        {lead.message && <blockquote>{lead.message}</blockquote>}
        {lead.loss_reason && <p>Motivo da perda: {lead.loss_reason}</p>}
      </article>)}
      {data.leads.length > 0 && <button type="button" className="panel-link" onClick={() => go({ to: '/painel/comercial' })}>
        Abrir Comercial <ArrowUpRight size={14} aria-hidden="true" /></button>}
    </Block>
  </>;
}

export function RegisterSection({ data, reload, onDraft }: { data: ClientOverview; reload(): void;
  onDraft(state: { dirty: boolean; saving: boolean }): void }) {
  return <>
    <ClientForm client={data.client} isAdmin onChanged={reload} onDraft={onDraft} />
    <RepresentativesSection clientId={data.client.id} />
    <Block title="Acesso ao painel"><List items={data.people} empty="Este cliente não tem acesso. Crie a conta em Usuários.">{(p) =>
      <Row key={p.id} title={p.name} detail={p.email} side={PANEL_ROLE_LABELS[p.role]}
        note={p.active ? 'Ativo' : 'Bloqueado'} tone={p.active ? 'ok' : 'attention'} />}</List></Block>
  </>;
}

export function HistorySection({ data }: { data: ClientOverview }) {
  return <Block title="O que mudou">
    <List items={data.audit} empty="Nenhuma mudança registrada." limit={15}>{(e) => <Row key={e.id} title={actionName(e.action)}
      detail={[e.entity_label, e.actor_name || (e.origin === 'manual' ? 'Pessoa não identificada' : 'Sistema')].filter(Boolean).join(' · ')}
      side={formatDateTime(e.occurred_at)} note={e.status === 'failed' ? 'Falhou' : areaName(e.area)} tone={e.status === 'failed' ? 'urgent' : undefined} />}</List>
  </Block>;
}
