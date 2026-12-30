import { gestaoV2 } from '../../panel/gestao';
import { PanelOverlay } from '../../panel/PanelOverlay';
import { useDraftClose } from '../../panel/useDraftClose';
import { useEffect, useMemo, useState } from 'react';
import { fetchClients } from '../../clients/clientsService';
import { formatCurrencyFromCents, formatDate } from '../../panel/format';
import { useToast } from '../../panel/ToastContext';
import * as finance from '../financeService';
import { grossUp } from '../../../store/catalog';

const ERRORS: Record<string, string> = {
  'itens-indisponiveis': 'Uma das cobranças mudou ou entrou em outro link. Atualize a lista.',
  'cliente-inexistente': 'Cliente não encontrado.',
};

/**
 * Montar um link de cobrança: escolhe o cliente, marca as cobranças dele
 * (etapas, mensalidades, serviços) e gera o link para enviar.
 *
 * Em Atendimento → Cobranças o cliente vem fixo (`fixedClient`) e já chegam
 * marcados os itens que vencem até `preselectUntil`.
 */
export function NewClientLink({ onCreated, onCancel, fixedClient, preselectUntil }: {
  onCreated(url: string): void; onCancel(): void;
  fixedClient?: { id: string; name: string };
  preselectUntil?: string;
}) {
  const { toast } = useToast();
  const [clients, setClients] = useState<Array<{ id: string; name: string }>>([]);
  const [clientId, setClientId] = useState(fixedClient?.id ?? '');
  const [candidates, setCandidates] = useState<finance.ClientLinkCandidate[] | null>(null);
  const [excluded, setExcluded] = useState<finance.ClientLinkExcluded[]>([]);
  const [feeBps, setFeeBps] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [paid, setPaid] = useState<finance.ClientLinkPaid[]>([]);
  const [shownPaid, setShownPaid] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [maxInstallments, setMaxInstallments] = useState(6);

  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  const [clientsFailed, setClientsFailed] = useState(false);
  const [dirty, setDirty] = useState(false);
  const { requestClose, prompt } = useDraftClose(dirty, busy, onCancel);

  useEffect(() => {
    if (fixedClient) return;
    let active = true;
    setClientsFailed(false);
    fetchClients().then(rows => { if (active) setClients(rows); })
      .catch(() => { if (active) setClientsFailed(true); });
    return () => { active = false; };
  }, [fixedClient, retry]);

  useEffect(() => {
    let active = true;
    setFailed(false);
    setSelected(new Set()); setCandidates(null); setExcluded([]); setPaid([]); setShownPaid(new Set());
    if (!clientId) return;
    finance.fetchClientLinkCandidates(clientId).then(({ items, excluded: out, paid: done, cardFeeBps }) => {
      if (!active) return;
      setCandidates(items); setExcluded(out); setFeeBps(cardFeeBps); setPaid(done ?? []);
      if (preselectUntil) {
        setSelected(new Set(items.filter((c) => c.dueDate && c.dueDate <= preselectUntil).map((c) => c.key)));
      }
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [clientId, preselectUntil, retry]);

  const byProject = useMemo(() => {
    const groups = new Map<string, finance.ClientLinkCandidate[]>();
    for (const item of candidates ?? []) groups.set(item.projectName, [...(groups.get(item.projectName) ?? []), item]);
    return [...groups];
  }, [candidates]);
  const chosen = (candidates ?? []).filter((c) => selected.has(c.key));
  const total = chosen.reduce((sum, c) => sum + c.amountCents, 0);
  // Mesma regra da página do cliente: taxa do cartão só nas etapas; no cartão a mensalidade vai para o
  // cartão automático (quando há outro item); Pix parcelado só das etapas de um projeto, nunca de parcela já escolhida.
  const stageItems = chosen.filter((c) => c.kind === 'stage');
  const stages = stageItems.reduce((sum, c) => sum + c.amountCents, 0);
  const monthly = chosen.filter((c) => c.kind === 'monthly').reduce((sum, c) => sum + c.amountCents, 0);
  const automatic = monthly > 0 && chosen.some((c) => c.kind !== 'monthly') ? monthly : 0;
  const cardTotal = total - automatic + grossUp(stages, feeBps) - stages;
  const splittable = maxInstallments >= 2 && stageItems.length > 0 && !stageItems.some((c) => c.planInstallments)
    && new Set(stageItems.map((c) => c.projectId)).size === 1;
  const perPart = Math.floor(stages / maxInstallments);

  const flip = (key: string) => (current: Set<string>) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  };
  const toggle = (key: string) => setSelected(flip(key));

  const generate = async () => {
    if (busy || !chosen.length || failed) return;
    setBusy(true);
    try {
      const link = await finance.createClientLink(clientId, [...selected], maxInstallments, [...shownPaid]);
      onCreated(link.url);
    } catch (error) {
      toast('error', ERRORS[error instanceof Error ? error.message : ''] ?? 'Não foi possível gerar o link.');
    } finally { setBusy(false); }
  };

  return <>
  <PanelOverlay variant={gestaoV2 ? 'drawer' : 'modal'} size="fluid" closeButton labelledBy="new-client-link-title" onClose={requestClose}>
  <section className="link-builder" style={{ display: 'grid', gap: 16 }} onChange={() => setDirty(true)}>
    <h2 id="new-client-link-title" className={gestaoV2 ? undefined : 'cart-panel__title'}>
      {fixedClient ? `Montar cobrança · ${fixedClient.name}` : 'Novo link de cobrança'}</h2>
    <p className="cart-panel__hint">{fixedClient
      ? 'Marque o que entra nesta cobrança. Já vêm marcados os itens que vencem em até 7 dias; tudo vira um link só.'
      : 'Escolha o cliente e marque as cobranças: etapas, mensalidades e serviços de todos os projetos dele.'}</p>
    {!fixedClient && <label className="panel-field">Cliente
      <select className="panel-select" value={clientId} disabled={busy} onChange={(e) => setClientId(e.target.value)}>
        <option value="">Escolher…</option>
        {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select></label>}

    {(failed || clientsFailed) && <p role="alert">
      {failed ? 'Não foi possível carregar as cobranças.' : 'Não foi possível carregar os clientes.'}{' '}
      <button type="button" className="panel-link" onClick={() => setRetry(n => n + 1)}>Tentar novamente</button>
    </p>}
    {clientId && !failed && !candidates && <p className="cart-panel__hint">Carregando cobranças…</p>}
    {candidates && !candidates.length && <p className="cart-panel__hint">
      Nenhuma cobrança disponível para este cliente. Cobranças já emitidas no Asaas ou no Mercado Pago, ou em outro link aberto, não aparecem aqui.</p>}
    {byProject.map(([project, items]) => <fieldset key={project} style={{ display: 'grid', gap: 6, border: 0, padding: 0 }}>
      <legend style={{ fontWeight: 600, marginBottom: 4 }}>{project}</legend>
      {items.map((item) => <label key={item.key} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
        <input type="checkbox" checked={selected.has(item.key)} onChange={() => toggle(item.key)} style={{ marginTop: 3 }} />
        <span style={{ flex: 1, display: 'grid', gap: 2 }}>
          {item.description}
          <small style={{ color: 'var(--panel-text-dim)' }}>
            {item.dueDate ? `Vence ${formatDate(item.dueDate)}` : 'Sem vencimento'}
            {item.toCreate ? ' · será lançada em aberto ao gerar o link' : ''}
            {item.planInstallments ? ` · Pix parcelado em ${item.planInstallments}x, escolhido pelo cliente` : ''}
            {item.inOpenLink ? ` · está no link de ${formatDate(item.inOpenLink)}, que será substituído por este` : ''}</small></span>
        <strong style={{ whiteSpace: 'nowrap' }}>{formatCurrencyFromCents(item.amountCents)}</strong>
      </label>)}
    </fieldset>)}

    {paid.length > 0 && <fieldset style={{ display: 'grid', gap: 6, border: 0, padding: 0 }}>
      <legend style={{ fontWeight: 600, marginBottom: 4 }}>Já pago · mostrar ao cliente</legend>
      <small style={{ color: 'var(--panel-text-dim)' }}>Ex.: o sinal de entrada. Aparece no link e na mensagem como
        "já pago" e mostra quanto falta do projeto. Não entra no valor a pagar.</small>
      {paid.map((item) => <label key={item.key} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
        <input type="checkbox" checked={shownPaid.has(item.key)} onChange={() => setShownPaid(flip(item.key))} style={{ marginTop: 3 }} />
        <span style={{ flex: 1, display: 'grid', gap: 2 }}>
          {item.projectName} · {item.description}
          <small style={{ color: 'var(--panel-text-dim)' }}>Pago{item.paidOn ? ` em ${formatDate(item.paidOn)}` : ''}</small></span>
        <strong style={{ whiteSpace: 'nowrap' }}>{formatCurrencyFromCents(item.amountCents)}</strong>
      </label>)}
    </fieldset>}

    {excluded.length > 0 && <div style={{ display: 'grid', gap: 4 }}>
      <strong style={{ fontSize: 13 }}>Não entram aqui ({excluded.length})</strong>
      <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>
        {excluded.map((item, index) => <li key={index}>
          {item.projectName} · {item.description} · {formatCurrencyFromCents(item.amountCents)}
          {item.dueDate ? ` · vence ${formatDate(item.dueDate)}` : ''}
          <br /><small style={{ color: 'var(--panel-text-dim)' }}>{item.reason}</small></li>)}
      </ul>
    </div>}

    <label className="panel-field" style={{ maxWidth: 320 }}>Pix parcelado: até quantas vezes?
      <select className="panel-select" value={maxInstallments} onChange={(e) => setMaxInstallments(Number(e.target.value))}>
        <option value={1}>Sem parcelamento</option>
        {Array.from({ length: 11 }, (_, i) => i + 2).map((n) => <option key={n} value={n}>Até {n}x</option>)}
      </select>
      <small style={{ color: 'var(--panel-text-dim)' }}>Divide só as etapas de um mesmo projeto; a mensalidade vai junto em cada mês. O cliente escolhe as parcelas e o dia (5, 10, 15 ou 20).</small>
    </label>

    {total > 0 && <div style={{ display: 'grid', gap: 2 }}>
      <strong style={{ fontSize: 13 }}>O cliente vai ver</strong>
      <small>Pix à vista: {formatCurrencyFromCents(total)}</small>
      {splittable && <small>Pix em {maxInstallments}x: projeto em parcelas de {formatCurrencyFromCents(perPart)}
        {total > stages ? `, cada mês junto com a mensalidade` : ''}</small>}
      <small>Cartão até 6x: {formatCurrencyFromCents(cardTotal)}
        {cardTotal > total - automatic ? ' (taxa do cartão só nas etapas)' : ' (sem taxa)'}
        {automatic ? ` + mensalidade ${formatCurrencyFromCents(automatic)} no cartão automático` : ''}</small>
    </div>}

    <div className="draft-actions" style={{ display: 'flex', gap: 8, justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
      <strong>{selected.size} {selected.size === 1 ? 'item' : 'itens'} · {formatCurrencyFromCents(total)}</strong>
      <span style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="panel-btn panel-btn--ghost" disabled={busy} onClick={requestClose}>Cancelar</button>
        <button type="button" className="panel-btn panel-btn--primary" disabled={busy || !chosen.length || failed} onClick={() => void generate()}>
          {busy ? 'Gerando…' : 'Gerar link'}</button>
      </span>
    </div>
  </section>
  </PanelOverlay>
  {prompt}
  </>;
}
