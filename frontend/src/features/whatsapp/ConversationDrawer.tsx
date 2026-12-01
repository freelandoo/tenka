import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FolderKanban, LoaderCircle, UserCheck, UserMinus, X } from 'lucide-react';
import type { ProfileRow, WaConversationRow } from '../../lib/supabase/database.types';
import { PanelOverlay } from '../panel/PanelOverlay';
import { useToast } from '../panel/ToastContext';
import { fetchProfiles } from '../projects/services/projectsService';
import * as service from './whatsappService';
import type { ConversationDetails, ConversationParticipant } from './whatsappService';

const ROLE_LABEL: Record<ConversationParticipant['role'], string> = {
  tenka: 'Tenka', equipe: 'Equipe', cliente: 'Cliente', desconhecido: 'Não identificado',
};
const STATUS_LABEL: Record<string, string> = {
  inicio: 'Início', em_andamento: 'Em produção', finalizado: 'Entregue',
};

function formatPhone(value: string): string {
  const d = value.replace(/\D/g, '');
  const local = d.startsWith('55') && d.length > 11 ? d.slice(2) : d;
  if (local.length === 11) return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  if (local.length === 10) return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  return value;
}

interface Props {
  conversation: WaConversationRow;
  title: string;
  onClose(): void;
}

/**
 * Ficha da conversa: projeto vinculado e quem está nela. Marcar alguém como
 * equipe faz a resposta dessa pessoa no grupo contar como nossa no
 * Acompanhamento — é o que evita "cliente aguardando" falso.
 */
export function ConversationDrawer({ conversation, title, onClose }: Props) {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [details, setDetails] = useState<ConversationDetails | null>(null);
  const [error, setError] = useState(false);
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [marking, setMarking] = useState<string | null>(null);
  const [profileId, setProfileId] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(false);
      setDetails(await service.fetchConversationDetails(conversation.id));
    } catch {
      setError(true);
    }
  }, [conversation.id]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    fetchProfiles().then((rows) => setProfiles(rows.filter((p) => p.active && p.role !== 'client')))
      .catch(() => setProfiles([]));
  }, []);

  const run = async (action: () => Promise<void>, ok: string) => {
    setBusy(true);
    try {
      await action();
      toast('success', ok);
      setMarking(null);
      setProfileId('');
      await load();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Não foi possível salvar.');
    } finally {
      setBusy(false);
    }
  };

  const people = details?.participants ?? [];

  return (
    <PanelOverlay variant="drawer" labelledBy="conversation-drawer-title" onClose={onClose}>
      <header style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <p className="panel-eyebrow" style={{ marginBottom: 6 }}>
            {conversation.is_group ? 'Grupo do WhatsApp' : 'Conversa'}
          </p>
          <h2 id="conversation-drawer-title" style={{ overflowWrap: 'anywhere' }}>{title}</h2>
        </div>
        <button type="button" className="panel-iconbtn" aria-label="Fechar" onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </button>
      </header>

      <section className="panel-drawer__section" aria-labelledby="conv-project">
        <h3 id="conv-project" className="conv-drawer__heading">Cliente e projeto</h3>
        {details === null && !error && <p className="conv-drawer__hint">Carregando…</p>}
        {error && <p className="conv-drawer__hint">Não foi possível carregar os detalhes.</p>}
        {details && (details.project ? (
          <div className="conv-drawer__project">
            <strong>{details.project.clientName}</strong>
            <span>{details.project.name} · {STATUS_LABEL[details.project.status] ?? details.project.status}</span>
            <button type="button" className="panel-btn panel-btn--sm"
              onClick={() => navigate('/painel/projetos', { state: { openProjectId: details.project!.id } })}>
              <FolderKanban size={14} aria-hidden="true" /> Abrir projeto
            </button>
          </div>
        ) : (
          <p className="conv-drawer__hint">
            Sem projeto vinculado. O vínculo é automático quando o telefone de um cliente
            aparece na conversa ou no grupo.
          </p>
        ))}
      </section>

      <section className="panel-drawer__section" aria-labelledby="conv-people">
        <h3 id="conv-people" className="conv-drawer__heading">
          {conversation.is_group ? `Pessoas no grupo${details ? ` (${people.length})` : ''}` : 'Contato'}
        </h3>
        {details?.source === 'mensagens' && (
          <p className="conv-drawer__hint">
            WhatsApp indisponível agora: mostrando só quem já escreveu aqui.
          </p>
        )}
        {conversation.is_group && (
          <p className="conv-drawer__hint">
            Quem é da equipe tem a resposta contada como nossa no Acompanhamento. Números
            verificados no resumo pessoal já entram sozinhos.
          </p>
        )}
        <ul className="conv-drawer__people">
          {people.map((person) => (
            <li key={person.memberKey} className={`conv-person conv-person--${person.role}`}>
              <div className="conv-person__who">
                <strong>{person.label}</strong>
                <span>{formatPhone(person.phone)}</span>
              </div>
              <span className="conv-person__role">
                {ROLE_LABEL[person.role]}
                {person.role === 'equipe' && person.teamSource === 'automatico' && ' · automático'}
              </span>
              {conversation.is_group && (person.role === 'cliente' || person.role === 'desconhecido') && marking !== person.memberKey && (
                <button type="button" className="panel-btn panel-btn--sm" disabled={busy}
                  onClick={() => { setMarking(person.memberKey); setProfileId(''); }}>
                  <UserCheck size={14} aria-hidden="true" /> É da equipe
                </button>
              )}
              {person.role === 'equipe' && person.teamSource === 'manual' && (
                <button type="button" className="panel-btn panel-btn--sm" disabled={busy}
                  onClick={() => void run(() => service.unmarkTeamNumber(person.memberKey), 'Número removido da equipe.')}>
                  <UserMinus size={14} aria-hidden="true" /> Não é da equipe
                </button>
              )}
              {marking === person.memberKey && (
                <div className="conv-person__mark">
                  <label className="panel-field">
                    <span>Qual usuário? <small>(opcional)</small></span>
                    <select className="panel-select" value={profileId}
                      onChange={(event) => setProfileId(event.target.value)}>
                      <option value="">Sem usuário vinculado</option>
                      {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm" disabled={busy}
                      onClick={() => setMarking(null)}>Cancelar</button>
                    <button type="button" className="panel-btn panel-btn--primary panel-btn--sm" disabled={busy}
                      onClick={() => void run(() => service.markTeamNumber(person.phone, profileId || null),
                        'Número marcado como equipe.')}>
                      {busy && <LoaderCircle size={14} aria-hidden="true" style={{ animation: 'panel-spin 900ms linear infinite' }} />}
                      Confirmar
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>
    </PanelOverlay>
  );
}
