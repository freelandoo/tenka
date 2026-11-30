import { useEffect, useMemo, useState } from 'react';
import { PanelOverlay } from '../panel/PanelOverlay';
import { formatCurrencyFromCents, formatDate, parseCurrencyToCents } from '../panel/format';
import * as finance from './financeService';

const ERRORS: Record<string, string> = {
  'valor-nao-fecha': 'A soma das linhas precisa ser igual ao valor recebido.',
  'cobranca-emitida': 'Uma das cobranças já foi emitida no Asaas ou no Mercado Pago. Dê baixa nela pela própria cobrança e concilie como "já registrado".',
  'competencia-ocupada': 'Essa competência já tem mensalidade registrada.',
  'cobranca-ja-comprovada': 'Uma das baixas já foi conciliada com outro pagamento.',
  'projeto-obrigatorio': 'Escolha o projeto da parte avulsa.',
  'ja-conciliado': 'Este pagamento já foi conciliado.',
};

interface Candidate { key: string; kind: 'existing' | 'settled'; label: string; detail: string;
  amount: number; date: string | null; blocked?: string; line: finance.ReconcileLine }

const daysApart = (a: string | null, b: string | null) =>
  a && b ? Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000 : Infinity;

/** Menor combinação de itens que fecha exatamente o valor (limite de 14 itens). */
export function suggest(candidates: Pick<Candidate, 'key' | 'amount' | 'blocked'>[], total: number): string[] {
  const pool = candidates.filter((c) => !c.blocked).slice(0, 14);
  let best: string[] | null = null;
  for (let mask = 1; mask < 1 << pool.length; mask += 1) {
    let sum = 0; const keys: string[] = [];
    pool.forEach((c, i) => { if (mask & (1 << i)) { sum += c.amount; keys.push(c.key); } });
    if (sum === total && (!best || keys.length < best.length)) best = keys;
  }
  return best ?? [];
}

