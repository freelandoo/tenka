import Fastify from 'fastify';
import cors from '@fastify/cors';
import { env, hasDatabase, assertAuthEnv } from './env';
import { corsOrigin } from './cors';
import { pingDb, closeDb } from './db/pool';
import { runMigrations } from './db/migrate';
import { authRoutes } from './auth/routes';
import { projectRoutes } from './modules/projects';
import { dailyRoutes } from './modules/dailies';
import { notificationRoutes } from './modules/notifications';
import { userRoutes } from './modules/users';
import { managementRoutes } from './modules/management';
import { portalRoutes } from './modules/portal';
import { clientRoutes } from './modules/clients';
import { clientOverviewRoutes } from './modules/clientOverview';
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
import { storeReconcileJob, storeRoutes } from './modules/store';
import { storeAdminRoutes } from './modules/storeAdmin';
import { financeWorker } from './finance/worker';
import { reconciliationJob } from './finance/reconciliationJob';
import { realtimeBus } from './realtime/bus';
import { reminderRoutes } from './reminders/routes';
import { reminderWorker } from './reminders/worker';
import { personalReportRoutes } from './personalReports/routes';
import { followupRoutes } from './followup/routes';
import { collectionRoutes } from './collections/routes';
import { groupLinkJob } from './whatsapp/groupLinks';
import { personalReportWorker } from './personalReports/worker';
import { dailyReminderWorker } from './dailyReminders/worker';
import { auditEventRoutes } from './modules/auditEvents';

const app = Fastify({
  logger: { level: env.nodeEnv === 'production' ? 'info' : 'debug' },
});

async function main(): Promise<void> {
  assertAuthEnv();

  await app.register(cors, {
    origin: corsOrigin(env.corsOrigin),
    credentials: true,
  });

  await app.register(authRoutes);
  await app.register(projectRoutes);
  await app.register(dailyRoutes);
  await app.register(notificationRoutes);
  await app.register(userRoutes);
  // Portal do cliente (/me/*): a única superfície aberta a `role: 'client'`.
  await app.register(portalRoutes);
  await app.register(managementRoutes);
  await app.register(clientRoutes);
  await app.register(clientOverviewRoutes);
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

  // Liveness/healthcheck do Railway. Sempre 200 — o status do banco é
  // informativo, para o serviço subir verde mesmo antes de o Postgres existir.
  app.get('/health', async () => ({
    status: 'ok',
    service: 'tenka-backend',
    db: await pingDb(),
    time: new Date().toISOString(),
  }));

  // Readiness separado do liveness: deploys continuam subindo, mas tráfego e
  // operação podem distinguir um processo vivo de um banco realmente pronto.
  app.get('/ready', async (_req, reply) => {
    const db = await pingDb();
    return reply.code(db ? 200 : 503).send({
      status: db ? 'ready' : 'not-ready',
      service: 'tenka-backend',
      db,
      time: new Date().toISOString(),
    });
  });

  app.get('/', async () => ({
    name: 'tenka-backend',
    message: 'API do TENKA — esqueleto (fase F1). Rotas de domínio chegam nas próximas fases.',
  }));

  const startBackgroundJobs = () => {
    financeWorker.start();
    reminderWorker.start((err) => app.log.error({ err }, 'Falha no worker de lembretes internos'));
    personalReportWorker.start((err) => app.log.error({ err }, 'Falha no worker de resumos pessoais'));
    dailyReminderWorker.start((err) => app.log.error({ err }, 'Falha no worker de avisos das diárias'));
    groupLinkJob.start((err) => app.log.warn({ err }, 'Falha ao vincular grupos do WhatsApp aos projetos'));
    // Loja (Mercado Pago): independente do Asaas; só liga com o MP configurado.
    storeReconcileJob.start(app);
    reconciliationJob.start((err) => {
      app.log.error({ err }, 'Falha na conciliação automática do Asaas');
    });
  };

  if (hasDatabase && env.runMigrationsOnBoot) {
    // O processo só aceita tráfego depois que o schema necessário por esta
    // versão existe. Uma migration inválida derruba o deploy em vez de deixar
    // `/ready` verde com rotas financeiras quebradas.
    await runMigrations();
    startBackgroundJobs();
  } else if (!hasDatabase) {
    app.log.warn('DATABASE_URL ausente — servidor no ar, mas sem banco.');
  } else {
    startBackgroundJobs();
  }

  await app.listen({ host: process.env.TENKA_LOCAL_ONLY === 'true' ? '127.0.0.1' : '0.0.0.0', port: env.port });
  app.log.info({ node: process.version }, 'versão do Node');

  // Realtime (SSE): conexão dedicada em LISTEN. Independe das migrations —
  // reconecta sozinha se o banco ainda não estiver pronto.
  if (hasDatabase) {
    realtimeBus.start().catch((err) => {
      app.log.error({ err }, 'Falha ao iniciar o barramento de realtime');
    });
  }
}

// Encerramento gracioso (Railway envia SIGTERM em cada novo deploy).
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, async () => {
    app.log.info(`${sig} recebido — encerrando.`);
    await realtimeBus.stop().catch(() => {});
    financeWorker.stop();
    reminderWorker.stop();
    personalReportWorker.stop();
    dailyReminderWorker.stop();
    groupLinkJob.stop();
    reconciliationJob.stop();
    storeReconcileJob.stop();
    await app.close().catch(() => {});
    await closeDb().catch(() => {});
    process.exit(0);
  });
}

main().catch((err) => {
  app.log.error({ err }, 'Falha ao iniciar o servidor');
  process.exit(1);
});
