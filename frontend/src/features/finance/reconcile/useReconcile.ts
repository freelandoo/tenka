import { useEffect, useMemo, useState } from 'react';
import * as finance from '../financeService';
import { reconcileMessage } from './messages';
import { buildCandidates, type Extra, extraToLine, newExtra, suggestFor } from './model';

/**
 * Estado da conciliação de um pagamento: o que o cliente tem, o que foi
 * marcado, as linhas novas e quanto falta para fechar o valor (que é fixo,
 * vem do Asaas). Abre já preenchido com a sugestão para o operador só conferir.
 */
export function useReconcile(item: finance.ExternalPayment, clientId: string, onDone: () => void) {
  const [context, setContext] = useState<finance.ReconcileContext | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [extras, setExtras] = useState<Extra[]>([]);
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
  const defaultProject = activeProjects.length === 1 ? activeProjects[0]!.id : '';

  const lines = [...candidates.filter((c) => selected.has(c.key)).map((c) => c.line), ...extras.map(extraToLine)];
  const total = lines.reduce((sum, line) => sum + line.amountCents, 0);
  const remaining = item.value_cents - total;

  // Sugestão marcada; sem nenhuma cobrança e com um projeto só, o valor como avulso.
  useEffect(() => {
    if (!context || prefilled) return;
    setPrefilled(true);
    if (suggestion.length) setSelected(new Set(suggestion));
    else if (candidates.length === 0 && defaultProject) {
      const extra = newExtra('other', item.value_cents, context, defaultProject, item.payment_date);
      if (extra) setExtras([extra]);
    }
  }, [context, prefilled, suggestion, candidates.length, defaultProject, item.value_cents, item.payment_date]);

  const run = async (action: () => Promise<unknown>, fallback: string) => {
    setBusy(true); setError('');
    try { await action(); onDone(); } catch (caught) { setError(reconcileMessage(caught, fallback)); }
    finally { setBusy(false); }
  };

  return {
    context, candidates, suggestion, activeProjects, selected, extras, lines, total, remaining, busy, error,
    toggle: (key: string) => setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    }),
    addExtra: (type: Extra['type']) => {
      if (!context) return;
      const extra = newExtra(type, remaining, context, defaultProject, item.payment_date);
      if (extra) setExtras((current) => [...current, extra]);
    },
    patchExtra: (id: number, change: Partial<Extra>) =>
      setExtras((current) => current.map((e) => (e.id === id ? { ...e, ...change } as Extra : e))),
    removeExtra: (id: number) => setExtras((current) => current.filter((e) => e.id !== id)),
    submit: () => run(() => finance.reconcileExternalPayment(item.asaas_payment_id, clientId, lines),
      'Não foi possível conciliar. Confira as linhas.'),
    /** Projeto com valor e sem etapas: entrada paga por este pagamento + restante em aberto. */
    startPlan: (projectId: string) => run(() => finance.startProjectFromExternalPayment(item.asaas_payment_id, projectId),
      'Não foi possível montar as etapas.'),
  };
}
