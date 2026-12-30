import { useEffect, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { CalendarPlus, FolderPlus, Search, UserRound, Wallet, MessageSquare, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { NewDaily } from '../features/dailies/components/NewDaily';
import { useAuth } from '../features/auth/AuthContext';
import { PanelOverlay } from '../features/panel/PanelOverlay';
import { financeAreas } from '../features/finance/financeAreas';
import { panelNavFor } from './panelNav';
import { fetchClients } from '../features/clients/clientsService';

const normalize = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function PanelActions() {
  const [mode, setMode] = useState<'search' | 'daily' | null>(null);
  const [query, setQuery] = useState('');
  const { role, isAdmin } = useAuth();
  const navigate = useNavigate();
  const [, setParams] = useSearchParams();
  const [clients, setClients] = useState<Array<{ id: string; name: string }>>([]);
  const [clientStatus, setClientStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const searching = mode === 'search';
  useEffect(() => {
    setClients([]);
    if (!searching || !isAdmin) return;
    let active = true;
    setClientStatus('loading');
    fetchClients().then(rows => {
      if (active) { setClients(rows); setClientStatus('ready'); }
    }).catch(() => { if (active) setClientStatus('error'); });
    return () => { active = false; };
  }, [searching, isAdmin]);
  const close = () => setMode(null);
  function search() { setQuery(''); setMode('search'); }
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((!event.ctrlKey && !event.metaKey) || event.key.toLowerCase() !== 'k') return;
      if (document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      search();
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  const actions = [
    { label: 'Nova diária', icon: CalendarPlus, run: () => setMode('daily') },
    ...(isAdmin ? [{ label: 'Novo projeto', icon: FolderPlus, run: () => {
      close(); navigate('/painel/projetos', { state: { createProject: true } });
    } }] : []),
  ];
  const pages = [
    ...panelNavFor(role).flatMap(group => group.items.flatMap(({ to, label, icon, tabs }) =>
      (tabs ?? [{ to, label: '' }]).map(tab => ({
        label: tab.label && tab.label !== label ? label + ' · ' + tab.label : label, icon, run: () => { close(); navigate(tab.to); },
      })))),
    { label: 'Meu perfil', icon: UserRound, run: () => { close(); navigate('/painel/configuracoes'); } },
  ];
  const term = normalize(query.trim());
  const sections = term && isAdmin ? [
    ...financeAreas.flatMap(area => area.views.map(([value, label]) => ({
      label: 'Financeiro · ' + label, icon: Wallet, alias: area.label,
      run: () => { close(); navigate('/painel/admin/financeiro?aba=' + value); },
    }))),
    ...Object.entries({ whatsapp: 'WhatsApp', acompanhamento: 'Acompanhamento', cobrancas: 'Cobranças' })
      .map(([value, label]) => ({
        label: 'Atendimento · ' + label, icon: MessageSquare, alias: '',
        run: () => { close(); navigate('/painel/atendimento?aba=' + value); },
      })),
  ] : [];
  // Cliente só entra com algo digitado: a lista vazia continua sendo o mapa do painel.
  const people = term && isAdmin ? clients.map(({ id, name }) => ({ key: id, label: name, icon: UserRound, run: () => {
    close(); setParams(prev => { prev.set('ficha', id); return prev; });
  } })) : [];
  const groups = [
    { title: 'Ações rápidas', items: actions },
    { title: 'Clientes', items: people, limit: 5 },
    { title: 'Páginas', items: [...pages, ...sections] },
  ].map(({ title, items, limit }) => ({
    title, items: items.filter(item => normalize(item.label + ('alias' in item ? ' ' + item.alias : '')).includes(term))
      .slice(0, limit),
  }));
  const results = groups.flatMap(group => group.items);
  function moveFocus(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (!['ArrowUp', 'ArrowDown'].includes(event.key) || event.nativeEvent.isComposing) return;
    const choices = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input, .gestao-results button'));
    const index = choices.indexOf(event.target as HTMLElement);
    if (index < 0) return;
    event.preventDefault();
    choices[(index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length]?.focus();
  }

  return <>
    <button className="gestao-search" aria-label={isAdmin ? 'Buscar clientes, páginas e ações' : 'Buscar páginas e ações'} onClick={search}>
      <Search size={16} /><span>Buscar</span><kbd>Ctrl K</kbd>
    </button>
    <button className="gestao-add" onClick={() => setMode('daily')} aria-label="Nova diária">
      <CalendarPlus size={17} /><span>Nova diária</span>
    </button>
    {mode === 'daily' && createPortal(<NewDaily close={close} />, document.body)}
    {mode === 'search' && <PanelOverlay variant="modal" onClose={close} labelledBy="panel-search">
      <div className="gestao-dialog" onKeyDown={moveFocus}>
        <h2 id="panel-search">{isAdmin ? 'Clientes, páginas e ações' : 'Páginas e ações'}</h2>
        <input aria-label="Buscar páginas e ações" type="search" value={query} placeholder="Buscar por nome…"
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) results[0]?.run(); }} />
        <button className="gestao-close" aria-label="Fechar" onClick={close}><X size={18} /></button>
        <div className="gestao-results">
          {groups.map(({ title, items }) => items.length > 0 && <div key={title} role="group" aria-label={title}>
            <small>{title}</small>
            {items.map(item => <button key={'key' in item ? String(item.key) : item.label} onClick={item.run}>
              <item.icon size={17} />{item.label}
            </button>)}
          </div>)}
          {term && isAdmin && clientStatus !== 'ready' && <p role="status">
            {clientStatus === 'loading' ? 'Buscando clientes…' : 'Não foi possível carregar os clientes. Reabra a busca para tentar de novo.'}
          </p>}
          {!results.length && (!isAdmin || clientStatus === 'ready') && <p role="status">Nada encontrado com esse nome.</p>}
        </div>
      </div>
    </PanelOverlay>}
  </>;
}
