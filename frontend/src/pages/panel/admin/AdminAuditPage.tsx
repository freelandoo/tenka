import { gestaoV2 } from '../../../features/panel/gestao';
import { PanelOverlay } from '../../../features/panel/PanelOverlay';
import { type ReactNode, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, RefreshCw, X } from 'lucide-react';
import { apiRequest } from '../../../lib/api/client';

function EventDetails({ children, close }: { children: ReactNode; close(): void }) {
  if (!gestaoV2) return <>{children}</>;
  return <PanelOverlay variant="drawer" labelledBy="audit-detail-title" onClose={close}>{children}</PanelOverlay>;
}

type AuditStatus = 'success' | 'failed' | 'uncertain' | 'skipped' | 'pending';
type AuditOrigin = 'manual' | 'system' | 'integration' | 'unknown';

interface AuditEvent {
  id: string;
  occurredAt: string;
  area: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  entityLabel: string | null;
  origin: AuditOrigin;
  actorId: string | null;
  actorName: string | null;
  responsibleId: string | null;
  responsibleName: string | null;
  status: AuditStatus;
  quantity: number | null;
  expectedQuantity: number | null;
  correlationId: string | null;
  operationKey?: string | null;
  repeatCount?: number | null;
  suspicious?: boolean;
  attempt: number | null;
  errorCode: string | null;
  metadata: Record<string, unknown> | null;
}

interface Filters {
  from: string;
  to: string;
  area: string;
  origin: string;
  status: string;
  suspicious: string;
  q: string;
}

const AREA_OPTIONS = [
  ['loja', 'Loja'], ['financeiro', 'Financeiro'], ['atendimento', 'Atendimento'],
  ['whatsapp', 'WhatsApp'], ['projetos', 'Projetos'], ['diarias', 'Diárias'],
  ['clientes', 'Clientes'], ['configuracoes', 'Configurações'],
] as const;

const STATUS_LABEL: Record<AuditStatus, string> = {
  success: 'Concluído', failed: 'Falhou', uncertain: 'Não confirmado',
  skipped: 'Ignorado', pending: 'Em andamento',
};
const ORIGIN_LABEL: Record<AuditOrigin, string> = {
  manual: 'Manual', system: 'Sistema', integration: 'Integração', unknown: 'Origem não identificada',
};

const areaName = (area: string) => AREA_OPTIONS.find(([value]) => value === area)?.[1] ?? area;
const actionName = (action: string) => {
  const names: Record<string, string> = {
    insert: 'Criado', update: 'Atualizado', delete: 'Excluído', generated: 'Ocorrência gerada',
    reminder_attempt: 'Tentativa de lembrete', reminder_result: 'Resultado do lembrete',
    daily_reminder_attempt: 'Tentativa de aviso da diária',
    daily_reminder_result: 'Resultado do aviso da diária',
    message_recorded: 'Mensagem registrada',
    pendencia_insert: 'Pendência criada', pendencia_update: 'Pendência atualizada',
    link_cobranca_insert: 'Link de cobrança criado', link_cobranca_update: 'Link de cobrança atualizado',
    link_assinatura_insert: 'Link de assinatura criado', link_assinatura_update: 'Link de assinatura atualizado',
    link_assinatura_delete: 'Link de assinatura excluído',
    link_cliente_insert: 'Link da loja criado', link_cliente_update: 'Link da loja atualizado',
    link_cliente_delete: 'Link da loja excluído',
    cliente_insert: 'Cliente criado', cliente_update: 'Cliente atualizado', cliente_delete: 'Cliente excluído',
    custo_insert: 'Custo criado', custo_update: 'Custo atualizado', custo_delete: 'Custo excluído',
    usuario_insert: 'Usuário criado', usuario_update: 'Usuário atualizado', usuario_delete: 'Usuário excluído',
    lembrete_insert: 'Lembrete criado', lembrete_update: 'Lembrete atualizado', lembrete_delete: 'Lembrete excluído',
    mensalidade_insert: 'Mensalidade criada', mensalidade_update: 'Mensalidade atualizada',
    lote_insert: 'Lote de cobrança criado', lote_update: 'Lote de cobrança atualizado',
    generation_run: 'Geração de diárias', monthly_generation_run: 'Geração de mensalidades',
    provider_operation: 'Operação financeira',
    personal_report_attempt: 'Tentativa de resumo pessoal', personal_report_result: 'Resultado do resumo pessoal',
    series_insert: 'Repetição criada', series_update: 'Repetição atualizada', series_delete: 'Repetição excluída',
  };
  if (names[action]) return names[action];
  const label = action.replace(/[._-]+/g, ' ').trim();
  return label.charAt(0).toLocaleUpperCase('pt-BR') + label.slice(1);
};
const formatWhen = (value: string) => new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo',
}).format(new Date(value));
const dateInput = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};
const initialFilters = (): Filters => {
  const from = new Date();
  from.setDate(from.getDate() - 6);
  return { from: dateInput(from), to: dateInput(new Date()), area: '', origin: '', status: '', suspicious: '', q: '' };
};
const areaRoute = (area: string): string | null => {
  if (area === 'loja') return '/painel/admin/loja';
  if (area === 'clientes') return '/painel/admin/clientes';
  if (area === 'financeiro') return '/painel/admin/financeiro';
  if (area === 'atendimento' || area === 'whatsapp') return '/painel/atendimento';
  if (area === 'diarias') return '/painel/projetos?aba=diarias';
  if (area === 'projetos') return '/painel/projetos';
  return null;
};

