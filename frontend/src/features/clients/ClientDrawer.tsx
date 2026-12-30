import { useDraftClose } from '../panel/useDraftClose';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, FolderKanban, Mail, Phone, UserRound, X } from 'lucide-react';
import type {
  ClientWithTotals,
  CostRow,
  ProfileRow,
} from '../../lib/supabase/database.types';
import type { BoardProject } from '../projects/services/projectsService';
import { COLUMN_LABELS } from '../projects/hooks/useKanban';
import { COMPANY_LABELS } from '../projects/companies';
import { PanelOverlay } from '../panel/PanelOverlay';
import {
  formatCpfCnpj,
  formatCurrencyFromCents,
  formatDate,
  formatDateTime,
  formatPhoneNumber,
  isValidCpfCnpj,
  isValidEmail,
  isValidPhoneNumber,
  normalizeEmailInput,
} from '../panel/format';
import { useToast } from '../panel/ToastContext';
import { subscribeRealtime } from '../../lib/api/events';
import * as service from './clientsService';
import { CostList } from './CostList';
import { RepresentativesSection } from './RepresentativesSection';
import { isClientDocumentMissing } from './clientHealth';

interface ClientDrawerProps {
  client: ClientWithTotals;
  /** Todos os projetos visíveis; o drawer filtra os deste cliente. */
  projects: BoardProject[];
  profiles: ProfileRow[];
  isAdmin: boolean;
  onClose(): void;
  onChanged(): void;
}

type Tab = 'projetos' | 'cadastro';

/**
 * Ficha do cliente. A aba **Projetos** é o que resolve a duplicidade antiga:
 * cada projeto do mesmo contato vira uma seção aqui, com o financeiro e os
 * custos dele, em vez de virar outra linha na lista de leads.
 */
export function ClientDrawer({
  client,
  projects,
  profiles,
  isAdmin,
  onClose,
  onChanged,
}: ClientDrawerProps) {
  const missingDocument = isClientDocumentMissing(client.cpf_cnpj);
  const missingEmail = normalizeEmailInput(client.email) === '';
  const [tab, setTab] = useState<Tab>(missingDocument ? 'cadastro' : 'projetos');
  const [draft, setDraft] = useState({ dirty: false, saving: false });
  const { requestClose, prompt } = useDraftClose(draft.dirty, draft.saving, onClose);
  const [hideEmailWarning, setHideEmailWarning] = useState(false);

  const meus = useMemo(
    () =>
      projects
        .filter((p) => p.client_id === client.id)
        .sort((a, b) => a.created_at.localeCompare(b.created_at)),
    [projects, client.id],
  );

  return (
    <>
    <PanelOverlay variant="drawer" labelledBy="client-drawer-title" onClose={requestClose}>
      <header style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <p className="panel-eyebrow" style={{ marginBottom: 6 }}>
            Cliente
          </p>
          <h2 id="client-drawer-title" style={{ wordBreak: 'break-word' }}>
            {client.name}
            {missingDocument && (
              <span className="client-attention-dot" title="CPF/CNPJ ausente" aria-hidden="true" />
            )}
          </h2>
          <div className="client-contact">
            {client.phone && (
              <span>
                <Phone size={12} aria-hidden="true" />
                {client.phone}
              </span>
            )}
            {client.email && (
              <span>
                <Mail size={12} aria-hidden="true" />
                {client.email}
              </span>
            )}
          </div>
        </div>
        <button type="button" className="panel-iconbtn" aria-label="Fechar cliente" onClick={requestClose}>
          <X size={19} aria-hidden="true" />
        </button>
      </header>

      {missingEmail && !hideEmailWarning && (
        <div className="client-contact-warning" role="status">
          <span>Cliente sem e-mail. Avisos por e-mail não serão enviados; use os canais disponíveis.</span>
          <button type="button" className="panel-iconbtn" aria-label="Ocultar aviso de e-mail" onClick={() => setHideEmailWarning(true)}>
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      )}

      <div className="client-tabs" role="tablist" aria-label="Seções do cliente">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'projetos'}
          className={`client-tab${tab === 'projetos' ? ' is-active' : ''}`}
          onClick={() => setTab('projetos')}
        >
          <FolderKanban size={14} aria-hidden="true" />
          Projetos
          <span className="client-tab__count">{meus.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'cadastro'}
          className={`client-tab${tab === 'cadastro' ? ' is-active' : ''}`}
          onClick={() => setTab('cadastro')}
        >
          <UserRound size={14} aria-hidden="true" />
          Cadastro
          {missingDocument && (
            <span className="client-attention-dot" title="CPF/CNPJ ausente" aria-hidden="true" />
          )}
        </button>
      </div>

      {tab === 'projetos' && (
        meus.length === 0 ? (
          <p className="history__empty">Este cliente ainda não tem projetos ativos.</p>
        ) : (
          <div className="client-projects">
            {meus.map((project) => (
              <ProjectSection
                key={project.id}
                project={project}
                profiles={profiles}
              />
            ))}
          </div>
        )
      )}
      {(tab === 'cadastro' || draft.dirty || draft.saving) &&
        <div hidden={tab !== 'cadastro'}>
          <ClientForm client={client} isAdmin={isAdmin} onChanged={onChanged} onDraft={setDraft} />
        </div>}
      {tab === 'cadastro' && isAdmin && <RepresentativesSection clientId={client.id} />}
    </PanelOverlay>
    {prompt}
    </>
  );
}

