import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { gestaoV2 } from '../../../features/panel/gestao';
import { CostWorkspace } from '../../../features/finance/CostWorkspace';
import { RefreshCw } from 'lucide-react';
import { CarteiraView } from '../../../features/projects/components/CarteiraView';
import { useAdminBoardData } from '../../../features/admin/useAdminBoardData';
import { FinanceQueueAlert } from '../../../features/finance/FinanceQueueAlert';
import { FinanceLedgerView } from '../../../features/finance/FinanceLedgerView';
import { ExternalCreditsView } from '../../../features/finance/ExternalCreditsView';
import { FinancePendingView } from '../../../features/finance/FinancePendingView';
import { ClientLinksView } from '../../../features/finance/clientLinks/ClientLinksView';
import { fetchContactSuggestions, fetchExternalPayments } from '../../../features/finance/financeService';
import { ProjectDrawer } from '../../../features/projects/components/ProjectDrawer';
import { ProjectFormModal } from '../../../features/projects/components/ProjectFormModal';
import type { BoardProject } from '../../../features/projects/services/projectsService';

type FormState = { mode: 'closed' } | { mode: 'edit'; project: BoardProject; focusMonthlyDescription?: boolean };

/**
 * Financeiro — a Carteira como seção da Administração.
 *
 * A mesma view da aba Carteira, sempre em modo admin: lançar custo da empresa e
 * ligar/desligar recorrência são decisões de quem administra, e é este papel que
 * chega aqui (RequireAdmin na rota, `adminOnly` nas rotas de escrita da API).
 */
export default function AdminFinancePage() {
  const { status, projects, profiles, refresh } = useAdminBoardData();
  const [params, setParams] = useSearchParams();
  const aba = params.get('aba');
  const tab = aba === 'history' || aba === 'pending' || aba === 'links' || aba === 'credits' ||
    aba === 'payments' || (gestaoV2 && aba === 'costs') ? aba : gestaoV2 ? 'history' : 'payments';
  const setTab = (value: string) => setParams(prev => { prev.set('aba', value); return prev; });
  const [pendingCount, setPendingCount] = useState(0);
  useEffect(() => {
    Promise.all([fetchExternalPayments(), fetchContactSuggestions()]).then(([external, contacts]) => setPendingCount(
      new Set(external.items.map((item) => item.asaas_subscription_id ?? item.asaas_payment_id)).size
      + contacts.items.length)).catch(() => {});
  }, []);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>({ mode: 'closed' });
  const selectedProject = selectedProjectId
    ? projects.find((project) => project.id === selectedProjectId) ?? null
    : null;

  return (
    <>
      <header style={{ marginBottom: 20 }}>
        <p className="panel-eyebrow" style={{ marginBottom: 6 }}>
          Administração
        </p>
        <h1 style={{ fontSize: 23, fontWeight: 700 }}>Financeiro</h1>
        <p style={{ fontSize: 13.5, color: 'var(--panel-text-dim)', marginTop: 6 }}>
          Receita de projetos, mensalidades ativas, custos e a confirmação dos recebimentos do
          mês.
        </p>
      </header>
      <div className="view-tabs" role="tablist" aria-label="Áreas do financeiro" style={{ marginBottom: 20 }}>
        {([...(gestaoV2 ? [['history', 'Movimentações'], ['payments', 'Contratos'], ['costs', 'Custos']]
            : [['payments', 'Visão de pagamentos'], ['history', 'Histórico financeiro']]),
          ['credits', 'Créditos'], ['pending', pendingCount ? `Pendências (${pendingCount})` : 'Pendências'], ['links', 'Links de cobrança']] as const).map(([value, label]) =>
          <button key={value} type="button" role="tab" className="view-tab"
            id={`finance-tab-${value}`} aria-controls={`finance-panel-${value}`}
            aria-selected={tab === value} onClick={() => setTab(value)}>{label}</button>)}
      </div>
      {tab === 'costs' && <div role="tabpanel" id="finance-panel-costs" aria-labelledby="finance-tab-costs">
        <CostWorkspace initialMonth={params.get('month') || undefined}
          onMonth={month => setParams(prev => { prev.set('month', month); return prev; }, { replace: true })} />
      </div>}
      {tab === 'history' && <div role="tabpanel" id="finance-panel-history" aria-labelledby="finance-tab-history">
        <FinanceLedgerView filters={params} onFiltersChange={next => setParams(next, { replace: true })} />
      </div>}
      {tab === 'credits' && <div role="tabpanel" id="finance-panel-credits" aria-labelledby="finance-tab-credits">
        <ExternalCreditsView onChanged={() => void refresh()} />
      </div>}
      {tab === 'links' && <div role="tabpanel" id="finance-panel-links" aria-labelledby="finance-tab-links">
        <ClientLinksView />
      </div>}
      {tab === 'pending' && <div role="tabpanel" id="finance-panel-pending" aria-labelledby="finance-tab-pending">
        <FinancePendingView projects={projects} profiles={profiles}
          onProjectsChanged={() => void refresh()} onCountChange={setPendingCount} />
      </div>}

      {tab === 'payments' && status === 'loading' && (
        <div className="panel-session-loading" role="status" aria-live="polite">
          <span className="panel-session-loading__pulse" aria-hidden="true" />
          <p>Carregando a carteira…</p>
        </div>
      )}

      {tab === 'payments' && status === 'error' && (
        <div className="panel-empty">
          <p>Não foi possível carregar a carteira.</p>
          <button type="button" className="panel-btn" onClick={() => void refresh()}>
            <RefreshCw size={15} aria-hidden="true" />
            Tentar novamente
          </button>
        </div>
      )}

      {tab === 'payments' && status === 'ready' && (
        <div role="tabpanel" id="finance-panel-payments" aria-labelledby="finance-tab-payments">
          <FinanceQueueAlert />
          <CarteiraView
            projects={projects}
            profiles={profiles}
            isAdmin
            onProjectsChanged={() => void refresh()}
            onOpenProject={(project) => setSelectedProjectId(project.id)}
            onEditSubscription={(project) => setForm({ mode: 'edit', project, focusMonthlyDescription: true })}
          />
          {selectedProject && (
            <ProjectDrawer
              project={selectedProject}
              profiles={profiles}
              onClose={() => setSelectedProjectId(null)}
              onEdit={(project) => {
                setSelectedProjectId(null);
                setForm({ mode: 'edit', project });
              }}
              onChanged={() => void refresh()}
            />
          )}
          {form.mode === 'edit' && (
            <ProjectFormModal
              project={form.project}
              focusMonthlyDescription={form.focusMonthlyDescription}
              profiles={profiles}
              onClose={() => setForm({ mode: 'closed' })}
              onSaved={() => void refresh()}
            />
          )}
        </div>
      )}
    </>
  );
}