export default function AdminAuditPage() {
  const [draft, setDraft] = useState<Filters>(initialFilters);
  const [filters, setFilters] = useState<Filters>(draft);
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [page, setPage] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [selected, setSelected] = useState<AuditEvent | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    void apiRequest<{ events: AuditEvent[]; nextCursor: string | null }>('/admin/audit-events', {
      query: {
        from: filters.from || undefined, to: filters.to || undefined,
        area: filters.area || undefined, origin: filters.origin || undefined,
        status: filters.status || undefined, suspicious: filters.suspicious || undefined,
        q: filters.q || undefined,
        cursor: cursors[page], limit: 30,
      },
    }).then((result) => {
      if (cancelled) return;
      setEvents(result.events);
      setNextCursor(result.nextCursor);
      setLoading(false);
    }).catch(() => {
      if (cancelled) return;
      setEvents([]);
      setNextCursor(null);
      setError('Não foi possível carregar o registro. Tente novamente.');
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [filters, cursors, page, refresh]);

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSelected(null);
    setPage(0);
    setCursors([undefined]);
    setFilters({ ...draft, q: draft.q.trim() });
    setRefresh((value) => value + 1);
  };

  const nextPage = () => {
    if (!nextCursor || loading) return;
    setSelected(null);
    setCursors((current) => [...current.slice(0, page + 1), nextCursor]);
    setPage((value) => value + 1);
  };

  const hasCountMismatch = (item: AuditEvent) => item.expectedQuantity !== null
    && item.quantity !== null && item.expectedQuantity !== item.quantity;

  return (
    <div className="audit-page">
      <header className="audit-page__header">
        <div>
          {!gestaoV2 && <Link to="/painel/admin/configuracoes" className="audit-page__back">
            <ArrowLeft size={15} aria-hidden="true" /> Configurações
          </Link>}
          {!gestaoV2 && <p className="panel-eyebrow">Administração / Configurações</p>}
          <h1>Registro de auditoria</h1>
          <p>Consulte ações realizadas no painel e execuções automáticas a partir da ativação deste registro.</p>
        </div>
        <button className="panel-btn panel-btn--sm" type="button" onClick={() => setRefresh((value) => value + 1)} disabled={loading}>
          <RefreshCw size={15} aria-hidden="true" /> Atualizar
        </button>
      </header>

      <form className="audit-filters" onSubmit={applyFilters} aria-label="Filtros do registro">
        <div className="panel-field">
          <label htmlFor="audit-from">De</label>
          <input className="panel-input" id="audit-from" type="date" value={draft.from} max={draft.to || undefined}
            onChange={(event) => setDraft({ ...draft, from: event.target.value })} />
        </div>
        <div className="panel-field">
          <label htmlFor="audit-to">Até</label>
          <input className="panel-input" id="audit-to" type="date" value={draft.to} min={draft.from || undefined}
            onChange={(event) => setDraft({ ...draft, to: event.target.value })} />
        </div>
        <div className="panel-field">
          <label htmlFor="audit-area">Área</label>
          <select className="panel-select" id="audit-area" value={draft.area}
            onChange={(event) => setDraft({ ...draft, area: event.target.value })}>
            <option value="">Todas</option>
            {AREA_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div className="panel-field">
          <label htmlFor="audit-origin">Origem</label>
          <select className="panel-select" id="audit-origin" value={draft.origin}
            onChange={(event) => setDraft({ ...draft, origin: event.target.value })}>
            <option value="">Todas</option>
            {Object.entries(ORIGIN_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div className="panel-field">
          <label htmlFor="audit-status">Resultado</label>
          <select className="panel-select" id="audit-status" value={draft.status}
            onChange={(event) => setDraft({ ...draft, status: event.target.value })}>
            <option value="">Todos</option>
            {Object.entries(STATUS_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div className="panel-field">
          <label htmlFor="audit-suspicious">Repetições</label>
          <select className="panel-select" id="audit-suspicious" value={draft.suspicious}
            onChange={(event) => setDraft({ ...draft, suspicious: event.target.value })}>
            <option value="">Todas</option>
            <option value="true">Suspeitas</option>
          </select>
        </div>
        <div className="panel-field audit-filters__search">
          <label htmlFor="audit-search">Buscar</label>
          <input className="panel-input" id="audit-search" type="search" value={draft.q}
            placeholder="Ação, objeto ou ID" onChange={(event) => setDraft({ ...draft, q: event.target.value })} />
        </div>
        <button className="panel-btn panel-btn--primary audit-filters__apply" type="submit">Filtrar</button>
      </form>

      <section className="audit-results" aria-label="Eventos de auditoria">
        <div className="audit-results__head">
          <div>
            <h2>Eventos</h2>
            <p>{loading ? 'Carregando…' : `${events.length} nesta página · mais recentes primeiro`}</p>
          </div>
          <span>Horários em São Paulo</span>
        </div>
        {error ? <div className="audit-message" role="alert">{error}</div> : null}
        {loading ? <div className="audit-message" role="status">Carregando eventos…</div> : null}
        {!loading && !error && events.length === 0 ? (
          <div className="audit-message">Nenhum evento encontrado para os filtros selecionados.</div>
        ) : null}
        {!loading && !error && events.length > 0 ? (
          <div className="audit-table-wrap">
            <table className="audit-table">
              <thead><tr>
                <th scope="col">Data e hora</th><th scope="col">Área</th><th scope="col">Ação / objeto</th>
                <th scope="col">Origem</th><th scope="col">Iniciado por</th><th scope="col">Resultado</th>
                <th scope="col">Quantidade</th><th scope="col"><span className="audit-sr-only">Detalhes</span></th>
              </tr></thead>
              <tbody>{events.map((item) => (
                <tr key={item.id} className={selected?.id === item.id ? 'is-selected' : undefined}>
                  <td data-label="Data e hora"><time dateTime={item.occurredAt}>{formatWhen(item.occurredAt)}</time></td>
                  <td data-label="Área">{areaName(item.area)}</td>
                  <td data-label="Ação / objeto" className="audit-table__event">
                    <strong>{actionName(item.action)}</strong>
                    <small>{item.entityLabel || item.entityId || item.entityType || '—'}</small>
                    {item.repeatCount && item.repeatCount > 1 ? <span className="audit-repeat">{item.repeatCount} registros da mesma operação</span> : null}
                    {item.suspicious && (item.repeatCount ?? 0) <= 1 && (item.attempt ?? 0) > 2
                      ? <span className="audit-repeat">{item.attempt} tentativas</span> : null}
                  </td>
                  <td data-label="Origem">{ORIGIN_LABEL[item.origin] ?? item.origin}</td>
                  <td data-label="Iniciado por">{item.actorName || (item.origin === 'manual' ? 'Usuário não identificado' : ORIGIN_LABEL[item.origin] ?? '—')}</td>
                  <td data-label="Resultado"><span className={`audit-status audit-status--${item.status}`}>{STATUS_LABEL[item.status] ?? item.status}</span></td>
                  <td data-label="Quantidade" className={hasCountMismatch(item) ? 'audit-table__mismatch' : undefined}>
                    {item.quantity === null ? '—' : item.expectedQuantity === null ? item.quantity : `${item.quantity} / ${item.expectedQuantity}`}
                  </td>
                  <td data-label="Detalhes"><button type="button" className="audit-table__open"
                    aria-label={`Ver detalhes: ${actionName(item.action)}${item.entityLabel ? `, ${item.entityLabel}` : ''}`}
                    onClick={() => setSelected(item)}><ArrowRight size={16} aria-hidden="true" /></button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : null}
        <div className="audit-pagination">
          <button type="button" className="panel-btn panel-btn--sm" disabled={loading || page === 0}
            onClick={() => { setSelected(null); setPage((value) => value - 1); }}>Anterior</button>
          <span>Página {page + 1}</span>
          <button type="button" className="panel-btn panel-btn--sm" disabled={loading || !nextCursor}
            onClick={nextPage}>Próxima</button>
        </div>
      </section>

      {selected ? (
        <EventDetails close={() => setSelected(null)}>
        <section className="audit-detail" aria-label="Detalhes do evento">
          <div className="audit-detail__head">
            <div><p className="panel-eyebrow">Evento selecionado</p><h2 id="audit-detail-title">{actionName(selected.action)}</h2></div>
            <button type="button" className="audit-detail__close" aria-label="Fechar detalhes" onClick={() => setSelected(null)}>
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          <dl className="audit-detail__grid">
            <div><dt>Quando</dt><dd>{formatWhen(selected.occurredAt)}</dd></div>
            <div><dt>Área</dt><dd>{areaName(selected.area)}</dd></div>
            <div><dt>Origem</dt><dd>{ORIGIN_LABEL[selected.origin] ?? selected.origin}</dd></div>
            <div><dt>Resultado</dt><dd>{STATUS_LABEL[selected.status] ?? selected.status}</dd></div>
            <div><dt>Iniciado por</dt><dd>{selected.actorName || (selected.origin === 'manual' ? 'Usuário não identificado' : ORIGIN_LABEL[selected.origin] ?? '—')}</dd></div>
            {selected.responsibleName ? <div><dt>Responsável</dt><dd>{selected.responsibleName}</dd></div> : null}
            <div><dt>Objeto</dt><dd>{selected.entityLabel || selected.entityType || '—'}</dd></div>
            {selected.entityId ? <div><dt>ID do objeto</dt><dd className="audit-detail__id">{selected.entityId}</dd></div> : null}
            {selected.quantity !== null ? <div><dt>Quantidade criada</dt><dd>{selected.quantity}{selected.expectedQuantity !== null ? ` de ${selected.expectedQuantity} esperada(s)` : ''}</dd></div> : null}
            {selected.attempt !== null ? <div><dt>Tentativa</dt><dd>{selected.attempt}</dd></div> : null}
            {selected.errorCode ? <div><dt>Código do erro</dt><dd>{selected.errorCode}</dd></div> : null}
            {selected.correlationId ? <div><dt>Execução</dt><dd className="audit-detail__id">{selected.correlationId}</dd></div> : null}
            {selected.operationKey ? <div><dt>Chave da operação</dt><dd className="audit-detail__id">{selected.operationKey}</dd></div> : null}
            {selected.repeatCount && selected.repeatCount > 1 ? <div><dt>Registros da operação</dt><dd>{selected.repeatCount}</dd></div> : null}
            <div><dt>ID do evento</dt><dd className="audit-detail__id">{selected.id}</dd></div>
          </dl>
          {areaRoute(selected.area) ? <Link className="panel-btn panel-btn--sm" to={areaRoute(selected.area)!}>
            Abrir {areaName(selected.area)} <ArrowRight size={14} aria-hidden="true" />
          </Link> : null}
        </section>
        </EventDetails>
      ) : null}
    </div>
  );
}
