import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, EyeOff, Mail, Phone, RotateCcw, UserRound } from 'lucide-react';
import type { ClientWithTotals, ProfileRow } from '../../lib/supabase/database.types';
import type { BoardProject } from '../projects/services/projectsService';
import { formatCurrencyFromCents } from '../panel/format';
import { subscribeRealtime } from '../../lib/api/events';
import { useToast } from '../panel/ToastContext';
import * as service from './clientsService';
import { ClientDrawer } from './ClientDrawer';
import { isClientDocumentMissing } from './clientHealth';

interface LeadsViewProps {
  projects: BoardProject[];
  profiles: ProfileRow[];
  isAdmin: boolean;
  /** Recarrega o board depois de mexer num projeto pelo drawer. */
  onProjectsChanged(): void;
  /** Administrador no painel novo: abre a ficha completa em vez da curta. */
  onOpenClient?(id: string): void;
}

/**
 * Leads — agora **uma linha por cliente**, não por projeto.
 *
 * Antes, dois projetos do mesmo contato viravam dois leads iguais. O cliente
 * virou entidade (migration 0014) e esta lista agrega: valor somado,
 * mensalidade ativa somada, vencimento e o estado da cobrança. Clicar abre a
 * ficha, onde cada projeto é uma seção com o financeiro e os custos dele.
 */
