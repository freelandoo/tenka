import { useEffect, useState } from 'react';
import { Link2, LoaderCircle, X } from 'lucide-react';
import type { WaConversationRow } from '../../../lib/supabase/database.types';
import { PanelOverlay } from '../../panel/PanelOverlay';
import { useToast } from '../../panel/ToastContext';
import { RepresentativeForm } from '../../whatsapp/RepresentativeForm';
import { fetchConversations, setConversationProject } from '../../whatsapp/whatsappService';
import type { FollowupItem } from './FollowupView';

type Mode = 'numero' | 'conversa';

/**
 * "Sem conversa vinculada": informar o número de quem fala pelo cliente
 * (vira representante e vincula o que já existe dele) ou escolher à mão uma
 * conversa/grupo ainda sem projeto.
 */
export function FollowupLinkDialog({ item, onClose, onLinked }: {
  item: FollowupItem;
  onClose(): void;
  onLinked(): void;
}) {
  const { toast } = useToast();
  const [mode, setMode] = useState<Mode>(item.clientId ? 'numero' : 'conversa');
  const [free, setFree] = useState<WaConversationRow[] | null>(null);
  const [conversationId, setConversationId] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchConversations()
      .then((rows) => setFree(rows.filter((c) => !c.project_id && !c.is_internal)))
      .catch(() => setFree([]));
  }, []);

  const linkConversation = async () => {
    setBusy(true);
    try {
      await setConversationProject(conversationId, item.projectId);
      toast('success', 'Conversa vinculada.');
      onLinked();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Não foi possível vincular.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PanelOverlay variant="modal" labelledBy="followup-link-title" onClose={onClose}>
      <div className="followup-link">
        <header style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 id="followup-link-title" style={{ fontSize: 18, fontWeight: 700 }}>Vincular conversa</h2>
            <p className="conv-drawer__hint">{item.clientName} · {item.projectName}</p>
          </div>
          <button type="button" className="panel-iconbtn" aria-label="Fechar" onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="followup__filters" role="group" aria-label="Como vincular">
          <button type="button" className="panel-btn panel-btn--sm" aria-pressed={mode === 'numero'}
            disabled={!item.clientId} onClick={() => setMode('numero')}>Informar número</button>
          <button type="button" className="panel-btn panel-btn--sm" aria-pressed={mode === 'conversa'}
            onClick={() => setMode('conversa')}>Escolher conversa</button>
        </div>

        {mode === 'numero' && item.clientId ? (
          <>
            <p className="conv-drawer__hint">
              O número vira representante do cliente: a conversa e os grupos dessa pessoa passam a
              contar aqui. Cobrança continua indo para o telefone do cadastro.
            </p>
            <RepresentativeForm clientId={item.clientId} submitLabel="Salvar e vincular"
              onCancel={onClose}
              onSaved={({ linkedConversations }) => {
                toast('success', linkedConversations
                  ? 'Representante salvo e conversa vinculada.'
                  : 'Representante salvo. A conversa entra quando ele escrever ou na leitura dos grupos.');
                onLinked();
              }} />
          </>
        ) : (
          <>
            {!item.clientId && (
              <p className="conv-drawer__hint">
                Projeto sem cliente cadastrado: para informar um representante, cadastre o cliente primeiro.
              </p>
            )}
            <label className="panel-field">
              <span>Conversa ou grupo sem projeto</span>
              <select className="panel-select" value={conversationId} disabled={free === null}
                onChange={(event) => setConversationId(event.target.value)}>
                <option value="">{free === null ? 'Carregando…' : free.length ? 'Escolher…' : 'Nenhuma conversa livre'}</option>
                {(free ?? []).map((c) => (
                  <option key={c.id} value={c.id}>{c.is_group ? 'Grupo · ' : ''}{c.push_name || c.phone}</option>
                ))}
              </select>
            </label>
            <div className="rep-form__actions">
              <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm" disabled={busy} onClick={onClose}>
                Cancelar
              </button>
              <button type="button" className="panel-btn panel-btn--primary panel-btn--sm"
                disabled={busy || !conversationId} onClick={() => void linkConversation()}>
                {busy
                  ? <LoaderCircle size={14} aria-hidden="true" style={{ animation: 'panel-spin 900ms linear infinite' }} />
                  : <Link2 size={14} aria-hidden="true" />}
                Vincular
              </button>
            </div>
          </>
        )}
      </div>
    </PanelOverlay>
  );
}
