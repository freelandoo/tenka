import { ClientLink } from '../clients/ClientLink';
import { useEffect, useState } from 'react';
import { ConfirmDialog } from '../panel/ConfirmDialog';
import { formatCurrencyFromCents } from '../panel/format';
import { useToast } from '../panel/ToastContext';
import * as finance from './financeService';

type Data = Awaited<ReturnType<typeof finance.fetchExternalCredits>>;
type Choice = { credit: finance.ExternalCredit; target: finance.ExternalCreditTarget; amount: number };
export function ExternalCreditsView({ onChanged }: { onChanged(): void }) {
  const { toast } = useToast();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [choice, setChoice] = useState<Choice | null>(null);
  const [undoId, setUndoId] = useState<string | null>(null);
  const load = () => { finance.fetchExternalCredits().then(setData).catch(() => setError('Não foi possível carregar os créditos.')); };
  useEffect(() => { load(); }, []);
  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true); setError('');
    try { await action(); toast('success', success); setChoice(null); setUndoId(null); setSelected({}); load(); onChanged(); }
    catch (caught) { setError(caught instanceof Error ? `Não foi possível concluir: ${caught.message}` : 'Não foi possível concluir.'); load(); }
    finally { setBusy(false); }
  };
  return <section className="cart-panel" style={{ display: 'grid', gap: 14 }}>
    <header><h2 className="cart-panel__title">Créditos de pagamentos externos</h2><p className="cart-panel__hint">Excedentes guardados na conciliação. Só são usados após sua confirmação; não alteram o Asaas.</p></header>
    {error && <p role="alert" className="finance-warning">{error}</p>}
    {!data ? <p role="status">Carregando créditos.</p> : <>
      {!data.items.some((item) => item.available && Number(item.remaining_cents) > 0) && <p className="cart-panel__hint">Nenhum crédito disponível.</p>}
      {data.items.some((item) => !item.available) && <p className="finance-warning">Créditos de origem estornada ou não recebida estão bloqueados. Aplicações anteriores permanecem para revisão.</p>}
      {data.items.filter((item) => item.available && Number(item.remaining_cents) > 0).map((credit) => {
        const targets = data.targets.filter((target) => target.project_id === credit.project_id);
        const target = targets.find((item) => item.id === selected[credit.id]);
        const amount = target ? Math.min(Number(credit.remaining_cents), Number(target.amount_cents)) : 0;
        return <div key={credit.id} style={{ display: 'grid', gap: 8, borderTop: '1px solid var(--panel-border)', paddingTop: 12 }}>
          <strong><ClientLink id={credit.client_id}>{credit.client_name}</ClientLink> · {credit.project_name} - {formatCurrencyFromCents(Number(credit.remaining_cents))} disponíveis</strong>
          <small>Origem: pagamento externo {credit.asaas_payment_id} · total guardado {formatCurrencyFromCents(Number(credit.amount_cents))}</small>
          <label className="panel-field">Cobrança futura deste projeto<select className="panel-select" value={selected[credit.id] ?? ''} onChange={(event) => setSelected((current) => ({ ...current, [credit.id]: event.target.value }))}>
            <option value="">Escolher cobrança em aberto</option>{targets.map((item) => <option key={item.id} value={item.id}>{item.label} · {formatCurrencyFromCents(Number(item.amount_cents))}{item.kind === 'subscription' ? ' · mensalidade' : ''}</option>)}
          </select></label>
          {!targets.length && <small>Sem cobrança elegível neste projeto. Cobranças emitidas no provedor não podem ser quitadas aqui.</small>}
          {target && <small>Serão aplicados {formatCurrencyFromCents(amount)}. {amount < Number(target.amount_cents) ? `A diferença de ${formatCurrencyFromCents(Number(target.amount_cents) - amount)} ficará em aberto.` : 'A cobrança será quitada.'}</small>}
          <div><button type="button" className="panel-btn" disabled={busy || !target || (target.kind === 'subscription' && amount !== Number(target.amount_cents))} onClick={() => target && setChoice({ credit, target, amount })}>Aplicar crédito</button></div>
          {target?.kind === 'subscription' && amount !== Number(target.amount_cents) && <small>Mensalidade só aceita quitação integral. Escolha outra cobrança ou aguarde crédito suficiente.</small>}
        </div>;
      })}
      {data.applications.length > 0 && <div style={{ display: 'grid', gap: 8 }}><h3 className="cart-panel__title">Aplicações recentes</h3>
        {data.applications.map((application) => <div key={application.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><span>{application.target_name} · {formatCurrencyFromCents(Number(application.amount_cents))}</span><button type="button" className="panel-btn panel-btn--ghost" disabled={busy} onClick={() => setUndoId(application.id)}>Desfazer aplicação</button></div>)}
      </div>}
    </>}
    {choice && <ConfirmDialog title="Aplicar crédito" description="O valor já recebido será usado para quitar esta cobrança. Nada será cobrado no Asaas." details={[{ label: 'Cliente / projeto', value: `${choice.credit.client_name} / ${choice.credit.project_name}` }, { label: 'Cobrança', value: choice.target.label }, { label: 'Crédito aplicado', value: formatCurrencyFromCents(choice.amount) }]} confirmLabel="Confirmar aplicação" tone="primary" busy={busy} onCancel={() => setChoice(null)} onConfirm={() => void run(() => finance.applyExternalCredit(choice.credit.id, { [choice.target.kind === 'project' ? 'projectPaymentId' : 'subscriptionPaymentId']: choice.target.id, amountCents: choice.amount }), 'Crédito aplicado.')} />}
    {undoId && <ConfirmDialog title="Desfazer aplicação de crédito" description="A cobrança voltará ao estado anterior, se não tiver sido movimentada depois. O crédito ficará disponível novamente." details={[{ label: 'Aplicação', value: data?.applications.find((item) => item.id === undoId)?.target_name ?? '' }]} confirmLabel="Desfazer aplicação" tone="danger" busy={busy} onCancel={() => setUndoId(null)} onConfirm={() => void run(() => finance.undoExternalCreditApplication(undoId), 'Aplicação desfeita.')} />}
  </section>;
}
