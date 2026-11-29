import type { SeverModule } from "../../core/module.js";
import type { Pool } from "pg";
import { siteIntegrationMigration } from "./migration.js";
import { importApprovedSiteMappings } from "./importApprovedMappings.js";
import { registerSiteIntegrationRoutes } from "./routes.js";
import { createSiteIntegrationService } from "./service.js";
import { createSiteIntegrationWorker, createSitePreflightHandler, type SiteWorkerOptions } from "./worker.js";

export function createSiteIntegrationModule(db: Pool): SeverModule<ReturnType<typeof createSiteIntegrationService> & { importApprovedMappings: (value: unknown) => Promise<{ inserted: number; unchanged: number }>; createWorker: (options?: SiteWorkerOptions) => ReturnType<typeof createSiteIntegrationWorker> }> {
  const receiver = createSiteIntegrationService(db);
  const preflight = createSitePreflightHandler(db);
  return {
    name: "siteIntegration",
    migration: siteIntegrationMigration,
    service: {
      ...receiver,
      importApprovedMappings: value => importApprovedSiteMappings(db, value),
      createWorker: options => createSiteIntegrationWorker(db, preflight, options),
    },
    registerRoutes: app => registerSiteIntegrationRoutes(app, receiver),
  };
}
