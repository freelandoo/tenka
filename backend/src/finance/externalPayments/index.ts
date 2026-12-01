/**
 * Pagamentos recebidos no Asaas fora da Tenka.
 *   ingest       — transforma o aviso do Asaas em registro e identifica o cliente;
 *   context      — o que o cliente tem (projetos, em aberto, baixas sem comprovante);
 *   reconcile    — divide o valor entre esses registros (um tratador por tipo de linha);
 *   startProject — projeto novo que já nasce com a entrada paga pelo Pix;
 *   undo         — desfaz uma conciliação (corrigir um erro e conciliar de novo).
 */
export { externalKind, recordExternalAsaasPayment, RECEIVED_STATUSES, type ExternalKind } from './ingest';
export { reconcileContext } from './context';
export { reconcileExternalPayment } from './reconcile';
export { startProjectFromExternalPayment } from './startProject';
export { undoReconciliation } from './undo';
export { ReconcileError, reconcileBody, type ReconcileBody, type ReconcileLine } from './model';
