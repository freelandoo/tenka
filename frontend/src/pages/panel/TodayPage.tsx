import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDownLeft, ArrowRight, ArrowUpRight, CalendarDays, Check, CircleCheck, Clock3,
  FolderKanban, RefreshCw, Repeat, UsersRound,
} from 'lucide-react';
import { useAdminBoardData } from '../../features/admin/useAdminBoardData';
import { useAuth } from '../../features/auth/AuthContext';
import { DailyFormModal } from '../../features/dailies/components/DailyFormModal';
import { useDailies } from '../../features/dailies/hooks/useDailies';
import { useToday } from '../../features/dailies/hooks/useToday';
import { dayLabel, isMine, isOverdue } from '../../features/dailies/timeline';
import { fetchFinanceLedger, type FinanceLedger } from '../../features/finance/financeService';
import { cents, formatCurrencyFromCents as money } from '../../features/panel/format';
import { AttentionBox } from '../../features/panel/AttentionBox';
import { inProduction } from '../../features/panel/gestao';
import { useToast } from '../../features/panel/ToastContext';
import { subscribeRealtime } from '../../lib/api/events';
import type { DailyTaskRow } from '../../lib/supabase/database.types';

const historyUrl = '/painel/admin/financeiro?aba=history';

function MonthMetrics({ month }: { month: string }) {
  const [summary, setSummary] = useState<FinanceLedger['summary'] | null>(null);
  const [failed, setFailed] = useState(false);
  const [revision, retry] = useState(0);
  useEffect(() => {
    let current = true;
    fetchFinanceLedger({ month, page: 1 }).then(ledger => {
      if (current) { setSummary(ledger.summary); setFailed(false); }
    }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [month, revision]);
  useEffect(() => {
    const refresh = () => retry(value => value + 1);
    window.addEventListener('focus', refresh);
    const unsubscribe = subscribeRealtime(['subscription_payments', 'project_payments', 'store_charge_payments', 'costs'], refresh);
    return () => { window.removeEventListener('focus', refresh); unsubscribe(); };
  }, []);
  if (failed) return <button className="today-retry" onClick={() => retry(value => value + 1)}>
    <RefreshCw size={16} /> Atualizar valores indisponíveis
  </button>;
  return <>
    <Link to={historyUrl + '&status=paid'}>
      <span><ArrowDownLeft /> Recebido no mês</span>
      <strong>{summary ? money(summary.received_cents) : '…'}</strong>
    </Link>
    <Link to={historyUrl + '&status=receivable'}>
      <span><Clock3 /> A receber no mês</span>
      <strong>{summary ? money(summary.receivable_cents) : '…'}</strong>
    </Link>
  </>;
}

export default function TodayPage() {
  const { profile, isAdmin } = useAuth();
  const { toast } = useToast();
  const today = useToday();
  const board = useAdminBoardData();
  const daily = useDailies(today, today, true, true);
  const [editing, setEditing] = useState<DailyTaskRow | null>(null);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const projects = board.projects.filter(inProduction).sort((a, b) => a.due_date.localeCompare(b.due_date));
  const tasks = [...daily.taskById.values()].filter(task => all || isMine(task, profile?.id ?? null));
  const open = tasks.filter(task => task.row_key === 'planejamento').sort((a, b) =>
    a.day.localeCompare(b.day) || (a.start_time || '24').localeCompare(b.start_time || '24') || a.position - b.position);
  const late = open.filter(task => isOverdue(task, today)).length;
  const done = tasks.length - open.length;
  const date = new Date(today + 'T12:00:00').toLocaleDateString('pt-BR', {
    weekday: 'long', day: 'numeric', month: 'long',
  });

  async function resolve(id: string, day?: string) {
    setBusy(true);
    const result = await daily.settle([id], day ? { action: 'reschedule', day } : { action: 'done' });
    setBusy(false);
    if (!result.ok) { toast('error', result.message || 'Falha ao atualizar a diária.'); return; }
    setEditing(null);
    toast('success', day ? 'Diária remarcada para ' + dayLabel(day) + '.' : 'Diária concluída.');
  }

  return <div className="today">
    <header className="today-head">
      <div><h1>Hoje</h1><p>{date}</p></div>
      <Link to="/painel/diarias"><CalendarDays size={17} /> Ver semana</Link>
    </header>
    <section className="today-metrics" aria-label="Resumo">
      <Link to="/painel/projetos"><span><FolderKanban /> Em produção</span>
        <strong>{board.status === 'ready' ? projects.length : '—'}</strong></Link>
      {isAdmin ? <>
        <MonthMetrics key={today.slice(0, 7)} month={today.slice(0, 7)} />
        <Link to="/painel/admin/financeiro?aba=payments"><span><Repeat /> Mensalidades ativas</span>
          <strong>{board.status === 'ready' ? money(board.projects.filter(project => project.subscription_active)
            .reduce((total, project) => total + cents(project.monthly_fee_cents), 0)) : '—'}</strong></Link>
      </> : <>
        <Link to="/painel/diarias"><span><Clock3 /> Em aberto</span>
          <strong>{daily.status === 'ready' ? open.length : '—'}</strong></Link>
        <Link to="/painel/diarias"><span><CircleCheck /> Feitas hoje</span>
          <strong>{daily.status === 'ready' ? done : '—'}</strong></Link>
      </>}
    </section>
    <div className="today-grid">
      <section className="today-box today-tasks">
        <header><h2>Diárias</h2>
          <div className="today-filter" role="group" aria-label="Responsáveis">
            <button aria-pressed={!all} onClick={() => setAll(false)}>Minhas</button>
            <button aria-pressed={all} onClick={() => setAll(true)}>Equipe</button>
          </div>
        </header>
        {daily.status === 'loading' && <p role="status">Carregando diárias…</p>}
        {daily.status === 'error' && <button className="today-retry" onClick={() => void daily.refresh()}>
          <RefreshCw size={16} /> Tentar carregar diárias novamente</button>}
        {daily.status === 'ready' && <>
          <div className="today-count" aria-live="polite">
            {late > 0 && <b>{late} em atraso</b>}
            <span>{open.length - late} para hoje</span><span>{done} {done === 1 ? 'feita' : 'feitas'} hoje</span>
          </div>
          {!open.length && <p>Nenhuma diária em aberto. Consulte a semana ou adicione uma nova diária.</p>}
          {open.map(task => {
            const overdue = isOverdue(task, today);
            const project = board.projects.find(item => item.id === task.project_id);
            const owner = task.assigned_to_team ? 'Toda a equipe' :
              board.profiles.find(person => person.id === task.assignee_id)?.name;
            return <div key={task.id} className="today-task">
              <button className="today-done" disabled={busy} aria-label={'Concluir ' + task.title}
                onClick={() => void resolve(task.id)}><Check size={16} /></button>
              <button className="today-detail" disabled={busy || board.status !== 'ready'} onClick={() => setEditing(task)}>
                <strong>{task.title}</strong>
                <small>{[project?.name, owner].filter(Boolean).join(' · ')}</small>
              </button>
              <time className={overdue ? 'is-late' : ''} dateTime={task.day}>
                {overdue ? dayLabel(task.day) : task.start_time?.slice(0, 5) ?? 'Hoje'}
              </time>
            </div>;
          })}
        </>}
        <Link className="today-more" to="/painel/diarias">Abrir quadro semanal <ArrowRight size={16} /></Link>
      </section>

      {isAdmin ? <AttentionBox /> : <section className="today-box">
        <header><h2>Ações rápidas</h2></header>
        <div className="today-actions">
          <Link to="/painel/equipe"><UsersRound /> Carga da equipe</Link>
          <Link to="/painel/projetos"><FolderKanban /> Projetos</Link>
        </div>
      </section>}

      <section className="today-box today-deliveries">
        <header><h2>Próximas entregas</h2><Link className="today-more" to="/painel/projetos">Projetos <ArrowUpRight size={16} /></Link></header>
        {board.status === 'loading' && <p role="status">Carregando projetos…</p>}
        {board.status === 'error' && <button className="today-retry" onClick={() => void board.refresh()}>
          <RefreshCw size={16} /> Tentar carregar projetos novamente</button>}
        {board.status === 'ready' && !projects.length && <p>Nenhum projeto em produção.</p>}
        {board.status === 'ready' && projects.slice(0, 4).map(project =>
          <Link className="today-project" key={project.id} to="/painel/projetos" state={{ openProjectId: project.id }}>
            <strong>{project.name}</strong><small>{project.client_name}</small>
            <time className={project.due_date < today ? 'is-late' : ''} dateTime={project.due_date}>
              {project.due_date === today ? 'Hoje' : dayLabel(project.due_date)}
            </time>
            <ArrowUpRight size={16} />
          </Link>)}
      </section>
    </div>
    {editing && <DailyFormModal task={editing} day={editing.day} rowKey={editing.row_key}
      projects={board.projects} profiles={board.profiles} currentUserId={profile?.id ?? null}
      onClose={() => setEditing(null)} onSaved={() => void daily.refresh()}
      onMoveToDate={day => resolve(editing.id, day)} />}
  </div>;
}
