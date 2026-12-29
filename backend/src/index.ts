import { createApp } from './app';
import { env, assertRuntimeEnv } from './env';
import { getPool, closeDb } from './db/pool';
import { runMigrations } from './db/migrate';
import { probeDb } from './db/probe';
import { Runtime } from './runtime/lifecycle';
import { safeError } from './runtime/errors';
import { financeWorker } from './finance/worker';
import { reconciliationJob } from './finance/reconciliationJob';
import { realtimeBus } from './realtime/bus';
import { reminderWorker } from './reminders/worker';
import { personalReportWorker } from './personalReports/worker';
import { dailyReminderWorker } from './dailyReminders/worker';
import { groupLinkJob } from './whatsapp/groupLinks';
import { storeReconcileJob } from './modules/store';
import { randomUUID } from 'node:crypto';

export async function main(): Promise<void> {
  assertRuntimeEnv();
  const runtime = new Runtime({
    validate: assertRuntimeEnv,
    acquire: () => getPool().connect(),
    migrate: async (client) => { if (env.runMigrationsOnBoot) await runMigrations(client); },
    probe: probeDb,
    startJobs: () => {
      const report = (event: string) => (error: unknown) => app.log.error({ event, errorId: randomUUID(), ...safeError(error) });
      financeWorker.start();
      reminderWorker.start(report('reminder.worker.failed'));
      personalReportWorker.start(report('personal_report.worker.failed'));
      dailyReminderWorker.start(report('daily_reminder.worker.failed'));
      groupLinkJob.start(report('group_link.job.failed'));
      storeReconcileJob.start(app);
      reconciliationJob.start(report('finance.reconciliation.failed'));
      void realtimeBus.start().catch(report('realtime.start.failed'));
    },
  });
  const app = createApp(runtime);
  let stopping = false;
  const shutdown = async (exitCode: number) => {
    if (stopping) return;
    stopping = true;
    runtime.drain();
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
    process.exit(exitCode);
  };
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => { void shutdown(0); });
  }
  try {
    // Listen first: liveness responds while runtime.start waits for DB/schema.
    await app.listen({ host: '0.0.0.0', port: env.port });
    app.log.info({ event: 'runtime.listening', node: process.version });
    await runtime.start();
  } catch (error) {
    app.log.error({ event: 'runtime.start.failed', errorId: randomUUID(), ...safeError(error) });
    await shutdown(1);
  }
}

// Imports are inert: tests compose Fastify without listening or starting jobs.
if (require.main === module) {
  void main().catch((error: unknown) => {
    console.error({ event: 'runtime.config.failed', errorId: randomUUID(), ...safeError(error) });
    process.exit(1);
  });
}
