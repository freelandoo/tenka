import { ClientLink } from '../../features/clients/ClientLink';
import { useDraftClose } from '../../features/panel/useDraftClose';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, RefreshCw, Search, X } from 'lucide-react';
import { fetchClients } from '../../features/clients/clientsService';
import { fetchSiteLeads, LEAD_STATUS, updateSiteLead, type LeadStatus, type SiteLead } from '../../features/clients/siteLeadsService';
import { fetchProfiles } from '../../features/projects/services/projectsService';
import { useToday } from '../../features/dailies/hooks/useToday';
import { useAuth } from '../../features/auth/AuthContext';
import { formatCurrencyFromCents as money, formatDateTime, parseCurrencyToCents } from '../../features/panel/format';
import { PanelOverlay } from '../../features/panel/PanelOverlay';
import { useToast } from '../../features/panel/ToastContext';
import { apiRequest } from '../../lib/api/client';
import { originLabel } from '../../config/waOrigin';

type Data = Awaited<ReturnType<typeof fetchSiteLeads>>;
const company = (lead: SiteLead) => lead.company?.trim() || lead.name;
const stages = Object.entries(LEAD_STATUS);
const origin = (lead: SiteLead) => lead.origin_code ? originLabel(lead.origin_code) : lead.page_path || 'Origem desconhecida';

