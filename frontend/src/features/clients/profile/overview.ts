import { apiRequest } from '../../../lib/api/client';
import type { ClientWithTotals, CostRow } from '../../../lib/supabase/database.types';
import type { FinanceLedgerRow } from '../../finance/financeService';
import type { LeadStatus } from '../siteLeadsService';

/** Espelha backend/src/modules/clientOverview.ts. */
export interface ClientOverview {
  today: string;
  client: ClientWithTotals;
  people: Array<{ id: string; name: string; role: 'admin' | 'staff' | 'client'; active: boolean; email: string }>;
  projects: Array<{ id: string; name: string; status: 'inicio' | 'em_andamento' | 'finalizado'; color_key: string;
    due_date: string; finalized_at: string | null; archived_at: string | null; created_at: string; value_cents: number;
    monthly_fee_cents: number; subscription_active: boolean; due_day: number | null; lead_name: string | null }>;
  services: Array<{ id: string; name: string; amount_cents: number; frequency: string; status: 'active' | 'paused';
    next_due_date: string; project_name: string }>;
  dailies: Array<{ id: string; title: string; day: string; row_key: 'planejamento' | 'execucao';
    project_name: string; assignee_name: string | null }>;
  reviews: Array<{ id: string; project_id: string; version: number; title: string; link: string; created_at: string;
    decision: 'approved' | 'changes' | null; feedback: string; reviewed_at: string | null; project_name: string }>;
  conversations: Array<{ id: string; push_name: string; phone: string; is_group: boolean; unread: number;
    last_message_at: string; last_message_preview: string; created_at: string }>;
  leads: Array<{ id: string; name: string; company: string; message: string; status: LeadStatus; value_cents: number | null;
    loss_reason: string; origin_code: string; page_path: string; created_at: string; converted_project_id: string | null }>;
  orders: Array<{ id: string; status: string; total_cents: number; items: Array<{ name?: string }>; created_at: string;
    paid_at: string | null; charges: Array<{ id: string; kind: 'payment' | 'subscription'; status: string; description: string;
      amount_cents: number; interval_months: number | null; subscription_status: string | null; cancel_at: string | null;
      last_paid_at: string | null }> }>;
  movements: FinanceLedgerRow[];
  money: { movement_count: number; received_cents: number; received_year_cents: number; receivable_cents: number;
    overdue_cents: number; overdue_since: string | null; next_due: string | null; first_paid_at: string | null;
    last_paid_at: string | null; due_paid_count: number; on_time_count: number; cost_cents: number; cost_month_cents: number };
  costs: CostRow[];
  audit: Array<{ id: string; occurred_at: string; area: string; action: string; entity_label: string;
    actor_name: string | null; origin: string; status: string }>;
  followup: { projectId: string; phase: 'producao' | 'entregue'; band: string; elapsed: number;
    lastContactAt: string | null; clientWaiting: boolean; conversationId: string | null; paused: boolean } | null;
  collection: { dueDate: string; days: number; totalCents: number;
    /** Aviso da etapa de hoje; e o último de qualquer etapa deste vencimento. */
    sentAt: string | null; lastSentAt: string | null } | null;
}

export const fetchClientOverview = (id: string) => apiRequest<ClientOverview>(`/admin/clients/${id}/overview`);
