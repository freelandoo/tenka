import { useCallback, useEffect, useState } from 'react';
import { BellRing, HandCoins, HeartHandshake, MessageSquare } from 'lucide-react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { AtendimentoInbox } from '../../features/whatsapp/AtendimentoInbox';
import { IntegrationBar } from '../../features/whatsapp/IntegrationBar';
import { fetchStatus, type WhatsappStatus } from '../../features/whatsapp/whatsappService';
import { subscribeRealtime } from '../../lib/api/events';
import { RemindersManager } from '../../features/reminders/RemindersManager';
import { CollectionsView } from '../../features/collections/CollectionsView';
import { gestaoV2 } from '../../features/panel/gestao';
import { FollowupView } from '../../features/projects/components/FollowupView';

/**
 * Atendimento — a inbox do WhatsApp da TENKA.
 *
 * Página de administrador: concentra as conversas de todos os clientes num só
 * lugar, o que furaria o recorte por atribuição do Kanban se ficasse aberta a
 * colaborador. O colaborador atribuído continua conversando pelo seu projeto,
 * nos botões da observação do post-it.
 */
const TAB_TITLE = {
  whatsapp: 'WhatsApp', acompanhamento: 'Acompanhamento', cobrancas: 'Cobranças', lembretes: 'Lembretes',
} as const;

export default function AtendimentoPage() {
  // Os relatórios abrem direto uma aba: ?aba=cobrancas ou ?aba=acompanhamento.
  type Tab = 'whatsapp' | 'acompanhamento' | 'cobrancas' | 'lembretes';
  // A aba mora no endereço: um link da ficha do cliente troca de aba com a tela já aberta.
  const [searchParams, setSearchParams] = useSearchParams();
  const aba = searchParams.get('aba');
  const tab: Tab = aba === 'cobrancas' || aba === 'acompanhamento' || aba === 'lembretes' ? aba : 'whatsapp';
  const setTab = (next: Tab) => setSearchParams((prev) => {
    if (next === 'whatsapp') prev.delete('aba');
    else prev.set('aba', next);
    prev.delete('cobrar');
    return prev;
  }, { replace: true });
  const navigate = useNavigate();
  const openConversation = useCallback((conversationId: string) => {
    setSearchParams({ conversa: conversationId });
  }, [setSearchParams]);
  const openProject = useCallback((projectId: string) => {
    navigate('/painel/projetos', { state: { openProjectId: projectId } });
  }, [navigate]);
  const [status, setStatus] = useState<WhatsappStatus | null>(null);

  const load = useCallback(async () => {
    try {
      setStatus(await fetchStatus());
    } catch {
      setStatus({ configured: false, instance: null, internalGroup: null });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // O status da instância muda por webhook (connection.update) — o mesmo SSE
  // que move a lista de conversas avisa que vale reler o cabeçalho.
  useEffect(() => subscribeRealtime(['wa_conversations'], () => void load()), [load]);

  // No painel novo, conexões e lembretes moram em Configurações. O Google devolve
  // a pessoa para cá depois da autorização, e links antigos usam ?aba=lembretes.
  if (gestaoV2 && searchParams.has('google')) return <Navigate to={`/painel/admin/configuracoes?${searchParams}`} replace />;
  if (gestaoV2 && searchParams.get('aba') === 'lembretes') return <Navigate to="/painel/admin/configuracoes/lembretes" replace />;

  return (
    <div style={{ maxWidth: 1180, width: '100%', margin: '0 auto' }}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', marginBottom: 20 }}>
        <div style={{ flex: '1 1 340px' }}>
          <p className="panel-eyebrow" style={{ marginBottom: 6 }}>Atendimento</p>
          <h1 style={{ fontSize: 23, fontWeight: 700 }}>{TAB_TITLE[tab]}</h1>
          <p style={{ fontSize: 13.5, color: 'var(--panel-text-dim)', marginTop: 6 }}>
            {tab === 'whatsapp'
              ? 'Conversas dos clientes e grupos da agência. Toda resposta enviada daqui depende de um clique seu.'
              : tab === 'acompanhamento'
                ? 'Quem está há tempo demais sem mensagem nossa: diário em produção, semanal depois da entrega.'
              : tab === 'cobrancas'
                ? 'Quem avisar hoje sobre pagamento, do mais urgente ao menos. O envio é seu: copie ou abra no WhatsApp.'
                : 'Configure os resumos, horários e grupos de destino das mensagens internas.'}
          </p>
        </div>
        <div className="view-tabs view-tabs--page" role="tablist" aria-label="Áreas do atendimento">
          <button type="button" id="atendimento-tab-whatsapp" role="tab"
            aria-selected={tab === 'whatsapp'} aria-controls="atendimento-panel-whatsapp"
            className="view-tab" onClick={() => setTab('whatsapp')}>
            <MessageSquare size={16} aria-hidden="true" />WhatsApp
          </button>
          <button type="button" id="atendimento-tab-acompanhamento" role="tab"
            aria-selected={tab === 'acompanhamento'} aria-controls="atendimento-panel-acompanhamento"
            className="view-tab" onClick={() => setTab('acompanhamento')}>
            <HeartHandshake size={16} aria-hidden="true" />Acompanhamento
          </button>
          <button type="button" id="atendimento-tab-cobrancas" role="tab"
            aria-selected={tab === 'cobrancas'} aria-controls="atendimento-panel-cobrancas"
            className="view-tab" onClick={() => setTab('cobrancas')}>
            <HandCoins size={16} aria-hidden="true" />Cobranças
          </button>
          {!gestaoV2 && <button type="button" id="atendimento-tab-lembretes" role="tab"
            aria-selected={tab === 'lembretes'} aria-controls="atendimento-panel-lembretes"
            className="view-tab" onClick={() => setTab('lembretes')}>
            <BellRing size={16} aria-hidden="true" />Lembretes
          </button>}
        </div>
      </header>

      <div id="atendimento-panel-whatsapp" role="tabpanel" aria-labelledby="atendimento-tab-whatsapp"
        hidden={tab !== 'whatsapp'}>
        {!gestaoV2 && status && <IntegrationBar status={status} onChanged={load} />}
        {gestaoV2 && status && status.instance?.status !== 'connected' && <p className="connection-note">
          O WhatsApp não está conectado: as mensagens não chegam nem saem por aqui.{' '}
          <Link to="/painel/admin/configuracoes">Ver conexões</Link>
        </p>}
        <AtendimentoInbox configured={status?.configured ?? false} />
      </div>
      <div id="atendimento-panel-acompanhamento" role="tabpanel" aria-labelledby="atendimento-tab-acompanhamento"
        hidden={tab !== 'acompanhamento'}>
        {tab === 'acompanhamento' && (
          <FollowupView onOpenProject={openProject} onOpenConversation={openConversation} />
        )}
      </div>
      <div id="atendimento-panel-cobrancas" role="tabpanel" aria-labelledby="atendimento-tab-cobrancas"
        hidden={tab !== 'cobrancas'}>
        {tab === 'cobrancas' && <CollectionsView initialClientId={searchParams.get('cobrar')} />}
      </div>
      {!gestaoV2 && <div id="atendimento-panel-lembretes" role="tabpanel" aria-labelledby="atendimento-tab-lembretes"
        hidden={tab !== 'lembretes'}>
        <RemindersManager />
      </div>}
    </div>
  );
}