export default function CommercialPage() {
  const [data, setData] = useState<Data>();
  const [error, setError] = useState(false);
  const [stage, setStage] = useState('');
  const [search, setSearch] = useState('');
  const [current, setCurrent] = useState<SiteLead>();
  const load = useCallback(async () => {
    try { setData(await fetchSiteLeads()); setError(false); }
    catch { setError(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const leads = data?.leads ?? [];
  const matches = leads.filter(lead => [company(lead), lead.name, lead.email, lead.phone, origin(lead)].join(' ')
    .toLowerCase().includes(search.trim().toLowerCase()));
  const visible = matches.filter(lead => !stage || lead.status === stage);
  return <div className="work-page">
    <header className="work-top">
      <div><h1>Comercial</h1><p>Da primeira conversa ao início do projeto.</p></div>
      <button className="panel-btn" onClick={() => void load()}><RefreshCw size={16} /> Atualizar</button>
    </header>
    {error && <p role="alert">Falha ao atualizar as oportunidades. Tente novamente.</p>}
    {!data && !error && <p role="status">Carregando oportunidades…</p>}
    {data && <>
      <div className="work-toolbar">
        <label className="work-search"><Search size={17} /><input aria-label="Buscar oportunidades"
          placeholder="Buscar empresa, contato ou origem" value={search} onChange={e => setSearch(e.target.value)} /></label>
        <span>{leads.length} contatos recentes · limite de 200</span>
      </div>
      <div className="work-stages" role="group" aria-label="Etapas comerciais">
        {[['', 'Todos'], ...stages].map(([value, label]) => <button key={value} aria-pressed={stage === value}
          onClick={() => setStage(value)}>{label}<b>{value ? matches.filter(l => l.status === value).length : matches.length}</b></button>)}
      </div>
      <div className="work-list">
        <div className="work-row work-labels"><span>Empresa e contato</span><span>Origem</span><span>Etapa</span><span>Próxima ação</span></div>
        {!visible.length && <p>Nenhuma oportunidade nesta seleção.</p>}
        {visible.map(lead => <button className="work-row" key={lead.id} onClick={() => setCurrent(lead)}>
          <span><strong>{company(lead)}</strong><small>{lead.name} · {formatDateTime(lead.created_at)}</small></span>
          <span>{origin(lead)}</span>
          <span><b className="work-tag">{LEAD_STATUS[lead.status]}</b>{lead.value_cents != null && <small>{money(lead.value_cents)}</small>}</span>
          <span className="work-next">{lead.converted_project_id ? 'Ver projeto' : ['proposta','venda'].includes(lead.status)
            ? 'Preparar projeto' : 'Ver oportunidade'} <ArrowUpRight size={16} /></span>
        </button>)}
      </div>
      {data.unidentified > 0 && <p>{data.unidentified} conversas sem origem identificada no WhatsApp.</p>}
    </>}
    {current && <Opportunity lead={current} close={() => setCurrent(undefined)}
      refresh={() => { setCurrent(undefined); void load(); }} />}
  </div>;
}

function Opportunity({ lead, close, refresh }: { lead: SiteLead; close(): void; refresh(): void }) {
  const { toast } = useToast();
  const [stage, setStage] = useState(lead.status);
  const [busy, setBusy] = useState(false);
  const [prepare, setPrepare] = useState(false);
  const [amountText, setAmountText] = useState(lead.value_cents != null
    ? (lead.value_cents / 100).toFixed(2).replace('.', ',') : '');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const amount = parseCurrencyToCents(String(form.get('amount') ?? ''));
    if (stage === 'venda' && amount == null) { toast('error', 'Confira o valor da venda.'); return; }
    setBusy(true);
    try {
      await updateSiteLead(lead.id, { status: stage, lossReason: String(form.get('reason') ?? ''), valueCents: amount ?? undefined });
      toast('success', 'Etapa atualizada.'); refresh();
    } catch { toast('error', 'Atualize a oportunidade e tente novamente.'); }
    finally { setBusy(false); }
  }
  const [reason, setReason] = useState(lead.loss_reason);
  const changed = stage !== lead.status || reason !== lead.loss_reason
    || amountText !== (lead.value_cents != null ? (lead.value_cents / 100).toFixed(2).replace('.', ',') : '');
  const { requestClose, prompt } = useDraftClose(changed, busy, close);
  if (prepare) return <Conversion lead={lead} initialAmount={amountText} close={() => setPrepare(false)} refresh={refresh} />;
  return <><PanelOverlay variant="drawer" labelledBy="op-title" onClose={requestClose}>
    <div className="work-form">
      <header className="work-top"><h2 id="op-title">{company(lead)}</h2>
        <button aria-label="Fechar" disabled={busy} onClick={requestClose}><X /></button></header>
      <p>{[lead.name,lead.email,lead.phone].filter(Boolean).join(' · ')}</p>
      <p>{origin(lead)} · {formatDateTime(lead.created_at)}</p>
      {lead.client_id && <p><ClientLink id={lead.client_id}>Já é cliente: abrir ficha</ClientLink></p>}
      {lead.message && <blockquote>{lead.message}</blockquote>}
      {lead.converted_project_id ? <>
        <p>Venda registrada {lead.value_cents != null && '· ' + money(lead.value_cents)}</p>
        <Link className="panel-btn panel-btn--primary" to="/painel/projetos" state={{openProjectId: lead.converted_project_id}}>Abrir projeto</Link>
        {lead.first_daily_id && lead.first_daily_day &&
          <Link className="panel-btn" to="/painel/diarias" state={{openDaily: { id: lead.first_daily_id, day: lead.first_daily_day }}}>Abrir primeira diária</Link>}
      </> : <>
        <form onSubmit={save} className="work-form">
          <label>Etapa<select className="panel-select" value={stage} onChange={e => setStage(e.target.value as LeadStatus)}>
            {stages.map(([key,label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          {stage === 'perdido' && <label>Motivo da perda<input className="panel-input" name="reason" required maxLength={300} value={reason} onChange={event => setReason(event.target.value)} /></label>}
          {stage === 'venda' && <label>Valor da venda (R$)<input className="panel-input" name="amount" required inputMode="decimal"
            value={amountText} onChange={e => setAmountText(e.target.value)} /></label>}
          <button className="panel-btn" disabled={busy}>Salvar etapa</button>
        </form>
        {['proposta','venda'].includes(lead.status) && stage === lead.status &&
          <button className="panel-btn panel-btn--primary" disabled={busy} onClick={() => setPrepare(true)}>Preparar projeto</button>}
      </>}
    </div>
  </PanelOverlay>{prompt}</>;
}

function Conversion({ lead, initialAmount, close, refresh }: { lead: SiteLead; initialAmount: string; close(): void; refresh(): void }) {
  const { profile } = useAuth();
  const today = useToday();
  const { toast } = useToast();
  const [options, setOptions] = useState<{ clients: Awaited<ReturnType<typeof fetchClients>>; profiles: Awaited<ReturnType<typeof fetchProfiles>> }>();
  const [clientId, setClientId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    Promise.all([fetchClients(), fetchProfiles()]).then(([clients, profiles]) =>
      setOptions({ clients, profiles: profiles.filter(person => person.active) }))
      .catch(() => setError('Não foi possível abrir clientes e responsáveis. Volte e tente novamente.'));
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const field = (key: string) => String(form.get(key) ?? '').trim();
    const valueCents = parseCurrencyToCents(field('amount'));
    if (valueCents == null || !/^[\d.,\s]+$/.test(field('amount'))) return setError('Confira o valor contratado.');
    if (field('taskDay') > field('dueDate')) return setError('Programe a primeira diária até a entrega.');
    setBusy(true); setError('');
    try {
      const result = await apiRequest<{ reused: boolean }>('/admin/leads/' + lead.id + '/convert', {
        method: 'POST', body: { name: field('project'), task: field('task'), taskDay: field('taskDay'),
          dueDate: field('dueDate'), ownerId: field('owner'), valueCents, accepted: form.has('accepted'),
          clientId: clientId === 'new' ? null : clientId, newClientName: field('client') },
      });
      toast('success', result.reused ? 'Esta proposta já tinha um projeto.' : 'Projeto e diária criados. Abra a venda para conferir.');
      refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Falha ao criar projeto.'); }
    finally { setBusy(false); }
  }
  const [dirty, setDirty] = useState(false);
  const { requestClose, prompt } = useDraftClose(dirty, busy, close);
  return <><PanelOverlay variant="drawer" closeButton labelledBy="conversion-title" onClose={requestClose}>
    <form className="work-form" onChange={() => setDirty(true)} onSubmit={submit}>
      <h2 id="conversion-title">Preparar projeto</h2>
      <p>{company(lead)} · {lead.name}</p>
      {options && <>
        <label>Cliente<select className="panel-select" required value={clientId} onChange={e => setClientId(e.target.value)}>
          <option value="">Escolha a conta</option>
          {options.clients.map(c => <option key={c.id} value={c.id}>{c.name} · {c.email || c.phone || c.id.slice(0, 8)}</option>)}
          <option value="new">Cadastrar novo cliente</option>
        </select></label>
        {clientId === 'new' && <label>Nome do cliente<input className="panel-input" name="client" required maxLength={120} defaultValue={company(lead)} /></label>}
        <label>Nome do projeto<input className="panel-input" required maxLength={120} name="project" /></label>
        <label>Valor contratado (R$)<input className="panel-input" required name="amount" inputMode="decimal"
          defaultValue={initialAmount} /></label>
        <label>Responsável<select className="panel-select" required name="owner" defaultValue={profile?.id}>
          {options.profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select></label>
        <label>Entrega prevista<input className="panel-input" type="date" required min={today} name="dueDate" /></label>
        <label>Primeira diária<input className="panel-input" required maxLength={120} name="task" defaultValue="Alinhar escopo e próximos passos" /></label>
        <label>Data da diária<input className="panel-input" type="date" required min={today} name="taskDay" defaultValue={today} /></label>
        <label className="work-consent"><input type="checkbox" name="accepted" required /> Confirmo que o cliente aceitou esta proposta.</label>
        <p>O cadastro não envia mensagem, cria acesso ou emite cobrança.</p>
      </>}
      {error && <p role="alert">{error}</p>}
      {!options && !error && <p role="status">Carregando dados…</p>}
      <button className="panel-btn panel-btn--primary" disabled={busy || !options}>Criar projeto e diária</button>
      <button className="panel-btn" type="button" disabled={busy} onClick={requestClose}>Voltar</button>
    </form>
  </PanelOverlay>{prompt}</>;
}
