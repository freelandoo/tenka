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