export function LeadsView({ projects, profiles, isAdmin, onProjectsChanged, onOpenClient }: LeadsViewProps) {
  const { toast } = useToast();
  const [busca, setBusca] = useState('');
  const [clients, setClients] = useState<ClientWithTotals[] | null>(null);
  const [archivedClients, setArchivedClients] = useState<ClientWithTotals[]>([]);
  const [erro, setErro] = useState(false);
  const [abertoId, setAbertoId] = useState<string | null>(null);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [pendingClient, setPendingClient] = useState<string | null>(null);

  const openClient = onOpenClient ?? setAbertoId;

  const load = useCallback(async () => {
    try {
      setErro(false);
      const [visible, archived] = await Promise.all([
        service.fetchClients(),
        service.fetchArchivedClients(),
      ]);
      setClients(visible);
      setArchivedClients(archived);
    } catch {
      setErro(true);
      setClients([]);
      setArchivedClients([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Projeto criado/editado muda o agregado do cliente — o SSE cobre os dois.
  useEffect(() => subscribeRealtime(['clients', 'projects'], () => void load()), [load]);

  const filtrados = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    if (!termo || !clients) return clients ?? [];
    return clients.filter((c) =>
      [c.name, c.phone, c.email].join(' ').toLowerCase().includes(termo),
    );
  }, [clients, busca]);

  const ocultosFiltrados = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    if (!termo) return archivedClients;
    return archivedClients.filter((c) =>
      [c.name, c.phone, c.email].join(' ').toLowerCase().includes(termo),
    );
  }, [archivedClients, busca]);

  const runClientAction = async (id: string, fn: () => Promise<void>) => {
    setPendingClient(id);
    try {
      await fn();
      await load();
      onProjectsChanged();
      toast('success', 'Cliente atualizado.');
    } catch (error) {
      toast('error', error instanceof Error ? error.message : 'Falha ao atualizar o cliente.');
    } finally {
      setPendingClient(null);
    }
  };

  const aberto =
    clients?.find((c) => c.id === abertoId)
    ?? archivedClients.find((c) => c.id === abertoId)
    ?? null;

  return (
    <section className="leads" aria-labelledby="leads-title">
      <header className="leads__head">
        <div className="cart-panel__head" style={{ margin: 0 }}>
          <UserRound size={17} aria-hidden="true" />
          <h2 id="leads-title" className="cart-panel__title">
            Clientes
          </h2>
          <span className="history__count">{clients?.length ?? 0}</span>
        </div>
        <input
          className="panel-input leads__search"
          type="search"
          placeholder="Buscar por cliente, telefone, e-mail…"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          aria-label="Buscar clientes"
        />
      </header>

      {clients === null ? (
        <p className="history__empty">Carregando clientes…</p>
      ) : erro ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <p style={{ fontSize: 13, color: 'var(--panel-danger)' }}>Falha ao carregar os clientes.</p>
          <button type="button" className="panel-btn panel-btn--sm" onClick={() => void load()}>
            Tentar de novo
          </button>
        </div>
      ) : clients.length === 0 ? (
        <p className="history__empty">
          Nenhum cliente ainda. Crie um projeto (aba <strong>Kanban</strong>) — o cliente informado
          no formulário vira uma ficha aqui automaticamente.
        </p>
      ) : filtrados.length === 0 ? (
        <p className="history__empty">Nenhum cliente corresponde à busca.</p>
      ) : (
        <div className="leads__rows" role="table">
          <div className="leads__row leads__row--head" role="row">
            <span role="columnheader">Cliente</span>
            <span role="columnheader">Contato</span>
            <span role="columnheader">Projetos</span>
            <span role="columnheader" style={{ textAlign: 'right' }}>
              Valor
            </span>
            <span role="columnheader" style={{ textAlign: 'right' }}>
              Mensalidade
            </span>
            <span role="columnheader" style={{ textAlign: 'center' }}>
              Vencimento
            </span>
            <span role="columnheader" style={{ textAlign: 'center' }}>
              Ativa
            </span>
            <span role="columnheader" />
          </div>

          {filtrados.map((c) => {
            const missingDocument = isClientDocumentMissing(c.cpf_cnpj);
            // Um único projeto com mensalidade → o botão da linha é claro.
            return (
              <div key={c.id} className="leads__row" role="row">
                <button
                  type="button"
                  className="leads__open"
                  onClick={() => openClient(c.id)}
                  aria-label={`Abrir ficha de ${c.name}${missingDocument ? ', CPF ou CNPJ ausente' : ''}`}
                >
                  <span className="leads__client" role="cell">
                    {c.name}
                    {missingDocument && (
                      <span
                        className="client-attention-dot"
                        title="CPF/CNPJ ausente"
                        aria-hidden="true"
                      />
                    )}
                  </span>

                  <span className="leads__contact" role="cell">
                    {c.phone && (
                      <span className="leads__contact-item">
                        <Phone size={12} aria-hidden="true" />
                        {c.phone}
                      </span>
                    )}
                    {c.email && (
                      <span className="leads__contact-item">
                        <Mail size={12} aria-hidden="true" />
                        {c.email}
                      </span>
                    )}
                    {!c.phone && !c.email && <span className="history__muted">—</span>}
                  </span>

                  <span className="leads__projcount" role="cell">
                    {c.project_count === 0 ? (
                      <span className="history__muted">nenhum</span>
                    ) : (
                      `${c.project_count} projeto${c.project_count === 1 ? '' : 's'}`
                    )}
                  </span>

                  <span className="leads__value" role="cell">
                    {formatCurrencyFromCents(c.total_value_cents)}
                  </span>

                  <span className="leads__fee" role="cell">
                    {c.active_fee_cents > 0 ? (
                      `${formatCurrencyFromCents(c.active_fee_cents)}/mês`
                    ) : (
                      <span className="history__muted">—</span>
                    )}
                  </span>

                  <span className="leads__due" role="cell">
                    {c.due_day ? `dia ${c.due_day}` : <span className="history__muted">—</span>}
                  </span>
                </button>

                <span className="leads__ativa-cell" role="cell">
                  {c.fee_count === 0 ? (
                    <span className="history__muted">—</span>
                  ) : (
                    <span className={`leads__ativa${c.active_fee_count > 0 ? ' leads__ativa--on' : ''}`}>
                      {c.fee_count === 1
                        ? (c.active_fee_count > 0 ? 'Ativa' : 'Inativa')
                        : `${c.active_fee_count}/${c.fee_count} ativas`}
                    </span>
                  )}
                </span>
                <span className="leads__actions" role="cell">
                  {isAdmin && (
                    <button
                      type="button"
                      className="panel-iconbtn leads__icon-action"
                      title="Ocultar cliente"
                      aria-label={`Ocultar ${c.name}`}
                      disabled={pendingClient === c.id}
                      onClick={() => void runClientAction(c.id, () => service.archiveClient(c.id))}
                    >
                      <EyeOff size={15} aria-hidden="true" />
                    </button>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {ocultosFiltrados.length > 0 && (
        <details
          className="leads-archived"
          open={archivedOpen}
          onToggle={(event) => setArchivedOpen(event.currentTarget.open)}
        >
          <summary>
            <span>
              <EyeOff size={14} aria-hidden="true" />
              Ocultos
              <strong>{ocultosFiltrados.length}</strong>
            </span>
            <ChevronDown size={15} aria-hidden="true" />
          </summary>
          <div className="leads__rows leads__rows--archived" role="table">
            {ocultosFiltrados.map((c) => (
              <div key={c.id} className="leads__row leads__row--archived" role="row">
                <button
                  type="button"
                  className="leads__open"
                  onClick={() => openClient(c.id)}
                  aria-label={`Abrir ficha oculta de ${c.name}`}
                >
                  <span className="leads__client" role="cell">{c.name}</span>
                  <span className="leads__contact" role="cell">
                    {c.phone && (
                      <span className="leads__contact-item">
                        <Phone size={12} aria-hidden="true" />
                        {c.phone}
                      </span>
                    )}
                    {c.email && (
                      <span className="leads__contact-item">
                        <Mail size={12} aria-hidden="true" />
                        {c.email}
                      </span>
                    )}
                    {!c.phone && !c.email && <span className="history__muted">—</span>}
                  </span>
                  <span className="leads__projcount" role="cell">
                    {c.project_count === 0 ? (
                      <span className="history__muted">nenhum</span>
                    ) : (
                      `${c.project_count} projeto${c.project_count === 1 ? '' : 's'}`
                    )}
                  </span>
                  <span className="leads__value" role="cell">
                    {formatCurrencyFromCents(c.total_value_cents)}
                  </span>
                  <span className="leads__fee" role="cell">
                    {c.active_fee_cents > 0 ? (
                      `${formatCurrencyFromCents(c.active_fee_cents)}/mês`
                    ) : (
                      <span className="history__muted">—</span>
                    )}
                  </span>
                  <span className="leads__due" role="cell">
                    {c.due_day ? `dia ${c.due_day}` : <span className="history__muted">—</span>}
                  </span>
                </button>
                <span className="leads__ativa-cell" role="cell">
                  {c.fee_count === 0 ? (
                    <span className="history__muted">—</span>
                  ) : (
                    <span className={`leads__ativa${c.active_fee_count > 0 ? ' leads__ativa--on' : ''}`}>
                      {c.fee_count === 1
                        ? (c.active_fee_count > 0 ? 'Ativa' : 'Inativa')
                        : `${c.active_fee_count}/${c.fee_count} ativas`}
                    </span>
                  )}
                </span>
                <span className="leads__actions" role="cell">
                  {isAdmin && (
                    <button
                      type="button"
                      className="panel-iconbtn leads__icon-action"
                      title="Restaurar cliente"
                      aria-label={`Restaurar ${c.name}`}
                      disabled={pendingClient === c.id}
                      onClick={() => void runClientAction(c.id, () => service.restoreClient(c.id))}
                    >
                      <RotateCcw size={15} aria-hidden="true" />
                    </button>
                  )}
                </span>
              </div>
            ))}
          </div>
        </details>
      )}

      {aberto && (
        <ClientDrawer
          client={aberto}
          projects={projects}
          profiles={profiles}
          isAdmin={isAdmin}
          onClose={() => setAbertoId(null)}
          onChanged={() => {
            onProjectsChanged();
            void load();
          }}
        />
      )}
    </section>
  );
}
