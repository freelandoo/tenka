import { apiRequest } from '../../lib/api/client';

/** Espelha backend/src/collections (list.ts e messages.ts). */
export type Bucket = 'atrasado' | 'hoje' | 'amanha' | 'semana' | 'mes';

export interface CollectionItem {
  kind: 'project' | 'monthly' | 'service' | 'batch';
  description: string;
  amountCents: number;
  dueDate: string;
  period: string;
  url: string | null;
}

export interface CollectionMonth { period: string; label: string; dueDate: string; items: CollectionItem[] }

export interface CollectionEntry {
  clientId: string;
  clientName: string;
  whatsapp: string | null;
  bucket: Bucket;
  days: number;
  dueDate: string;
  stage: string;
  openedAt: string | null;
  sentAt: string | null;
  sentVia: 'whatsapp' | 'manual' | 'email' | null;
  totalCents: number;
  items: CollectionItem[];
  months: CollectionMonth[];
  needsLink: boolean;
  /** Cliente marcado como "exige nota fiscal". */
  requiresInvoice: boolean;
  /** Notas anexadas a esta cobrança (vencimento + etapa atuais). */
  invoiceCount: number;
  message: string;
  /** E-mail do cadastro (vazio = sem e-mail) e o texto pronto para copiar. */
  email: string;
  emailSubject: string;
  emailBody: string;
}

const key = (entry: CollectionEntry) => ({ clientId: entry.clientId, dueDate: entry.dueDate, stage: entry.stage });

export const fetchCollections = () =>
  apiRequest<{ items: CollectionEntry[] }>('/admin/collections').then((d) => d.items);
/** Clique em "Abrir no WhatsApp" (open) ou "Não enviei" (open = false). */
export const markOpened = (entry: CollectionEntry, open = true) =>
  apiRequest('/admin/collections/opened', { method: 'POST', body: { ...key(entry), open } });
/** Confirmação da equipe, quando o Evolution não confirmou. */
export const markSent = (entry: CollectionEntry, via: 'manual' | 'email' = 'manual') =>
  apiRequest('/admin/collections/sent', { method: 'POST', body: { ...key(entry), via } });
export const generateLink = (entry: CollectionEntry) =>
  apiRequest<{ url: string }>(`/admin/collections/${entry.clientId}/link`, { method: 'POST' });

export const whatsappUrl = (entry: CollectionEntry) =>
  entry.whatsapp ? `https://wa.me/${entry.whatsapp}?text=${encodeURIComponent(entry.message)}` : null;
export const dayMonth = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

export function whenLabel(entry: CollectionEntry): string {
  if (entry.days < 0) return `${-entry.days} ${entry.days === -1 ? 'dia' : 'dias'} de atraso (o mais antigo)`;
  if (entry.days === 0) return 'Vence hoje';
  if (entry.days === 1) return 'Vence amanhã';
  return `Vence em ${entry.days} dias`;
}

/** Espelha backend/src/collections/history.ts. */
export interface CollectionHistory {
  clientName: string;
  summary: { sent: number; whatsapp: number; manual: number; email: number; awaiting: number; lastSentAt: string | null };
  dues: Array<{
    dueDate: string; totalCents: number; paidCents: number; paid: boolean;
    items: Array<{ description: string; amountCents: number; paid: boolean }>;
    sends: Array<{ order: number; stage: string; via: 'whatsapp' | 'manual' | 'email' | null; sentAt: string | null; openedAt: string | null }>;
    invoices: Array<{ id: string; stage: string; number: string; fileName: string; createdAt: string }>;
  }>;
}

export const fetchHistory = (clientId: string) =>
  apiRequest<CollectionHistory>(`/admin/collections/${clientId}/history`);

/** Etapa da régua em português (d7, d1, d0, late1, late7…). */
export function stageLabel(stage: string): string {
  if (stage === 'early') return 'Aviso antecipado';
  if (stage === 'd7') return 'Até 7 dias antes';
  if (stage === 'd1') return 'Véspera';
  if (stage === 'd0') return 'No dia';
  const late = Number(stage.replace('late', ''));
  return `${late} ${late === 1 ? 'dia' : 'dias'} de atraso`;
}

/** Nota fiscal enviada junto: só PDF, até 5 MB. */
export const INVOICE_MAX_BYTES = 5 * 1024 * 1024;

export const uploadInvoice = (entry: CollectionEntry, file: { fileName: string; contentBase64: string }, number: string) =>
  apiRequest<{ id: string }>('/admin/collections/invoices', { method: 'POST', body: { ...key(entry), ...file, number } });

export const setRequiresInvoice = (clientId: string, requires: boolean) =>
  apiRequest(`/admin/collections/${clientId}/requires-invoice`, { method: 'PUT', body: { requires } });

/** Baixa a nota (vem em base64 pela rota autenticada) e salva no computador. */
export async function downloadInvoice(id: string): Promise<void> {
  const { fileName, contentBase64 } = await apiRequest<{ fileName: string; contentBase64: string }>(
    `/admin/collections/invoices/${id}`);
  const bytes = Uint8Array.from(atob(contentBase64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