/**
 * Uma seção por projeto: financeiro em cima, custos embaixo. É aqui que moram
 * o vencimento, a mensalidade e o botão de ativar — controles que na linha do
 * cliente ficariam ambíguos quando ele tem mais de um projeto.
 */
function ProjectSection({
  project,
  profiles,
}: {
  project: BoardProject;
  profiles: ProfileRow[];
}) {
  const [costs, setCosts] = useState<CostRow[]>([]);
  const competence = new Date().toISOString().slice(0, 7);

  const autor = profiles.find((p) => p.id === project.created_by)?.name ?? 'Usuário removido';

  const loadCosts = useCallback(async () => {
    try {
      setCosts(await service.fetchCosts({ projectId: project.id, competence }));
    } catch {
      setCosts([]);
    }
  }, [project.id, competence]);

  useEffect(() => {
    void loadCosts();
  }, [loadCosts]);

  // Outro admin lançando custo aparece aqui sem recarregar a página.
  useEffect(() => subscribeRealtime(['costs'], () => void loadCosts()), [loadCosts]);

  const temMensalidade = project.monthly_fee_cents > 0;

  return (
    <section className="client-project">
      <header className="client-project__head">
        <span className="history__swatch" data-postit-color={project.color_key} aria-hidden="true" />
        <div style={{ flex: 1, minWidth: 0 }}>
          <h3 className="client-project__name">{project.name}</h3>
          <span className={`leads__company leads__company--${project.company}`}>
            {COMPANY_LABELS[project.company]}
          </span>
        </div>
        {project.finalized_at ? (
          <span className="cart-status cart-status--historico">
            <span className="cart-status__dot" aria-hidden="true" />
            Histórico
          </span>
        ) : (
          <span className={`cart-status cart-status--${project.status}`}>
            <span className="cart-status__dot" aria-hidden="true" />
            {COLUMN_LABELS[project.status]}
          </span>
        )}
      </header>

      <dl className="client-project__grid">
        <div>
          <dt>Valor</dt>
          <dd>{formatCurrencyFromCents(project.value_cents)}</dd>
        </div>
        <div>
          <dt>Mensalidade</dt>
          <dd>
            {temMensalidade ? `${formatCurrencyFromCents(project.monthly_fee_cents)}/mês` : '—'}
          </dd>
        </div>
        <div>
          <dt>Entrega</dt>
          <dd>{formatDate(project.due_date)}</dd>
        </div>
        <div>
          <dt>
            <CalendarClock size={11} aria-hidden="true" /> Vencimento
          </dt>
          <dd>
            <span>{project.due_day ? `dia ${project.due_day}` : '—'}</span>
          </dd>
        </div>
        <div>
          <dt>Criado por</dt>
          <dd>{autor}</dd>
        </div>
        <div>
          <dt>Criado em</dt>
          <dd>{formatDateTime(project.created_at)}</dd>
        </div>
      </dl>

      {temMensalidade && (
        <span className={`client-project__ativa${project.subscription_active ? ' is-on' : ''}`}>
          <span className="cart-status__dot" aria-hidden="true" />
          Mensalidade {project.subscription_active ? 'ativa' : 'inativa'}
        </span>
      )}

      <div className="client-project__costs">
        <h4 className="panel-eyebrow">Custos do projeto</h4>
        <CostList costs={costs} projectId={project.id} onChanged={loadCosts} competence={competence} defaultIncurredOn={`${competence}-01`} />
      </div>
    </section>
  );
}