export function ReconcileDialog({ item, clientId, clientName, onClose, onDone, onCreateProject }: {
  item: finance.ExternalPayment; clientId: string; clientName: string;
  onClose(): void; onDone(): void; onCreateProject(): void;
}) {
  const [context, setContext] = useState<finance.ReconcileContext | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [months, setMonths] = useState<Array<{ subscriptionId: string; competence: string; amount: string }>>([]);
  const [other, setOther] = useState({ projectId: '', amount: '', note: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    finance.fetchReconcileContext(item.asaas_payment_id, clientId).then(setContext)
      .catch(() => setError('Não foi possível carregar os dados do cliente.'));
  }, [item.asaas_payment_id, clientId]);

  const candidates = useMemo<Candidate[]>(() => {
    if (!context) return [];
    const issued = 'Emitida no provedor: dê baixa pela própria cobrança e concilie como já registrada.';
    return [
      ...context.paidStages.map((r) => ({ key: `ps:${r.id}`, kind: 'existing' as const, label: `${r.project_name} · ${r.name}`,
        detail: `baixa manual em ${r.paid_on ? formatDate(r.paid_on) : '—'}`, amount: r.amount_cents, date: r.paid_on,
        line: { kind: 'existing' as const, projectPaymentId: r.id, amountCents: r.amount_cents } })),
      ...context.paidMonths.map((r) => ({ key: `ms:${r.id}`, kind: 'existing' as const, label: `${r.project_name} · mensalidade ${r.competence.slice(0, 7)}`,
        detail: `baixa manual em ${r.paid_on ? formatDate(r.paid_on) : '—'}`, amount: r.amount_cents, date: r.paid_on,
        line: { kind: 'existing' as const, subscriptionPaymentId: r.id, amountCents: r.amount_cents } })),
      ...context.openStages.map((r) => ({ key: `os:${r.id}`, kind: 'settled' as const, label: `${r.project_name} · ${r.name}`,
        detail: `em aberto${r.due_date ? `, vence ${formatDate(r.due_date)}` : ''}`, amount: r.amount_cents, date: r.due_date,
        blocked: r.issued ? issued : undefined,
        line: { kind: 'settled' as const, projectPaymentId: r.id, amountCents: r.amount_cents } })),
      ...context.openMonths.map((r) => ({ key: `om:${r.id}`, kind: 'settled' as const, label: `${r.project_name} · mensalidade ${r.competence.slice(0, 7)}`,
        detail: `em aberto${r.due_date ? `, vence ${formatDate(r.due_date)}` : ''}`, amount: r.amount_cents, date: r.due_date,
        blocked: r.issued ? issued : undefined,
        line: { kind: 'settled' as const, subscriptionPaymentId: r.id, amountCents: r.amount_cents } })),
    ];
  }, [context]);

  const suggestion = useMemo(() => {
    const near = candidates.filter((c) => c.kind === 'settled' || daysApart(c.date, context?.paymentDate ?? null) <= 7);
    return suggest(near, item.value_cents);
  }, [candidates, context, item.value_cents]);

  // Abre pronto para confirmar: a sugestão já marcada ou, sem sugestão e com um
  // único projeto, o valor inteiro como avulso dele. O operador só confere.
  const [prefilled, setPrefilled] = useState(false);
  useEffect(() => {
    if (!context || prefilled) return;
    setPrefilled(true);
    const open = context.projects.filter((p) => !p.archived);
    if (suggestion.length) setSelected(new Set(suggestion));
    else if (open.length === 1) setOther({ projectId: open[0]!.id, amount: formatCurrencyFromCents(item.value_cents), note: '' });
  }, [context, prefilled, suggestion, item.value_cents]);

  const lines: finance.ReconcileLine[] = [
    ...candidates.filter((c) => selected.has(c.key)).map((c) => c.line),
    ...months.map((m) => ({ kind: 'created' as const, subscriptionId: m.subscriptionId,
      competence: m.competence, amountCents: parseCurrencyToCents(m.amount) ?? 0 })),
    ...(parseCurrencyToCents(other.amount) ? [{ kind: 'other' as const, projectId: other.projectId,
      amountCents: parseCurrencyToCents(other.amount)!, note: other.note || undefined }] : []),
  ];
  const total = lines.reduce((sum, line) => sum + line.amountCents, 0);
  const remaining = item.value_cents - total;
  const activeProjects = context?.projects.filter((p) => !p.archived) ?? [];

  const toggle = (key: string) => setSelected((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const submit = async () => {
    setBusy(true); setError('');
    try {
      await finance.reconcileExternalPayment(item.asaas_payment_id, clientId, lines);
      onDone();
    } catch (caught) {
      const code = caught instanceof Error ? caught.message : '';
      setError(ERRORS[code] ?? 'Não foi possível conciliar. Confira as linhas.');
    } finally { setBusy(false); }
  };

  const section = (title: string, list: Candidate[]) => list.length > 0 && <fieldset style={{ display: 'grid', gap: 6, border: 0, padding: 0 }}>
    <legend style={{ fontWeight: 600, marginBottom: 4 }}>{title}</legend>
    {list.map((c) => <label key={c.key} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', opacity: c.blocked ? 0.6 : 1 }}>
      <input type="checkbox" checked={selected.has(c.key)} disabled={Boolean(c.blocked)} onChange={() => toggle(c.key)} />
      <span>{c.label} · <strong>{formatCurrencyFromCents(c.amount)}</strong>
        <small style={{ display: 'block', color: 'var(--panel-text-dim)' }}>{c.blocked ?? c.detail}</small></span>
    </label>)}
  </fieldset>;

  return <PanelOverlay variant="modal" labelledBy="reconcile-title" onClose={onClose}>
    <div style={{ display: 'grid', gap: 14 }}>
      <div>
        <p className="panel-eyebrow">Conciliar recebimento · {clientName}</p>
        <h2 id="reconcile-title" style={{ fontSize: 18, fontWeight: 700 }}>
          {formatCurrencyFromCents(item.value_cents)} recebidos{item.payment_date ? ` em ${formatDate(item.payment_date)}` : ''}</h2>
        <small>Divida o valor entre o que este pagamento explica. Cada item conta uma vez só no recebido.</small>
      </div>
      {!context ? <p>{error || 'Carregando o cliente…'}</p> : <>
        {activeProjects.length === 0 && <div className="finance-warning" role="alert">
          Este cliente ainda não tem projeto. Ao criar, informe o valor total: a entrada paga por este Pix e o restante em aberto já ficam registrados.
          <div><button type="button" className="panel-btn" onClick={onCreateProject}>Criar projeto</button></div>
        </div>}
        {activeProjects.length > 0 && <div>
          <button type="button" className="panel-btn panel-btn--ghost" onClick={onCreateProject}>
            Novo projeto para este pagamento</button>
          <small style={{ marginLeft: 8, color: 'var(--panel-text-dim)' }}>
            Nasce com a entrada paga por este Pix e o restante em aberto.</small>
        </div>}
        {suggestion.length > 0 && <div className="cart-panel__hint">
          Sugestão aplicada: {suggestion.length} item(ns) somam exatamente o valor recebido. Confira e concilie.
        </div>}
        {section('Já registrado como pago (o Pix vira o comprovante)', candidates.filter((c) => c.kind === 'existing'))}
        {section('Em aberto (quitar com este Pix)', candidates.filter((c) => c.kind === 'settled'))}

        {context.subscriptions.length > 0 && <fieldset style={{ display: 'grid', gap: 6, border: 0, padding: 0 }}>
          <legend style={{ fontWeight: 600, marginBottom: 4 }}>Mensalidade ainda não registrada</legend>
          {months.map((m, i) => <div key={i} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
            <label className="panel-field">Mensalidade
              <select className="panel-select" value={m.subscriptionId} onChange={(e) => setMonths(months.map((x, j) => j === i ? { ...x, subscriptionId: e.target.value } : x))}>
                {context.subscriptions.map((s) => <option key={s.id} value={s.id}>{s.project_name}{s.service_name ? ` · ${s.service_name}` : ''}</option>)}
              </select></label>
            <label className="panel-field">Competência
              <input className="panel-input" type="month" value={m.competence}
                onChange={(e) => setMonths(months.map((x, j) => j === i ? { ...x, competence: e.target.value } : x))} /></label>
            <label className="panel-field">Valor
              <input className="panel-input" value={m.amount} inputMode="decimal"
                onChange={(e) => setMonths(months.map((x, j) => j === i ? { ...x, amount: e.target.value } : x))} /></label>
            <button type="button" className="panel-btn panel-btn--ghost" onClick={() => setMonths(months.filter((_, j) => j !== i))}>Remover</button>
          </div>)}
          <div><button type="button" className="panel-btn panel-btn--ghost" onClick={() => setMonths([...months, {
            subscriptionId: context.subscriptions[0]!.id, competence: (item.payment_date ?? '').slice(0, 7),
            amount: formatCurrencyFromCents(context.subscriptions[0]!.amount_cents) }])}>Adicionar mensalidade</button></div>
        </fieldset>}

        {activeProjects.length > 0 && <fieldset style={{ display: 'grid', gap: 6, border: 0, padding: 0 }}>
          <legend style={{ fontWeight: 600, marginBottom: 4 }}>Avulso (serviço extra, valor sem cobrança cadastrada)</legend>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
            <label className="panel-field">Projeto
              <select className="panel-select" value={other.projectId} onChange={(e) => setOther({ ...other, projectId: e.target.value })}>
                <option value="">Escolher…</option>
                {activeProjects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select></label>
            <label className="panel-field">Valor
              <input className="panel-input" value={other.amount} inputMode="decimal" placeholder={formatCurrencyFromCents(Math.max(remaining, 0))}
                onChange={(e) => setOther({ ...other, amount: e.target.value })} /></label>
            <label className="panel-field">Observação
              <input className="panel-input" value={other.note} maxLength={300} onChange={(e) => setOther({ ...other, note: e.target.value })} /></label>
            {remaining > 0 && <button type="button" className="panel-btn panel-btn--ghost"
              onClick={() => setOther({ ...other, amount: formatCurrencyFromCents(remaining + (parseCurrencyToCents(other.amount) ?? 0)) })}>Usar o restante</button>}
          </div>
        </fieldset>}

        <p role="status"><strong>Selecionado: {formatCurrencyFromCents(total)}</strong> de {formatCurrencyFromCents(item.value_cents)}
          {remaining !== 0 && ` · ${remaining > 0 ? 'faltam' : 'sobram'} ${formatCurrencyFromCents(Math.abs(remaining))}`}</p>
        {error && <p role="alert" className="finance-warning">{error}</p>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="panel-btn panel-btn--ghost" onClick={onClose}>Fechar</button>
          <button type="button" className="panel-btn" disabled={busy || remaining !== 0 || lines.length === 0}
            onClick={() => void submit()}>{busy ? 'Conciliando…' : 'Conciliar'}</button>
        </div>
      </>}
    </div>
  </PanelOverlay>;
}
