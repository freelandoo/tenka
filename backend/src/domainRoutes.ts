import type { FastifyInstance } from 'fastify';
import { authRoutes } from './auth/routes';
import { projectRoutes } from './modules/projects';
import { dailyRoutes } from './modules/dailies';
import { notificationRoutes } from './modules/notifications';
import { userRoutes } from './modules/users';
import { portalRoutes } from './modules/portal';
import { clientRoutes } from './modules/clients';
import { leadRoutes } from './modules/leads';
import { costRoutes } from './modules/costs';
import { eventRoutes } from './modules/events';
import { whatsappRoutes } from './modules/whatsapp';
import { conversationLinkRoutes } from './modules/conversationLinks';
import { webhookRoutes } from './modules/webhooks';
import { meetingRoutes } from './modules/meetings';
import { financeRoutes } from './modules/finance';
import { financeLedgerRoutes } from './modules/financeLedger';
import { subscriptionMethodChangeRoutes } from './modules/subscriptionMethodChanges';
import { financeExternalPaymentRoutes } from './modules/financeExternalPayments';
import { clientContactSuggestionRoutes } from './modules/clientContactSuggestions';
import { projectPlanAdjustmentRoutes } from './modules/projectPlanAdjustments';
import { recurringItemRoutes } from './modules/recurringItems';
import { financeClientLinkRoutes } from './modules/financeClientLinks';
import { financePaymentLinkRoutes } from './modules/financePaymentLinks';
import { financeSubscriptionLinkRoutes } from './modules/financeSubscriptionLinks';
import { cardAuthorizationRoutes } from './modules/cardAuthorizations';
import { storeRoutes } from './modules/store';
import { storeAdminRoutes } from './modules/storeAdmin';
import { reminderRoutes } from './reminders/routes';
import { personalReportRoutes } from './personalReports/routes';
import { followupRoutes } from './followup/routes';
import { collectionRoutes } from './collections/routes';
import { auditEventRoutes } from './modules/auditEvents';

/** Registration only: no listen, migrations or background starts. */
export async function domainRoutes(app: FastifyInstance): Promise<void> {
  await app.register(authRoutes);
  await app.register(projectRoutes);
  await app.register(dailyRoutes);
  await app.register(notificationRoutes);
  await app.register(userRoutes);
  // Portal do cliente (/me/*): a única superfície aberta a `role: 'client'`.
  await app.register(portalRoutes);
  await app.register(clientRoutes);
  // Leads do site: `POST /leads` é público (ver modules/leads.ts).
  await app.register(leadRoutes);
  await app.register(costRoutes);
  await app.register(eventRoutes);
  await app.register(whatsappRoutes);
  await app.register(conversationLinkRoutes);
  await app.register(reminderRoutes);
  await app.register(personalReportRoutes);
  await app.register(followupRoutes);
  await app.register(collectionRoutes);
  await app.register(meetingRoutes);
  await app.register(financeRoutes);
  await app.register(financeLedgerRoutes);
  await app.register(subscriptionMethodChangeRoutes);
  await app.register(financeExternalPaymentRoutes);
  await app.register(clientContactSuggestionRoutes);
  await app.register(projectPlanAdjustmentRoutes);
  await app.register(recurringItemRoutes);
  await app.register(financeClientLinkRoutes);
  await app.register(financePaymentLinkRoutes);
  await app.register(financeSubscriptionLinkRoutes);
  // Link publico de autorizacao financeira; rotas administrativas continuam
  // protegidas por JWT e a tokenizacao real fica bloqueada fora do Sandbox.
  await app.register(cardAuthorizationRoutes);
  // Loja pública: catálogo (L1). Independente do financeiro do Asaas.
  await app.register(storeRoutes);
  await app.register(storeAdminRoutes);
  await app.register(auditEventRoutes);
  // Webhook da Evolution: não passa por auth de painel (valida x-webhook-secret).
  await app.register(webhookRoutes);

}
