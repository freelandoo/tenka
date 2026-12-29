import { useState } from 'react';
import { ArrowUpRight, Search } from 'lucide-react';
import type { ProfileRow } from '../../../lib/supabase/database.types';
import { useToday } from '../../dailies/hooks/useToday';
import { formatDate } from '../../panel/format';
import { inProduction } from '../../panel/gestao';
import { COLUMN_LABELS } from '../hooks/useKanban';
import type { BoardProject } from '../services/projectsService';

export function ProjectsList({ projects, profiles, open }: {
  projects: BoardProject[]; profiles: ProfileRow[]; open(id: string): void;
}) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('open');
  const today = useToday();
  const names = new Map(profiles.map(person => [person.id, person.name]));
  const team = (project: BoardProject) => project.assignees.map(p => names.get(p.user_id)).filter(Boolean).join(', ');
  const matches = projects.filter(project => [project.name, project.client_name, team(project)].join(' ')
    .toLowerCase().includes(search.trim().toLowerCase()));
  const filters = [
    { id: 'open', title: 'Em produção', items: matches.filter(inProduction) },
    { id: 'late', title: 'Prazo vencido', items: matches.filter(p => inProduction(p) && p.due_date < today) },
    { id: 'done', title: 'Concluídos', items: matches.filter(p => !inProduction(p)) },
  ];
  const visible = filters.find(f => f.id === filter)!.items.sort((a,b) => a.due_date.localeCompare(b.due_date));
  return <section className="work-page" aria-label="Projetos por prazo">
    <label className="work-search"><Search size={17} />
      <input type="search" placeholder="Buscar projeto, cliente ou pessoa" aria-label="Buscar projetos"
        value={search} onChange={event => setSearch(event.target.value)} />
    </label>
    <div className="work-stages" role="group" aria-label="Situação do projeto">
      {filters.map(f => <button key={f.id} aria-pressed={f.id === filter} onClick={() => setFilter(f.id)}>
        {f.title}<b>{f.items.length}</b></button>)}
    </div>
    <div className="work-list">
      <div className="work-row work-labels"><span>Projeto</span><span>Equipe</span><span>Etapa</span><span>Prazo</span></div>
      {!visible.length && <p>Nenhum projeto nesta seleção.</p>}
      {visible.map(project => <button className="work-row" key={project.id} onClick={() => open(project.id)}>
        <span><strong>{project.name}</strong><small>{project.client_name}</small></span>
        <span>{team(project) || 'Sem atribuição'}</span>
        <span><b className="work-tag">{COLUMN_LABELS[project.status]}</b></span>
        <span className="work-next">{formatDate(project.due_date)}<ArrowUpRight size={16} /></span>
      </button>)}
    </div>
  </section>;
}
