import { formatCurrencyFromCents } from '../panel/format';
import { CollectionActions, type CollectionHandlers } from './CollectionActions';
import { dayMonth, whenLabel, type Bucket, type CollectionEntry } from './collectionsService';

/** Mesmas cores da lista de Acompanhamento. */
const BAND: Record<Bucket, string> = { atrasado: 'critico', hoje: 'agora', amanha: 'urgente', semana: 'chegando', mes: 'em_dia' };

/** Uma linha por cliente; clicar abre o drawer com a mensagem e o histórico. */
export function CollectionRow({ entry, today, busy, handlers, onOpen }: {
  entry: CollectionEntry; today: string; busy: boolean; handlers: CollectionHandlers; onOpen(): void;
}) {
  const summary = entry.months.map((month) =>
    `${month.dueDate < today ? 'venceu' : 'vence'} ${dayMonth(month.dueDate)} · ${month.items.map((item) => item.description).join(', ')}`,
  ).join(' | ');
  const status = entry.sentAt
    ? entry.sentVia === 'whatsapp' ? 'Enviado pelo WhatsApp' : entry.sentVia === 'email' ? 'Enviado por e-mail' : 'Enviado'
    : null;

  return <li className={`collection-row followup__row--${BAND[entry.bucket]}`}>
    <button type="button" className="collection-row__who" onClick={onOpen}
      aria-label={`${entry.clientName}: ver mensagem e histórico`}>
      <strong>{entry.clientName}</strong>
      <span title={summary}>{summary}</span>
    </button>
    <div className="collection-row__status">
      <span className="followup__band">{formatCurrencyFromCents(entry.totalCents)}</span>
      <span className="collection-row__when">
        {whenLabel(entry)}
        {status && <em> · {status}</em>}
        {entry.requiresInvoice && !entry.invoiceCount && <b className="collection-row__tag"> · Exige NF</b>}
        {entry.invoiceCount > 0 && <em> · NF anexada</em>}
      </span>
    </div>
    <CollectionActions entry={entry} busy={busy} handlers={handlers} />
  </li>;
}
