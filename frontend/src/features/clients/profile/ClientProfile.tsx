import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarPlus, HandCoins, MessageCircle, X } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { subscribeRealtime } from '../../../lib/api/events';
import { NewDaily } from '../../dailies/components/NewDaily';
import { PanelOverlay } from '../../panel/PanelOverlay';
import { useDraftClose } from '../../panel/useDraftClose';
import { fetchClientOverview, type ClientOverview } from './overview';
import { moneyStatus, openCollection, openConversation, type Go, type Section } from './rules';
import { HistorySection, MoneySection, RegisterSection, SummarySection, TalkSection, WorkSection } from './sections';
import './profile.css';

const SECTIONS: Array<[Section, string]> = [
  ['resumo', 'Resumo'], ['trabalho', 'Trabalho'], ['financeiro', 'Financeiro'],
  ['conversa', 'Conversa'], ['cadastro', 'Cadastro'], ['historico', 'Histórico'],
];

/** Abre a ficha sobre qualquer tela do painel quando o endereço traz `?ficha=<cliente>`. */
export function ClientProfileHost() {
  const [params, setParams] = useSearchParams();
  const id = params.get('ficha');
  const close = useCallback(() => setParams((prev) => { prev.delete('ficha'); return prev; }, { replace: true }), [setParams]);
  return id ? <ClientProfile key={id} id={id} onClose={close} /> : null;
}

export function ClientProfile({ id, onClose }: { id: string; onClose(): void }) {
  const navigate = useNavigate();
  const [data, setData] = useState<ClientOverview | null>(null);
  const [error, setError] = useState(false);
  const [section, setSection] = useState<Section>('resumo');
  const [daily, setDaily] = useState(false);
  const [draft, setDraft] = useState({ dirty: false, saving: false });
  // Sair para outra tela também passa pela pergunta de descarte do cadastro.
  const leave = useRef(onClose);
  const { requestClose, prompt } = useDraftClose(draft.dirty, draft.saving, () => leave.current());
  const close = () => { leave.current = onClose; requestClose(); };
  const go = (target: Go) => {
    if ('section' in target) { setSection(target.section); return; }
    leave.current = () => navigate(target.to, { state: target.state });
    requestClose();
  };

  const load = useCallback(async () => {
    try { setData(await fetchClientOverview(id)); setError(false); } catch { setError(true); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let timer: number | undefined;
    // Um pagamento avisa por várias tabelas: junta tudo numa leitura.
    const stop = subscribeRealtime(['clients', 'projects', 'daily_tasks', 'wa_conversations', 'project_payments',
      'subscription_payments', 'store_charge_payments', 'client_services', 'costs'],
    () => { window.clearTimeout(timer); timer = window.setTimeout(() => void load(), 400); });
    return () => { window.clearTimeout(timer); stop(); };
  }, [load]);

  if (!data) return <PanelOverlay variant="drawer" labelledBy="client-profile-title" onClose={onClose}>
    <header className="profile-head">
      <h2 id="client-profile-title">Ficha do cliente</h2>
      <button type="button" className="panel-iconbtn" aria-label="Fechar ficha" onClick={onClose}><X size={19} /></button>
    </header>
    {error ? <p role="alert">Não foi possível abrir a ficha. <button type="button" className="panel-link"
      onClick={() => void load()}>Tentar novamente</button></p> : <p role="status">Reunindo os dados do cliente…</p>}
  </PanelOverlay>;

  const { client, people } = data;
  const status = moneyStatus(data);
  const conversation = data.followup?.conversationId ?? data.conversations[0]?.id;
  const project = data.projects.find((p) => !p.archived_at && !p.finalized_at) ?? data.projects.find((p) => !p.archived_at);
  const team = people.some((person) => person.role !== 'client');

  return <>
    <PanelOverlay variant="drawer" labelledBy="client-profile-title" onClose={close}>
      <div className="client-profile">
        <header className="profile-head">
          <div>
            <h2 id="client-profile-title">{client.name}</h2>
            <p className="profile-contact">
              {client.phone && <a href={'tel:' + client.phone.replace(/[^\d+]/g, '')}>{client.phone}</a>}
              {client.email && <a href={'mailto:' + client.email}>{client.email}</a>}
              {!client.phone && !client.email && 'Sem telefone nem e-mail'}
            </p>
            <p className="profile-tags">
              <span data-tone={status.tone}>{status.text}</span>
              {team && <span>É da equipe</span>}
              {client.archived_at && <span data-tone="urgent">Arquivado</span>}
            </p>
          </div>
          <button type="button" className="panel-iconbtn" aria-label="Fechar ficha" onClick={close}><X size={19} /></button>
        </header>
        <div className="profile-actions">
          {conversation && <button type="button" className="panel-btn" onClick={() => go(openConversation(conversation))}>
            <MessageCircle size={16} aria-hidden="true" /> Abrir conversa</button>}
          {data.collection && <button type="button" className="panel-btn" onClick={() => go(openCollection(client.id))}>
            <HandCoins size={16} aria-hidden="true" /> Ver cobrança</button>}
          {project && <button type="button" className="panel-btn" onClick={() => setDaily(true)}>
            <CalendarPlus size={16} aria-hidden="true" /> Nova diária</button>}
        </div>
        {error && <p role="alert">Os dados abaixo podem estar desatualizados. <button type="button" className="panel-link"
          onClick={() => void load()}>Atualizar</button></p>}
        <nav className="section-tabs" aria-label="Seções da ficha">
          {SECTIONS.map(([key, label]) => <button key={key} type="button" aria-current={section === key ? 'page' : undefined}
            onClick={() => setSection(key)}>{label}</button>)}
        </nav>
        {section === 'resumo' && <SummarySection data={data} go={go} />}
        {section === 'trabalho' && <WorkSection data={data} go={go} />}
        {section === 'financeiro' && <MoneySection data={data} go={go} reload={() => void load()} />}
        {section === 'conversa' && <TalkSection data={data} go={go} reload={() => void load()} />}
        {/* O cadastro em edição continua montado ao trocar de seção. */}
        {(section === 'cadastro' || draft.dirty || draft.saving) && <div hidden={section !== 'cadastro'}>
          <RegisterSection data={data} reload={() => void load()} onDraft={setDraft} /></div>}
        {section === 'historico' && <HistorySection data={data} />}
      </div>
    </PanelOverlay>
    {daily && <NewDaily projectId={project?.id} close={() => { setDaily(false); void load(); }} />}
    {prompt}
  </>;
}
