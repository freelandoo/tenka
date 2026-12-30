import { gestaoV2 } from '../panel/gestao';
import { useDraftClose } from '../panel/useDraftClose';
import { useState } from 'react';
import { FileText, LoaderCircle } from 'lucide-react';
import { ApiError } from '../../lib/api/client';
import { PanelOverlay } from '../panel/PanelOverlay';
import { useToast } from '../panel/ToastContext';
import {
  INVOICE_MAX_BYTES, dayMonth, setRequiresInvoice, stageLabel, uploadInvoice, type CollectionEntry,
} from './collectionsService';

const ERRORS: Record<string, string> = {
  'nao-e-pdf': 'O arquivo não é um PDF.',
  'arquivo-grande': 'O PDF passa de 5 MB.',
};

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * Nota fiscal enviada junto da cobrança: anexa o PDF e registra de fundo
 * (aparece só no histórico do cliente). O envio da nota ao cliente continua
 * sendo seu, junto da mensagem.
 */
export function InvoiceModal({ entry, onClose, onSaved }: {
  entry: CollectionEntry; onClose(): void; onSaved(): void;
}) {
  const { toast } = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [number, setNumber] = useState('');
  const [requires, setRequires] = useState(entry.requiresInvoice);
  const [busy, setBusy] = useState(false);

  const { requestClose, prompt } = useDraftClose(!!file || !!number || requires !== entry.requiresInvoice, busy, onClose);
  const tooBig = !!file && file.size > INVOICE_MAX_BYTES;
  const notPdf = !!file && file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf');

  const save = async () => {
    setBusy(true);
    try {
      if (file) await uploadInvoice(entry, { fileName: file.name, contentBase64: await readBase64(file) }, number.trim());
      if (requires !== entry.requiresInvoice) await setRequiresInvoice(entry.clientId, requires);
      toast('success', file ? 'Nota fiscal registrada nesta cobrança.' : 'Preferência do cliente salva.');
      onSaved();
    } catch (error) {
      toast('error', ERRORS[error instanceof ApiError ? error.code : ''] ?? 'Não foi possível salvar a nota fiscal.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <><PanelOverlay variant={gestaoV2 ? 'drawer' : 'modal'} closeButton labelledBy="invoice-modal-title" onClose={requestClose}>
      <div style={{ display: 'grid', gap: 16 }}>
        <div>
          <h2 id="invoice-modal-title">Nota fiscal · {entry.clientName}</h2>
          <p className="panel-field__hint">
            Cobrança com vencimento {dayMonth(entry.dueDate)} · {stageLabel(entry.stage)}.
            {entry.invoiceCount > 0 && ` Já há ${entry.invoiceCount === 1 ? 'uma nota anexada' : `${entry.invoiceCount} notas anexadas`} nesta cobrança.`}
          </p>
        </div>

        <label className="panel-field">
          <span>Arquivo da nota (PDF, até 5 MB)</span>
          <input className="panel-input" type="file" accept="application/pdf,.pdf"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
          {tooBig && <small style={{ color: 'var(--panel-danger)' }}>O PDF passa de 5 MB.</small>}
          {notPdf && <small style={{ color: 'var(--panel-danger)' }}>Envie o PDF da nota.</small>}
        </label>

        <label className="panel-field">
          <span>Número da nota <small>(opcional)</small></span>
          <input className="panel-input" value={number} maxLength={60} placeholder="Ex.: 1234"
            onChange={(event) => setNumber(event.target.value)} />
        </label>

        <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 14 }}>
          <input type="checkbox" checked={requires} onChange={(event) => setRequires(event.target.checked)}
            style={{ marginTop: 3 }} />
          <span>Este cliente sempre exige nota fiscal
            <small className="panel-field__hint" style={{ display: 'block' }}>
              As cobranças dele passam a lembrar de anexar a nota.</small>
          </span>
        </label>

        <p className="panel-field__hint">
          A nota fica registrada no histórico do cliente. Envie o PDF junto da mensagem no WhatsApp.
        </p>

        <div className="draft-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button type="button" className="panel-btn panel-btn--ghost" disabled={busy} onClick={requestClose}>Cancelar</button>
          <button type="button" className="panel-btn panel-btn--primary"
            disabled={busy || tooBig || notPdf || (!file && requires === entry.requiresInvoice)}
            onClick={() => void save()}>
            {busy
              ? <LoaderCircle size={14} aria-hidden="true" style={{ animation: 'panel-spin 900ms linear infinite' }} />
              : <FileText size={14} aria-hidden="true" />}
            {file ? 'Registrar nota enviada' : 'Salvar'}
          </button>
        </div>
      </div>
    </PanelOverlay>{prompt}</>
  );
}
