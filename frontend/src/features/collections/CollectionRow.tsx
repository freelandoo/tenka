import { Eye } from 'lucide-react';
import { formatCurrencyFromCents } from '../panel/format';
import { CollectionActions, type CollectionHandlers } from './CollectionActions';
import { dayMonth, whenLabel, type Bucket, type CollectionEntry } from './collectionsService';

/** Mesmas cores da lista de Acompanhamento. */
const BAND: Record<Bucket, string> = { atrasado: 'critico', hoje: 'agora', amanha: 'urgente', semana: 'chegando', mes: 'em_dia' };

/**
 * Um cliente na lista: as cobranças separadas por mês de referência e
 * vencimento (para ficar claro do que é cada uma), total, situação e ações.
 */
export function CollectionRow({ entry, today, busy, handlers, onPreview, onHistory }: {
  entry: CollectionEntry; today: string; busy: boolean; handlers: CollectionHandlers; onPreview(): void;
  onHistory(): void;
}) {
  return <li className={`followup__row followup__row--${BAND[entry.bucket]}`}>
    <div className="followup__who">
      <button type="button" className="collection-client" onClick={onHistory}
        title="Ver histórico de cobranças">{entry.clientName}</button>
      {entry.months.map((month) => <span key={`${month.period}|${month.dueDate}`} className="followup__project">
        <b>{month.label}</b> · {month.dueDate < today ? 'venceu' : 'vence'} {dayMonth(month.dueDate)}
        {' — '}{month.items.map((item) => `${item.description} (${formatCurrencyFromCents(item.amountCents)})`).join(', ')}
      </span>)}
    </div>
    <div className="followup__status">
      <span className="followup__band">{formatCurrencyFromCents(entry.totalCents)}</span>
      <span className="followup__when">{whenLabel(entry)}</span>
      {entry.invoiceCount > 0 && <span className="followup__when">Nota fiscal anexada</span>}
      {entry.requiresInvoice && !entry.invoiceCount && <span className="followup__waiting">Exige nota fiscal</span>}
      {entry.sentAt && <span className="followup__when">
        {entry.sentVia === 'whatsapp' ? 'Envio confirmado pelo WhatsApp'
          : entry.sentVia === 'email' ? 'Enviado por e-mail' : 'Envio confirmado por você'}</span>}
    </div>
    <span className="followup__actions">
      <button type="button" className="panel-iconbtn" aria-label={`Ver mensagem para ${entry.clientName}`}
        title="Ver mensagem" onClick={onPreview}>
        <Eye size={15} aria-hidden="true" />
      </button>
      <CollectionActions entry={entry} busy={busy} handlers={handlers} />
    </span>
  </li>;
}
