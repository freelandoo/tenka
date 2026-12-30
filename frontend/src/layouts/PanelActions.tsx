import { useEffect, useState } from 'react';
import { CalendarPlus, FolderPlus, Search, UserRound, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { NewDaily } from '../features/dailies/components/NewDaily';
import { useAuth } from '../features/auth/AuthContext';
import { PanelOverlay } from '../features/panel/PanelOverlay';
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
  const searching = mode === 'search';
  useEffect(() => {
    if (searching && isAdmin) fetchClients().then(setClients).catch(() => setClients([]));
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
  const pages = [
    { label: 'Nova diária', icon: CalendarPlus, run: () => setMode('daily') },
    ...(isAdmin ? [{ label: 'Novo projeto', icon: FolderPlus, run: () => {
      close(); navigate('/painel/projetos', { state: { createProject: true } });
    } }] : []),
    ...panelNavFor(role).flatMap(group => group.items.flatMap(({ to, label, icon, tabs }) =>
      (tabs ?? [{ to, label: '' }]).map(tab => ({
        label: [label, tab.label].filter(Boolean).join(' · '), icon, run: () => { close(); navigate(tab.to); },
      })))),
    { label: 'Meu perfil', icon: UserRound, run: () => { close(); navigate('/painel/configuracoes'); } },
  ];
  const term = normalize(query.trim());
  // Cliente só entra com algo digitado: a lista vazia continua sendo o mapa do painel.
  const people = term ? clients.map(({ id, name }) => ({ key: id, label: name, icon: UserRound, run: () => {
    close(); setParams(prev => { prev.set('ficha', id); return prev; });
  } })) : [];
  const results = [...people, ...pages.map(page => ({ key: page.label, ...page }))]
    .filter(item => normalize(item.label).includes(term)).slice(0, term ? 12 : undefined);

  return <>
    <button className="gestao-search" aria-label={isAdmin ? 'Buscar clientes, páginas e ações' : 'Buscar páginas e ações'} onClick={search}>
      <Search size={16} /><span>Buscar</span><kbd>Ctrl K</kbd>
    </button>
    <button className="gestao-add" onClick={() => setMode('daily')} aria-label="Nova diária">
      <CalendarPlus size={17} /><span>Nova diária</span>
    </button>
    {mode === 'daily' && createPortal(<NewDaily close={close} />, document.body)}
    {mode === 'search' && <PanelOverlay variant="modal" onClose={close} labelledBy="panel-search">
      <div className="gestao-dialog">
        <h2 id="panel-search">{isAdmin ? 'Clientes, páginas e ações' : 'Páginas e ações'}</h2>
        <input aria-label="Buscar páginas e ações" type="search" value={query} placeholder="Buscar por nome…"
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') results[0]?.run(); }} />
        <button className="gestao-close" aria-label="Fechar" onClick={close}><X size={18} /></button>
        <div className="gestao-results">
          {results.map(({ key, label, icon: Icon, run }) => <button key={key} onClick={run}>
            <Icon size={17} />{label}
          </button>)}
          {!results.length && <p>Nada encontrado com esse nome.</p>}
        </div>
      </div>
    </PanelOverlay>}
  </>;
}
