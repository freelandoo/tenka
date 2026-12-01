import { useEffect, useState } from 'react';
import { CheckCircle2, Download, FileText, Mail, MessageCircle, UserCheck, X } from 'lucide-react';
import { PanelOverlay } from '../panel/PanelOverlay';
import { formatCurrencyFromCents, formatDateTime } from '../panel/format';
import { dayMonth, downloadInvoice, fetchHistory, stageLabel, type CollectionHistory } from './collectionsService';
import { useToast } from '../panel/ToastContext';

/**
 * Histórico de cobranças do cliente: quantas já foram, por qual canal, e uma
 * linha por envio dentro de cada vencimento ("1ª, 2ª, 3ª cobrança").
 */
export function HistoryDrawer({ clientId, clientName, onClose }: {
  clientId: string; clientName: string; onClose(): void;
}) {
  const [history, setHistory] = useState<CollectionHistory | null>(null);
  const [error, setError] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    fetchHistory(clientId).then(setHistory).catch(() => setError(true));
  }, [clientId]);

  const s = history?.summary;
  return (
    <PanelOverlay variant="drawer" labelledBy="collection-history-title" onClose={onClose}>
      <header style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <p className="panel-eyebrow" style={{ marginBottom: 6 }}>Histórico de cobranças</p>
          <h2 id="collection-history-title" style={{ overflowWrap: 'anywhere' }}>{clientName}</h2>
        </div>
        <button type="button" className="panel-iconbtn" aria-label="Fechar" onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </button>
      </header>

      {error && <p className="conv-drawer__hint">Não foi possível carregar o histórico.</p>}
      {!history && !error && <p className="conv-drawer__hint">Carregando…</p>}

      {s && (
        <section className="panel-drawer__section" aria-label="Resumo">
          <div className="history-summary">
            <div><strong>{s.sent}</strong><span>{s.sent === 1 ? 'cobrança enviada' : 'cobranças enviadas'}</span></div>
            <div><strong>{s.whatsapp}</strong><span>confirmadas pelo WhatsApp</span></div>
            <div><strong>{s.email}</strong><span>por e-mail</span></div>
            <div><strong>{s.manual}</strong><span>marcadas por você</span></div>
          </div>
          {s.lastSentAt && <p className="conv-drawer__hint">Última: {formatDateTime(s.lastSentAt)}</p>}
          {s.awaiting > 0 && (
            <p className="conv-drawer__hint">
              {s.awaiting} {s.awaiting === 1 ? 'aberta no WhatsApp aguardando' : 'abertas no WhatsApp aguardando'} confirmação.
            </p>
          )}
        </section>
      )}

      {history && history.dues.length === 0 && (
        <p className="conv-drawer__hint">Nenhuma cobrança enviada para este cliente ainda.</p>
      )}

      {history?.dues.map((due) => (
        <section key={due.dueDate} className="panel-drawer__section" aria-label={`Vencimento ${dayMonth(due.dueDate)}`}>
          <div className="history-due">
            <h3 className="conv-drawer__heading">Vencimento {dayMonth(due.dueDate)}/{due.dueDate.slice(0, 4)}</h3>
            {due.items.length > 0 && (
              <span className={`history-due__status${due.paid ? ' is-paid' : ''}`}>
                {due.paid ? 'Pago' : due.paidCents > 0
                  ? `${formatCurrencyFromCents(due.paidCents)} de ${formatCurrencyFromCents(due.totalCents)} pagos`
                  : `${formatCurrencyFromCents(due.totalCents)} em aberto`}
              </span>
            )}
          </div>
          {due.items.length > 0 && (
            <p className="conv-drawer__hint">
              {due.items.map((item) => `${item.description} (${formatCurrencyFromCents(item.amountCents)})`).join(', ')}
            </p>
          )}
          <ol className="history-sends">
            {due.sends.map((send) => (
              <li key={`${send.stage}-${send.order}`}>
                <span className="history-sends__order">{send.order}ª</span>
                <div>
                  <strong>{stageLabel(send.stage)}</strong>
                  <span>
                    {send.via === 'whatsapp' && <><MessageCircle size={12} aria-hidden="true" /> WhatsApp, confirmado</>}
                    {send.via === 'manual' && <><UserCheck size={12} aria-hidden="true" /> Marcado como enviado</>}
                    {send.via === 'email' && <><Mail size={12} aria-hidden="true" /> E-mail</>}
                    {!send.via && 'Aberto no WhatsApp, sem confirmação'}
                    {' · '}{formatDateTime((send.sentAt ?? send.openedAt)!)}
                  </span>
                </div>
              </li>
            ))}
          </ol>
          {due.invoices.length > 0 && (
            <ul className="history-invoices" aria-label="Notas fiscais enviadas">
              {due.invoices.map((invoice) => (
                <li key={invoice.id}>
                  <FileText size={14} aria-hidden="true" />
                  <span>
                    Nota fiscal{invoice.number ? ` ${invoice.number}` : ''} · {stageLabel(invoice.stage)}
                    {' · '}{formatDateTime(invoice.createdAt)}
                  </span>
                  <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm"
                    onClick={() => void downloadInvoice(invoice.id).catch(() => toast('error', 'Não foi possível baixar a nota.'))}>
                    <Download size={13} aria-hidden="true" /> Baixar
                  </button>
                </li>
              ))}
            </ul>
          )}
          {due.paid && <p className="history-due__paid"><CheckCircle2 size={14} aria-hidden="true" /> Vencimento quitado</p>}
        </section>
      ))}
    </PanelOverlay>
  );
}
