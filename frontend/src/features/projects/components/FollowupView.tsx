import { ClientLink } from '../../clients/ClientLink';
import { gestaoV2 } from '../../panel/gestao';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, Link2, MessageCircle, Pause, PhoneCall, Play } from 'lucide-react';
import { apiRequest } from '../../../lib/api/client';
import { subscribeRealtime } from '../../../lib/api/events';
import { useToast } from '../../panel/ToastContext';
import { FollowupLinkDialog } from './FollowupLinkDialog';

/** Espelha backend/src/followup/followup.ts. Regras: docs/ACOMPANHAMENTO-CLIENTES.md. */
export type FollowupBand = 'sem_conversa' | 'em_dia' | 'chegando' | 'contatar' | 'urgente' | 'agora' | 'critico';
export interface FollowupItem {
  projectId: string;
  projectName: string;
  clientId: string | null;
  clientName: string;
  phase: 'producao' | 'entregue';
  band: FollowupBand;
  elapsed: number;
  lastContactAt: string | null;
  clientWaiting: boolean;
  conversationId: string | null;
  paused: boolean;
  /** Responsável principal: quem precisa avisar o status do projeto. */
  leadName: string | null;
}

const BAND_LABEL: Record<FollowupBand, string> = {
  sem_conversa: 'Sem conversa vinculada',
  em_dia: 'Em dia',
  chegando: 'Amanhã',
  contatar: 'Contatar',
  urgente: 'Urgente',
  agora: 'Contatar agora',
  critico: 'Crítico',
};

type Filtro = 'todos' | 'producao' | 'entregue';

interface FollowupViewProps {
  onOpenProject(projectId: string): void;
  /** Abre a conversa na inbox do Atendimento (mesma página). */
  onOpenConversation(conversationId: string): void;
}

function elapsedLabel(item: FollowupItem): string {
  const unit = item.phase === 'producao' ? 'dia útil' : 'dia';
  const units = item.phase === 'producao' ? 'dias úteis' : 'dias';
  const base = item.lastContactAt ? 'Último contato nosso' : 'Sem mensagem nossa';
  if (item.elapsed === 0) return `${base}: hoje`;
  return `${base} há ${item.elapsed} ${item.elapsed === 1 ? unit : units}`;
}

