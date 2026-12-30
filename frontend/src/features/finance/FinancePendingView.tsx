import { ClientLink } from '../clients/ClientLink';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { fetchClients } from '../clients/clientsService';
import { ConfirmDialog } from '../panel/ConfirmDialog';
import { formatCpfCnpj, formatCurrencyFromCents, formatDate } from '../panel/format';
import { useToast } from '../panel/ToastContext';
import type { BoardProject } from '../projects/services/projectsService';
import { ProjectFormModal } from '../projects/components/ProjectFormModal';
import type { ProfileRow } from '../../lib/supabase/database.types';
import { ReconcileDialog } from './reconcile/ReconcileDialog';
import { reconcileMessage } from './reconcile/messages';
import * as finance from './financeService';

const STATUS: Record<string, string> = {
  PENDING: 'Em aberto', OVERDUE: 'Em atraso', RECEIVED: 'Recebido', CONFIRMED: 'Recebido',
  RECEIVED_IN_CASH: 'Recebido', REFUNDED: 'Estornado', DELETED: 'Removida',
};
const OPEN = ['PENDING', 'OVERDUE'];
const ERRORS: Record<string, string> = {
  'asaas-recusou': 'O Asaas não confirmou o cancelamento. Confira no Asaas antes de tentar de novo.',
  'projeto-de-outro-cliente': 'Este projeto pertence a outro cliente.',
  'pagador-sem-nome': 'O Asaas não informou o nome do pagador. Vincule a um cliente existente.',
  'nada-para-cancelar': 'Não há cobrança em aberto para cancelar.',
  'email-em-uso': 'Este e-mail já está em outro cadastro.',
};

/** Uma assinatura externa aparece como um item só; as demais, cobrança a cobrança. */
interface Group { key: string; items: finance.ExternalPayment[]; main: finance.ExternalPayment }

function title(group: Group) {
  const { main } = group;
  if (main.kind === 'pix_direct') return 'Pix recebido direto na chave';
  if (main.kind === 'manual_charge') return 'Cobrança criada no Asaas';
  return main.client_id ? 'Assinatura criada no Asaas' : 'Mensalidade sem cliente atribuído';
}

