import { useCallback, useEffect, useState } from 'react';
import { BellRing, HandCoins, MessageSquare } from 'lucide-react';
import { AtendimentoInbox } from '../../features/whatsapp/AtendimentoInbox';
import { IntegrationBar } from '../../features/whatsapp/IntegrationBar';
import { fetchStatus, type WhatsappStatus } from '../../features/whatsapp/whatsappService';
import { subscribeRealtime } from '../../lib/api/events';
import { RemindersManager } from '../../features/reminders/RemindersManager';
import { CollectionsView } from '../../features/collections/CollectionsView';

/**
 * Atendimento — a inbox do WhatsApp da TENKA.
 *
 * Página de administrador: concentra as conversas de todos os clientes num só
 * lugar, o que furaria o recorte por atribuição do Kanban se ficasse aberta a
 * colaborador. O colaborador atribuído continua conversando pelo seu projeto,
 * nos botões da observação do post-it.
 */
export default function AtendimentoPage() {
  // O relatório das 8h abre direto a aba de cobranças (?aba=cobrancas).
  const [tab, setTab] = useState<'whatsapp' | 'cobrancas' | 'lembretes'>(() =>
    new URLSearchParams(window.location.search).get('aba') === 'cobrancas' ? 'cobrancas' : 'whatsapp');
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

  return (
    <div style={{ maxWidth: 1180, width: '100%', margin: '0 auto' }}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', marginBottom: 20 }}>
        <div style={{ flex: '1 1 340px' }}>
          <p className="panel-eyebrow" style={{ marginBottom: 6 }}>Atendimento</p>
          <h1 style={{ fontSize: 23, fontWeight: 700 }}>{tab === 'whatsapp' ? 'WhatsApp' : tab === 'cobrancas' ? 'Cobranças' : 'Lembretes'}</h1>
          <p style={{ fontSize: 13.5, color: 'var(--panel-text-dim)', marginTop: 6 }}>
            {tab === 'whatsapp'
              ? 'Conversas dos clientes e grupos da agência. Toda resposta enviada daqui depende de um clique seu.'
              : tab === 'cobrancas'
                ? 'Quem avisar hoje sobre pagamento, do mais urgente ao menos. O envio é seu: copie ou abra no WhatsApp.'
                : 'Configure os resumos, horários e grupos de destino das mensagens internas.'}
          </p>
        </div>
        <div className="view-tabs" role="tablist" aria-label="Áreas do atendimento">
          <button type="button" id="atendimento-tab-whatsapp" role="tab"
            aria-selected={tab === 'whatsapp'} aria-controls="atendimento-panel-whatsapp"
            className="view-tab" onClick={() => setTab('whatsapp')}>
            <MessageSquare size={16} aria-hidden="true" />WhatsApp
          </button>
          <button type="button" id="atendimento-tab-cobrancas" role="tab"
            aria-selected={tab === 'cobrancas'} aria-controls="atendimento-panel-cobrancas"
            className="view-tab" onClick={() => setTab('cobrancas')}>
            <HandCoins size={16} aria-hidden="true" />Cobranças
          </button>
          <button type="button" id="atendimento-tab-lembretes" role="tab"
            aria-selected={tab === 'lembretes'} aria-controls="atendimento-panel-lembretes"
            className="view-tab" onClick={() => setTab('lembretes')}>
            <BellRing size={16} aria-hidden="true" />Lembretes
          </button>
        </div>
      </header>

      <div id="atendimento-panel-whatsapp" role="tabpanel" aria-labelledby="atendimento-tab-whatsapp"
        hidden={tab !== 'whatsapp'}>
        {status && <IntegrationBar status={status} onChanged={load} />}
        <AtendimentoInbox configured={status?.configured ?? false} />
      </div>
      <div id="atendimento-panel-cobrancas" role="tabpanel" aria-labelledby="atendimento-tab-cobrancas"
        hidden={tab !== 'cobrancas'}>
        {tab === 'cobrancas' && <CollectionsView />}
      </div>
      <div id="atendimento-panel-lembretes" role="tabpanel" aria-labelledby="atendimento-tab-lembretes"
        hidden={tab !== 'lembretes'}>
        <RemindersManager />
      </div>
    </div>
  );
}
