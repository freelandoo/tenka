import { useEffect, useMemo, useState } from 'react';
import * as finance from '../financeService';
import { reconcileMessage } from './messages';
import { buildCandidates, type Extra, extraToLine, newExtra, suggestFor } from './model';

export type Remainder = { mode: 'open' | 'paid_before' | 'waived'; paidOn?: string };
export type ReconcileStep = 'project' | 'charges' | 'recurring' | 'review';
export const STEPS: Array<{ id: ReconcileStep; label: string }> = [
  { id: 'project', label: 'Projeto' }, { id: 'charges', label: 'Cobranças' },
  { id: 'recurring', label: 'Mensalidade e serviços' }, { id: 'review', label: 'Resumo' },
];

/**
 * Estado da conciliação de um pagamento, em etapas: projeto → cobranças dele →
 * mensalidade/serviços do mês → resumo. O valor é fixo (Asaas); a barra de
 * distribuído/falta acompanha todas as etapas. Abre já preenchido com a
 * sugestão para o operador só conferir.
 */
export function useReconcile(item: finance.ExternalPayment, clientId: string, onDone: () => void) {
  const [context, setContext] = useState<finance.ReconcileContext | null>(null);
  const [projectId, setProjectId] = useState('');
  const [step, setStep] = useState<ReconcileStep>('project');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [extras, setExtras] = useState<Extra[]>([]);
  /** Valor pago informado para etapas quitadas em parte (chave da cobrança → centavos). */
  const [amounts, setAmounts] = useState<Record<string, number>>({});
  /** O que aconteceu com a diferença de cada etapa paga em parte. */
  const [remainders, setRemainders] = useState<Record<string, Remainder>>({});
  const [surplusDecision, setSurplusDecision] = useState<'credit' | 'ignored' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [prefilled, setPrefilled] = useState(false);

  useEffect(() => {
    finance.fetchReconcileContext(item.asaas_payment_id, clientId).then(setContext)
      .catch(() => setError('Não foi possível carregar os dados do cliente.'));
  }, [item.asaas_payment_id, clientId]);

  const candidates = useMemo(() => (context ? buildCandidates(context) : []), [context]);
  const suggestion = useMemo(() => suggestFor(candidates, context?.paymentDate ?? null, item.value_cents),
    [candidates, context, item.value_cents]);
  const activeProjects = useMemo(() => context?.projects.filter((p) => !p.archived) ?? [], [context]);
  const project = activeProjects.find((p) => p.id === projectId) ?? null;
  /** Competência do pagamento ("2026-11"): o mês de que estamos falando. */
  const month = (item.payment_date ?? context?.paymentDate ?? '').slice(0, 7);

  const lines = [...candidates.filter((c) => selected.has(c.key))
    .map((c) => (amounts[c.key] ? { ...c.line, amountCents: amounts[c.key]!, remainder: remainders[c.key]?.mode ?? 'open',
      remainderPaidOn: remainders[c.key]?.paidOn } : c.line)), ...extras.map(extraToLine)];
  const total = lines.reduce((sum, line) => sum + line.amountCents, 0);
  const remaining = item.value_cents - total;
  const finalLines: finance.ReconcileLine[] = surplusDecision && remaining > 0 && projectId
    ? [...lines, { kind: surplusDecision, projectId, amountCents: remaining }] : lines;
  const canSubmit = remaining === 0 || (remaining > 0 && Boolean(surplusDecision) && Boolean(projectId));

  // Projeto da sugestão (ou o único) já escolhido; um projeto só pula a etapa 1.
  useEffect(() => {
    if (!context || prefilled) return;
    setPrefilled(true);
    const suggestedProject = candidates.find((c) => suggestion.includes(c.key))?.projectId;
    const initial = suggestedProject ?? (activeProjects.length === 1 ? activeProjects[0]!.id : '');
    setProjectId(initial);
    if (suggestion.length) setSelected(new Set(suggestion));
    setStep(initial && activeProjects.length === 1 ? 'charges' : 'project');
  }, [context, prefilled, suggestion, candidates, activeProjects]);

  const run = async (action: () => Promise<unknown>, fallback: string) => {
    setBusy(true); setError('');
    try { await action(); onDone(); } catch (caught) { setError(reconcileMessage(caught, fallback)); }
    finally { setBusy(false); }
  };
  const add = (type: Extra['type'], change: Partial<Extra> = {}) => {
    if (!context) return;
    const extra = newExtra(type, remaining, context, projectId, item.payment_date);
    if (extra) setExtras((current) => [...current, { ...extra, ...change } as Extra]);
  };

  return {
    context, project, projectId, activeProjects, month, step, selected, extras, lines, total, remaining, busy, error,
    suggestion, value: item.value_cents, surplusDecision, setSurplusDecision, canSubmit,
    /** Cobranças do projeto escolhido, separadas em "a quitar" e "já registradas". */
    projectCandidates: candidates.filter((c) => c.projectId === projectId),
    chooseProject: (id: string) => {
      if (id !== projectId) { setSelected(new Set()); setExtras([]); setSurplusDecision(null); }
      setProjectId(id);
      setStep('charges');
    },
    goTo: setStep,
    next: () => setStep((s) => STEPS[Math.min(STEPS.findIndex((x) => x.id === s) + 1, STEPS.length - 1)]!.id),
    back: () => setStep((s) => STEPS[Math.max(STEPS.findIndex((x) => x.id === s) - 1, 0)]!.id),
    toggle: (key: string) => setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    }),
    addExtra: add,
    amounts, remainders,
    setRemainder: (key: string, remainder: Remainder) => setRemainders((current) => ({ ...current, [key]: remainder })),
    /** Quanto desta etapa este pagamento cobriu; o saldo vira etapa nova em aberto. */
    setAmount: (key: string, cents: number | null) => setAmounts((current) => {
      const next = { ...current };
      if (cents) next[key] = cents; else delete next[key];
      return next;
    }),
    patchExtra: (id: number, change: Partial<Extra>) =>
      setExtras((current) => current.map((e) => (e.id === id ? { ...e, ...change } as Extra : e))),
    removeExtra: (id: number) => setExtras((current) => current.filter((e) => e.id !== id)),
    submit: () => run(() => finance.reconcileExternalPayment(item.asaas_payment_id, clientId, finalLines),
      'Não foi possível conciliar. Confira as linhas.'),
    /** Projeto com valor e sem etapas: entrada paga por este pagamento + restante em aberto. */
    startPlan: (id: string) => run(() => finance.startProjectFromExternalPayment(item.asaas_payment_id, id, surplusDecision ?? undefined),
      'Não foi possível montar as etapas.'),
  };
}

export type ReconcileState = ReturnType<typeof useReconcile>;
