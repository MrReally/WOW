import { buildApp } from "./app.js";
import { runMigrations } from "./core/migrate.js";
import { closePool, pool } from "./core/db.js";
import { seedDemo } from "./seedData.js";
import { startTelegramBot } from "./core/telegramBot.js";
import { env } from "./env.js";

async function main() {
  // Apply migrations on boot so a fresh container is usable immediately.
  await runMigrations();

  const { app, wiring } = await buildApp();

  // Default roles (Owner/Warehouse/Tech) always exist.
  await wiring.people.service.ensureDefaultRoles();

  // First-run convenience for containers: load demo data into an empty DB.
  if (env.seedOnStart) {
    const existing = await wiring.people.service.list();
    if (existing.length === 0) {
      app.log.info("[seed] empty database — loading demo data");
      await seedDemo({
        people: wiring.people.service,
        equipment: wiring.equipment.service,
        projects: wiring.projects.service,
        finance: wiring.finance.service,
        venues: wiring.venues.service,
        plans: wiring.plans.service,
        catalog: wiring.catalog.service,
        supplies: wiring.supplies.service,
      });
    }
  }

  // Repair projects that became fully settled before all settlement-changing
  // operations emitted a completion recheck event.
  await wiring.reconcileSettledProjects();

  await app.listen({ port: env.port, host: "0.0.0.0" });

  // R3 is deliberately opt-in and test-only. It never starts for a production
  // database, even if the environment flag is accidentally set.
  let stopSiteWorker = () => Promise.resolve();
  if (env.siteWorker.enabled) {
    const currentDb = (await pool.query<{ current_database: string }>("SELECT current_database() AS current_database")).rows[0]?.current_database;
    if (env.isProd || currentDb !== "sever_test") {
      app.log.warn({ currentDb, production: env.isProd }, "[site-worker] refused: R3 worker is restricted to sever_test");
    } else {
      const worker = wiring.siteIntegration.service.createWorker({
        concurrency: env.siteWorker.concurrency,
        pollMs: env.siteWorker.pollMs,
        leaseSeconds: env.siteWorker.leaseSeconds,
        maxAttempts: env.siteWorker.maxAttempts,
        onDiagnostic: event => app.log.info({ event: event.event, status: event.status }, "[site-worker] queue state"),
      });
      worker.start();
      stopSiteWorker = () => worker.stop();
      app.log.info("[site-worker] enabled for isolated test preflight");
    }
  }

  // Telegram notifications bot (long polling). No-op without a token.
  const stopTelegramBot = startTelegramBot({ people: wiring.people.service, appSettings: wiring.appSettings.service, finance: wiring.finance.service, projects: wiring.projects.service, equipment: wiring.equipment.service, onCallback: wiring.handleTelegramCallback });
  wiring.startReminderScheduler();
  wiring.startProjectProblemScheduler();
  wiring.startClientFollowupScheduler();
  wiring.startInventoryScheduler();

  const shutdown = async () => {
    await stopSiteWorker();
    stopTelegramBot();
    await app.close();
    await closePool();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("[api] failed to start:", err);
  process.exit(1);
});