export function FollowupView({ onOpenProject, onOpenConversation }: FollowupViewProps) {
  const { toast } = useToast();
  const [items, setItems] = useState<FollowupItem[] | null>(null);
  const [erro, setErro] = useState(false);
  const [filtro, setFiltro] = useState<Filtro>('todos');
  const [busy, setBusy] = useState<string | null>(null);
  const [linking, setLinking] = useState<FollowupItem | null>(null);

  const load = useCallback(async () => {
    try {
      setErro(false);
      setItems((await apiRequest<{ items: FollowupItem[] }>('/followup')).items);
    } catch {
      setErro(true);
      setItems([]);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => subscribeRealtime(['projects', 'wa_conversations'], () => void load()), [load]);

  const act = useCallback(async (projectId: string, path: string, body: unknown, ok: string) => {
    setBusy(projectId);
    try {
      await apiRequest(`/followup/${projectId}/${path}`, { method: 'POST', body });
      toast('success', ok);
      await load();
    } catch (error) {
      toast('error', error instanceof Error ? error.message : 'Não foi possível salvar.');
    } finally {
      setBusy(null);
    }
  }, [load, toast]);

  const { active, paused, pending } = useMemo(() => {
    const all = (items ?? []).filter((item) => filtro === 'todos' || item.phase === filtro);
    const activeItems = all.filter((item) => !item.paused);
    return {
      active: activeItems,
      paused: all.filter((item) => item.paused),
      pending: activeItems.filter((item) => !['em_dia', 'chegando'].includes(item.band)).length,
    };
  }, [items, filtro]);

  const row = (item: FollowupItem) => (
    <li key={item.projectId} className={`followup__row followup__row--${item.band}`}>
      <button type="button" className="followup__who" onClick={() => onOpenProject(item.projectId)}
        title="Abrir projeto">
        <strong>{item.clientName}</strong>
        <span className="followup__project">
          {item.projectName}
          <span className={`followup__phase followup__phase--${item.phase}`}>
            {item.phase === 'producao' ? 'Em produção' : 'Entregue'}
          </span>
        </span>
      </button>
      <div className="followup__status">
        <span className="followup__band">{item.paused ? 'Pausado' : BAND_LABEL[item.band]}</span>
        <span className="followup__when">
          {item.band === 'sem_conversa'
            ? 'Vincula sozinho pelo telefone do cliente ou de um representante'
            : elapsedLabel(item)}
        </span>
        {item.clientWaiting && <span className="followup__waiting">Cliente aguardando resposta</span>}
        <span className="followup__when">{item.leadName ? `Avisa o status: ${item.leadName}` : 'Sem responsável principal'}</span>
      </div>
      <span className="followup__actions">
        {gestaoV2 && item.clientId && <ClientLink id={item.clientId} className="panel-btn panel-btn--sm">Ficha</ClientLink>}
        {item.band === 'sem_conversa' && (
          <button type="button" className="panel-btn panel-btn--sm" onClick={() => setLinking(item)}
            title="Informar o número de quem fala pelo cliente ou escolher a conversa">
            <Link2 size={14} aria-hidden="true" /> Vincular
          </button>
        )}
        {item.conversationId && (
          <button type="button" className="panel-btn panel-btn--sm"
            onClick={() => onOpenConversation(item.conversationId!)}>
            <MessageCircle size={14} aria-hidden="true" /> Abrir conversa
          </button>
        )}
        {!item.paused && (
          <button type="button" className="panel-btn panel-btn--sm" disabled={busy === item.projectId}
            onClick={() => void act(item.projectId, 'contact', {}, 'Contato registrado.')}
            title="Ligação, reunião ou contato fora do WhatsApp">
            <PhoneCall size={14} aria-hidden="true" /> Registrar contato
          </button>
        )}
        <button type="button" className="panel-iconbtn" disabled={busy === item.projectId}
          aria-label={item.paused ? `Retomar acompanhamento de ${item.clientName}` : `Pausar acompanhamento de ${item.clientName}`}
          title={item.paused ? 'Retomar acompanhamento' : 'Pausar acompanhamento'}
          onClick={() => void act(item.projectId, 'pause', { paused: !item.paused },
            item.paused ? 'Acompanhamento retomado.' : 'Acompanhamento pausado.')}>
          {item.paused ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}
        </button>
      </span>
    </li>
  );

  return (
    <section className="leads followup" aria-label="Acompanhamento de clientes">
      <div className="leads__head">
        <p className="followup__summary">
          {items === null ? 'Carregando…'
            : pending === 0 ? 'Nenhum cliente esperando contato.'
            : `${pending} cliente${pending === 1 ? '' : 's'} para contatar`}
        </p>
        <div className="followup__filters" role="group" aria-label="Filtrar por fase">
          {(['todos', 'producao', 'entregue'] as const).map((key) => (
            <button key={key} type="button" className="panel-btn panel-btn--sm" aria-pressed={filtro === key}
              onClick={() => setFiltro(key)}>
              {key === 'todos' ? 'Todos' : key === 'producao' ? 'Em produção' : 'Entregues'}
            </button>
          ))}
        </div>
      </div>

      {erro && <p className="history__empty">Não foi possível carregar o acompanhamento.</p>}
      {items !== null && !erro && active.length === 0 && (
        <p className="history__empty">Nenhum projeto em acompanhamento neste filtro.</p>
      )}
      {active.length > 0 && <ul className="followup__rows">{active.map(row)}</ul>}

      {paused.length > 0 && (
        <details className="leads-archived">
          <summary>
            <span>Pausados <strong>{paused.length}</strong></span>
            <ChevronDown size={15} aria-hidden="true" />
          </summary>
          <ul className="followup__rows">{paused.map(row)}</ul>
        </details>
      )}

      {linking && (
        <FollowupLinkDialog item={linking} onClose={() => setLinking(null)}
          onLinked={() => { setLinking(null); void load(); }} />
      )}
    </section>
  );
}
