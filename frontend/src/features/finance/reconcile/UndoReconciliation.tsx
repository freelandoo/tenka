import { useState } from 'react';
import { ConfirmDialog } from '../../panel/ConfirmDialog';
import { formatCurrencyFromCents } from '../../panel/format';
import { useToast } from '../../panel/ToastContext';
import { undoExternalReconciliation } from '../financeService';
import { reconcileMessage } from './messages';

/**
 * Desfazer a conciliação de um pagamento recebido fora da Tenka, para corrigir
 * um erro: os registros voltam ao estado de antes e o pagamento volta para as
 * Pendências, "a conciliar".
 */
export function UndoReconciliation({ paymentId, amountCents, onDone }: {
  paymentId: string; amountCents: number; onDone(): void;
}) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return <>
    <button type="button" className="panel-link" onClick={() => setOpen(true)}>Desfazer conciliação</button>
    {open && <ConfirmDialog
      title="Desfazer conciliação"
      description={<>
        As etapas quitadas voltam a ficar em aberto (ou canceladas, se eram), o saldo criado volta para a etapa,
        mensalidades e serviços criados nesta conciliação são removidos e o valor da mensalidade volta ao anterior.
        O pagamento volta para as Pendências para ser conciliado de novo.
      </>}
      details={[{ label: 'Pagamento', value: formatCurrencyFromCents(amountCents) }]}
      confirmLabel="Desfazer"
      busy={busy}
      onCancel={() => setOpen(false)}
      onConfirm={() => {
        setBusy(true);
        undoExternalReconciliation(paymentId).then(() => {
          toast('success', 'Conciliação desfeita. O pagamento voltou para as Pendências.');
          setOpen(false);
          onDone();
        }).catch((error: unknown) => toast('error', reconcileMessage(error, 'Não foi possível desfazer.')))
          .finally(() => setBusy(false));
      }} />}
  </>;
}