/** Cadastro do cliente. Salvar aqui reescreve o contato em todos os projetos. */
export function ClientForm({
  onDraft,
  client,
  isAdmin,
  onChanged,
}: {
  client: ClientWithTotals;
  isAdmin: boolean;
  onChanged(): void;
  onDraft(state: { dirty: boolean; saving: boolean }): void;
}) {
  const { toast } = useToast();
  const [name, setName] = useState(client.name);
  const [phone, setPhone] = useState(formatPhoneNumber(client.phone));
  const [email, setEmail] = useState(normalizeEmailInput(client.email));
  const [notes, setNotes] = useState(client.notes);
  const [cpfCnpj, setCpfCnpj] = useState(formatCpfCnpj(client.cpf_cnpj ?? ''));

  const originalPhone = formatPhoneNumber(client.phone);
  const originalEmail = normalizeEmailInput(client.email);
  const originalCpfCnpj = formatCpfCnpj(client.cpf_cnpj ?? '');
  const [saving, setSaving] = useState(false);

  const dirty =
    name !== client.name ||
    phone !== originalPhone ||
    email !== originalEmail ||
    notes !== client.notes ||
    cpfCnpj !== originalCpfCnpj;

  useEffect(() => { onDraft({ dirty, saving }); }, [dirty, saving, onDraft]);

  const save = async () => {
    if (!name.trim()) {
      toast('error', 'O nome do cliente não pode ficar vazio.');
      return;
    }
    const nextPhone = formatPhoneNumber(phone);
    const nextEmail = normalizeEmailInput(email);
    const nextCpfCnpj = formatCpfCnpj(cpfCnpj);
    if (nextPhone && !isValidPhoneNumber(nextPhone)) {
      toast('error', 'Telefone inválido. Informe DDD + número.');
      return;
    }
    if (nextEmail && !isValidEmail(nextEmail)) {
      toast('error', 'E-mail inválido.');
      return;
    }
    if (nextCpfCnpj && !isValidCpfCnpj(nextCpfCnpj)) {
      toast('error', 'CPF/CNPJ inválido.');
      return;
    }
    setSaving(true);
    try {
      await service.updateClient(client.id, {
        name: name.trim(),
        phone: nextPhone,
        email: nextEmail,
        notes,
        cpf_cnpj: nextCpfCnpj,
      });
      toast('success', 'Cliente atualizado nos projetos dele.');
      onChanged();
    } catch (error) {
      toast('error', error instanceof Error ? error.message : 'Falha ao salvar o cliente.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div className={`panel-field${isClientDocumentMissing(cpfCnpj) ? ' panel-field--attention' : ''}`}>
        <label htmlFor={`cli-document-${client.id}`}>
          CPF/CNPJ
          {isClientDocumentMissing(cpfCnpj) && (
            <span className="client-attention-dot" title="CPF/CNPJ ausente" aria-hidden="true" />
          )}
        </label>
        <input
          id={`cli-document-${client.id}`}
          className="panel-input"
          aria-invalid={isClientDocumentMissing(cpfCnpj)}
          value={cpfCnpj}
          disabled={!isAdmin}
          inputMode="numeric"
          placeholder="Necessário para cobrar pelo Asaas"
          onChange={(e) => setCpfCnpj(formatCpfCnpj(e.target.value))}
        />
      </div>
      <div className="panel-field">
        <label htmlFor={`cli-name-${client.id}`}>Nome</label>
        <input
          id={`cli-name-${client.id}`}
          className="panel-input"
          value={name}
          disabled={!isAdmin}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="panel-field">
        <label htmlFor={`cli-phone-${client.id}`}>Telefone</label>
        <input
          id={`cli-phone-${client.id}`}
          className="panel-input"
          value={phone}
          disabled={!isAdmin}
          inputMode="tel"
          placeholder="(11) 90000-0000"
          onChange={(e) => setPhone(formatPhoneNumber(e.target.value))}
        />
      </div>
      <div className="panel-field">
        <label htmlFor={`cli-email-${client.id}`}>E-mail</label>
        <input
          id={`cli-email-${client.id}`}
          className="panel-input"
          value={email}
          disabled={!isAdmin}
          inputMode="email"
          placeholder="cliente@email.com"
          onChange={(e) => setEmail(normalizeEmailInput(e.target.value))}
        />
      </div>
      <div className="panel-field">
        <label htmlFor={`cli-notes-${client.id}`}>Observações do cadastro</label>
        <textarea
          id={`cli-notes-${client.id}`}
          className="panel-textarea"
          rows={3}
          value={notes}
          disabled={!isAdmin}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
      {isAdmin && (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="panel-btn panel-btn--sm"
            disabled={!dirty || saving}
            onClick={() => void save()}
          >
            Salvar cliente
          </button>
        </div>
      )}
      <p style={{ fontSize: 12, color: 'var(--panel-text-faint)', lineHeight: 1.5 }}>
        Editar o contato aqui atualiza os {client.project_count} projeto
        {client.project_count === 1 ? '' : 's'} deste cliente de uma vez — inclusive o número que
        o botão <strong>Aprovação</strong> usa no WhatsApp.
      </p>
    </div>
  );
}
