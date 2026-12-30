import { useEffect, useState } from 'react';
import { CalendarPlus, FolderPlus, Search, UserRound, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { NewDaily } from '../features/dailies/components/NewDaily';
import { useAuth } from '../features/auth/AuthContext';
import { PanelOverlay } from '../features/panel/PanelOverlay';
import { panelNavFor } from './panelNav';

const normalize = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function PanelActions() {
  const [mode, setMode] = useState<'search' | 'daily' | null>(null);
  const [query, setQuery] = useState('');
  const { role, isAdmin } = useAuth();
  const navigate = useNavigate();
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
  const results = [
    { label: 'Nova diária', icon: CalendarPlus, run: () => setMode('daily') },
    ...(isAdmin ? [{ label: 'Novo projeto', icon: FolderPlus, run: () => {
      close(); navigate('/painel/projetos', { state: { createProject: true } });
    } }] : []),
    ...panelNavFor(role).flatMap(group => group.items.flatMap(({ to, label, icon, tabs }) =>
      (tabs ?? [{ to, label: '' }]).map(tab => ({
        label: [label, tab.label].filter(Boolean).join(' · '), icon, run: () => { close(); navigate(tab.to); },
      })))),
    { label: 'Meu perfil', icon: UserRound, run: () => { close(); navigate('/painel/configuracoes'); } },
  ].filter(item => normalize(item.label).includes(normalize(query.trim())));

  return <>
    <button className="gestao-search" aria-label="Buscar páginas e ações" onClick={search}>
      <Search size={16} /><span>Buscar</span><kbd>Ctrl K</kbd>
    </button>
    <button className="gestao-add" onClick={() => setMode('daily')} aria-label="Nova diária">
      <CalendarPlus size={17} /><span>Nova diária</span>
    </button>
    {mode === 'daily' && createPortal(<NewDaily close={close} />, document.body)}
    {mode === 'search' && <PanelOverlay variant="modal" onClose={close} labelledBy="panel-search">
      <div className="gestao-dialog">
        <h2 id="panel-search">Páginas e ações</h2>
        <input aria-label="Buscar páginas e ações" type="search" value={query} placeholder="Buscar por nome…"
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') results[0]?.run(); }} />
        <button className="gestao-close" aria-label="Fechar" onClick={close}><X size={18} /></button>
        <div className="gestao-results">
          {results.map(({ label, icon: Icon, run }) => <button key={label} onClick={run}>
            <Icon size={17} />{label}
          </button>)}
          {!results.length && <p>Nenhuma página ou ação encontrada.</p>}
        </div>
      </div>
    </PanelOverlay>}
  </>;
}