export function FinancePendingView({ projects, profiles, onProjectsChanged, onCountChange }: {
  projects: BoardProject[]; profiles: ProfileRow[]; onProjectsChanged(): void; onCountChange?(count: number): void;
}) {
  const { toast } = useToast();
  const [items, setItems] = useState<finance.ExternalPayment[] | null>(null);
  const [clients, setClients] = useState<Array<{ id: string; name: string }>>([]);
  const [linking, setLinking] = useState<{ id: string; clientId: string; projectId: string } | null>(null);
  const [dialog, setDialog] = useState<{ kind: 'archive' | 'cancel'; group: Group } | null>(null);
  const [busy, setBusy] = useState(false);
  const [suggestions, setSuggestions] = useState<finance.ContactSuggestion[]>([]);
  const [reconciling, setReconciling] = useState<{ item: finance.ExternalPayment; clientId: string; clientName: string } | null>(null);
  const [newProject, setNewProject] = useState<{ item: finance.ExternalPayment; clientId: string; clientName: string } | null>(null);

  const load = useCallback(() => {
    finance.fetchExternalPayments().then((data) => setItems(data.items))
      .catch(() => toast('error', 'Não foi possível carregar as pendências.'));
    finance.fetchContactSuggestions().then((data) => setSuggestions(data.items)).catch(() => {});
  }, [toast]);
  useEffect(() => { load(); }, [load]);
  const loadClients = useCallback(() => { fetchClients().then(setClients).catch(() => {}); }, []);
  useEffect(() => { loadClients(); }, [loadClients]);

  /** Cliente criado a partir do Pix: o próximo passo é o projeto, já preenchido. */
  const createClient = async (item: finance.ExternalPayment) => {
    setBusy(true);
    try {
      const { clientId } = await finance.createClientFromExternalPayment(item.asaas_payment_id);
      toast('success', 'Cliente criado. Agora crie o projeto para atribuir o pagamento.');
      loadClients(); load();
      setNewProject({ item, clientId, clientName: item.payer_name });
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      toast('error', ERRORS[code] ?? 'Não foi possível criar o cliente.');
    } finally { setBusy(false); }
  };

  const groups = useMemo(() => {
    const byKey = new Map<string, finance.ExternalPayment[]>();
    for (const item of items ?? []) {
      const key = item.asaas_subscription_id ?? item.asaas_payment_id;
      byKey.set(key, [...(byKey.get(key) ?? []), item]);
    }
    return [...byKey].map(([key, list]) => ({ key, items: list, main: list[0]! }));
  }, [items]);
  const count = groups.length + suggestions.length;
  useEffect(() => { onCountChange?.(count); }, [count, onCountChange]);

  const run = async (action: () => Promise<unknown>, done: string): Promise<boolean> => {
    setBusy(true);
    try {
      await action();
      toast('success', done);
      setLinking(null); setDialog(null);
      load();
      return true;
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      toast('error', ERRORS[code] ?? 'Não foi possível concluir a ação.');
      return false;
    } finally { setBusy(false); }
  };

  if (!items) return <p className="cart-panel__hint">Carregando pendências…</p>;
  const suggestionList = suggestions.length > 0 && <section className="cart-panel" style={{ display: 'grid', gap: 8 }}>
    <h3 className="cart-panel__title">E-mails informados por clientes no link de pagamento</h3>
    <p className="cart-panel__hint">Já foram usados na cobrança. Salve no cadastro só se reconhecer o e-mail:
      ele também dá acesso ao portal do cliente.</p>
    {suggestions.map((s) => <div key={s.id} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <span><strong><ClientLink id={s.client_id}>{s.client_name}</ClientLink></strong> · {s.email}</span>
      <button type="button" className="panel-btn" disabled={busy}
        onClick={() => void run(() => finance.resolveContactSuggestion(s.id, 'save'), 'E-mail salvo no cadastro.')}>Salvar no cadastro</button>
      <button type="button" className="panel-btn panel-btn--ghost" disabled={busy}
        onClick={() => void run(() => finance.resolveContactSuggestion(s.id, 'discard'), 'Sugestão descartada.')}>Descartar</button>
    </div>)}
  </section>;
  if (!groups.length && !suggestions.length) {
    return <section className="cart-panel"><p className="cart-panel__hint">
      Nenhuma pendência. Pagamentos que chegarem ao Asaas sem cobrança da Tenka aparecem aqui.</p></section>;
  }

  return <div style={{ display: 'grid', gap: 14 }}>
    <p className="cart-panel__hint">Pagamentos e cobranças que chegaram ao Asaas sem passar pela Tenka.
      Pix recebido fica "a conciliar" até você dizer o que ele pagou; só então entra no total recebido.</p>
    {suggestionList}
    {groups.map((group) => {
      const { main } = group;
      const open = group.items.filter((item) => OPEN.includes(item.provider_status));
      const invoice = group.items.find((item) => item.invoice_url)?.invoice_url;
      const clientProjects = linking ? projects.filter((p) => p.client_id === linking.clientId) : [];
      return <section key={group.key} className="cart-panel" style={{ display: 'grid', gap: 10 }}>
        <header style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h3 className="cart-panel__title">{title(group)}</h3>
            <small>{main.description || 'Sem descrição'}</small>
          </div>
          <strong>{formatCurrencyFromCents(main.value_cents)}{main.kind === 'external_subscription' ? '/mês' : ''}</strong>
        </header>
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: 'var(--panel-text-dim)' }}>
          <li>Pagador: {main.payer_name || 'não informado pelo Asaas'}
            {main.payer_document ? ` · ${formatCpfCnpj(main.payer_document)}` : ''}</li>
          {main.client_name && <li>Cliente: <strong><ClientLink id={main.client_id}>{main.client_name}</ClientLink></strong>
            {main.client_match === 'document' ? ' (identificado pelo CPF/CNPJ)' : main.client_match ? ' (mesmo cadastro no Asaas)' : ''}</li>}
          {group.items.map((item) => <li key={item.asaas_payment_id}>
            {STATUS[item.provider_status] ?? item.provider_status}
            {item.payment_date ? ` em ${formatDate(item.payment_date)}` : item.due_date ? ` · vence ${formatDate(item.due_date)}` : ''}
            {group.items.length > 1 ? ` · ${formatCurrencyFromCents(item.value_cents)}` : ''}
          </li>)}
        </ul>

        {linking?.id === main.asaas_payment_id ? <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
          <label className="panel-field">Cliente
            <select className="panel-select" value={linking.clientId}
              onChange={(e) => setLinking({ ...linking, clientId: e.target.value, projectId: '' })}>
              <option value="">Escolher…</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></label>
          {main.kind !== 'pix_direct' && <label className="panel-field">Projeto
            <select className="panel-select" value={linking.projectId} disabled={!linking.clientId}
              onChange={(e) => setLinking({ ...linking, projectId: e.target.value })}>
              <option value="">Sem projeto</option>
              {clientProjects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></label>}
          <button type="button" className="panel-btn" disabled={busy || !linking.clientId}
            onClick={() => {
              const chosen = { ...linking };
              void run(() => finance.linkExternalPayment(main.asaas_payment_id, chosen.clientId, chosen.projectId || null),
                main.kind === 'pix_direct' ? 'Cliente definido.' : 'Vínculo registrado.').then((ok) => {
                if (!ok) return;
                // Pix: com o cliente escolhido, a conciliação abre em seguida.
                if (main.kind === 'pix_direct') setReconciling({ item: { ...main, client_id: chosen.clientId },
                  clientId: chosen.clientId, clientName: clients.find((c) => c.id === chosen.clientId)?.name ?? '' });
              });
            }}>{main.kind === 'pix_direct' ? 'Continuar para conciliar' : 'Salvar vínculo'}</button>
          <button type="button" className="panel-btn panel-btn--ghost" onClick={() => setLinking(null)}>Voltar</button>
        </div> : <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {main.kind === 'pix_direct' && main.client_id && <button type="button" className="panel-btn" disabled={busy}
            onClick={() => setReconciling({ item: main, clientId: main.client_id!, clientName: main.client_name ?? '' })}>
            Conciliar</button>}
          <button type="button" className="panel-btn panel-btn--ghost" disabled={busy}
            onClick={() => setLinking({ id: main.asaas_payment_id, clientId: main.client_id ?? '', projectId: '' })}>
            {main.client_id ? (main.kind === 'pix_direct' ? 'Trocar cliente' : 'Atribuir a projeto') : 'Vincular a cliente'}</button>
          {!main.client_id && main.payer_name && <button type="button" className="panel-btn panel-btn--ghost" disabled={busy}
            onClick={() => void createClient(main)}>Criar cliente com estes dados</button>}
          {open.length > 0 && main.kind !== 'pix_direct' && <button type="button" className="panel-btn panel-btn--danger"
            disabled={busy} onClick={() => setDialog({ kind: 'cancel', group })}>Cancelar no Asaas</button>}
          <button type="button" className="panel-btn panel-btn--ghost" disabled={busy}
            onClick={() => setDialog({ kind: 'archive', group })}>Arquivar</button>
          {invoice && <a href={invoice} target="_blank" rel="noreferrer" className="panel-btn panel-btn--ghost">
            <ExternalLink size={14} aria-hidden="true" /> Abrir no Asaas</a>}
        </div>}
      </section>;
    })}

    {reconciling && <ReconcileDialog item={reconciling.item} clientId={reconciling.clientId}
      clientName={reconciling.clientName}
      onClose={() => setReconciling(null)}
      onDone={() => { toast('success', 'Pagamento conciliado.'); setReconciling(null); load(); onProjectsChanged(); }}
      onCreateProject={() => { setNewProject(reconciling); setReconciling(null); }} />}

    {newProject && <ProjectFormModal project={null} profiles={profiles}
      alreadyPaidCents={newProject.item.value_cents}
      initialValues={{ clientId: newProject.clientId, clientName: newProject.clientName,
        name: newProject.clientName,
        description: `Projeto aberto a partir do Pix de ${formatCurrencyFromCents(newProject.item.value_cents)}`
          + (newProject.item.payment_date ? ` recebido em ${formatDate(newProject.item.payment_date)}.` : '.'),
        value: formatCurrencyFromCents(newProject.item.value_cents) }}
      onClose={() => setNewProject(null)}
      onSaved={(projectId) => {
        // O projeto nasce com a entrada paga pelo Pix e o restante em aberto;
        // a pendência some sem outro passo. Se não der, abre a conciliação.
        const origin = newProject;
        setNewProject(null);
        onProjectsChanged();
        if (!projectId) { setReconciling(origin); return; }
        finance.startProjectFromExternalPayment(origin.item.asaas_payment_id, projectId).then((result) => {
          toast('success', result.remainingCents > 0
            ? `Entrada de ${formatCurrencyFromCents(result.paidCents)} paga pelo Pix; faltam ${formatCurrencyFromCents(result.remainingCents)}.`
            : 'Projeto criado e Pix conciliado.');
          load(); onProjectsChanged();
        }).catch((error: unknown) => {
          toast('error', reconcileMessage(error, 'A entrada não foi registrada. Concilie pelo painel.'));
          setReconciling(origin);
        });
      }} />}

    {dialog && <ConfirmDialog
      title={dialog.kind === 'cancel' ? 'Cancelar no Asaas' : 'Arquivar pendência'}
      description={dialog.kind === 'cancel'
        ? dialog.group.main.kind === 'external_subscription'
          ? 'A assinatura é encerrada no Asaas e as cobranças em aberto dela são removidas. Cobranças já pagas ficam no histórico.'
          : 'A cobrança em aberto é removida no Asaas.'
        : 'Sai da lista de pendências e fica registrado como informação. Nada muda no Asaas.'}
      details={[{ label: 'Item', value: title(dialog.group) },
        { label: 'Valor', value: formatCurrencyFromCents(dialog.group.main.value_cents) }]}
      textField={{ label: 'Motivo', placeholder: 'Ex.: assinatura antiga, cliente já pagou por outro meio', minLength: 3 }}
      confirmLabel={dialog.kind === 'cancel' ? 'Cancelar no Asaas' : 'Arquivar'}
      tone={dialog.kind === 'cancel' ? 'danger' : 'primary'}
      warning={dialog.kind === 'cancel' ? 'O cancelamento no Asaas não pode ser desfeito por aqui.' : undefined}
      busy={busy}
      onCancel={() => setDialog(null)}
      onConfirm={(_date, note) => void run(
        () => dialog.kind === 'cancel'
          ? finance.cancelExternalPayment(dialog.group.main.asaas_payment_id, note)
          : finance.archiveExternalPayment(dialog.group.main.asaas_payment_id, note),
        dialog.kind === 'cancel' ? 'Cancelado no Asaas.' : 'Pendência arquivada.')}
    />}
  </div>;
}
