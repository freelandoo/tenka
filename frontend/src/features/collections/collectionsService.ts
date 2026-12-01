import { apiRequest } from '../../lib/api/client';

/** Espelha backend/src/collections (list.ts e messages.ts). */
export type Bucket = 'atrasado' | 'hoje' | 'amanha' | 'semana';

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
  sentVia: 'whatsapp' | 'manual' | null;
  totalCents: number;
  items: CollectionItem[];
  months: CollectionMonth[];
  needsLink: boolean;
  message: string;
}

const key = (entry: CollectionEntry) => ({ clientId: entry.clientId, dueDate: entry.dueDate, stage: entry.stage });

export const fetchCollections = () =>
  apiRequest<{ items: CollectionEntry[] }>('/admin/collections').then((d) => d.items);
/** Clique em "Abrir no WhatsApp" (open) ou "Não enviei" (open = false). */
export const markOpened = (entry: CollectionEntry, open = true) =>
  apiRequest('/admin/collections/opened', { method: 'POST', body: { ...key(entry), open } });
/** Confirmação da equipe, quando o Evolution não confirmou. */
export const markSent = (entry: CollectionEntry) =>
  apiRequest('/admin/collections/sent', { method: 'POST', body: key(entry) });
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
  summary: { sent: number; whatsapp: number; manual: number; awaiting: number; lastSentAt: string | null };
  dues: Array<{
    dueDate: string; totalCents: number; paidCents: number; paid: boolean;
    items: Array<{ description: string; amountCents: number; paid: boolean }>;
    sends: Array<{ order: number; stage: string; via: 'whatsapp' | 'manual' | null; sentAt: string | null; openedAt: string | null }>;
  }>;
}

export const fetchHistory = (clientId: string) =>
  apiRequest<CollectionHistory>(`/admin/collections/${clientId}/history`);

/** Etapa da régua em português (d7, d1, d0, late1, late7…). */
export function stageLabel(stage: string): string {
  if (stage === 'd7') return 'Até 7 dias antes';
  if (stage === 'd1') return 'Véspera';
  if (stage === 'd0') return 'No dia';
  const late = Number(stage.replace('late', ''));
  return `${late} ${late === 1 ? 'dia' : 'dias'} de atraso`;
}
