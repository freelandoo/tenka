import { apiRequest } from '../../lib/api/client';

export const LEAD_STATUS = {
  novo: 'Novo',
  contatado: 'Em conversa',
  qualificado: 'Qualificado',
  proposta: 'Reunião ou proposta',
  venda: 'Venda',
  perdido: 'Perdido',
  descartado: 'Descartado',
} as const;

export type LeadStatus = keyof typeof LEAD_STATUS;

export interface SiteLead {
  id: string;
  source: string;
  company?: string;
  converted_project_id?: string | null;
  /** Cliente já cadastrado com o mesmo projeto, conversa ou e-mail. */
  client_id?: string | null;
  first_daily_id?: string | null;
  first_daily_day?: string | null;
  name: string;
  email: string;
  phone: string;
  message: string;
  page_path: string;
  origin_code: string;
  channel: string;
  status: LeadStatus;
  value_cents: number | null;
  loss_reason: string;
  created_at: string;
}

export const fetchSiteLeads = () => apiRequest<{ leads: SiteLead[]; unidentified: number }>('/leads');

export const updateSiteLead = (id: string, body: { status: LeadStatus; valueCents?: number; lossReason?: string }) =>
  apiRequest<{ ok: true }>(`/leads/${id}`, { method: 'PATCH', body });
