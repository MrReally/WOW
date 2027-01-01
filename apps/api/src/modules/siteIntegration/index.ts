import type { SeverModule } from "../../core/module.js";
import type { Pool } from "pg";
import { siteIntegrationMigration } from "./migration.js";
import { importApprovedSiteMappings } from "./importApprovedMappings.js";
import { createSiteImportWorker, type SiteImportDependencies } from "./importWorker.js";
import { createSiteOrderReview, type SiteReviewDependencies } from "./review.js";
import { createSiteConversion, type SiteConversionDependencies } from "./conversion.js";
import { registerSiteOrderRoutes, type SiteOrderProjectReader } from "./reviewRoutes.js";
import { registerSiteIntegrationRoutes } from "./routes.js";
import { createSiteIntegrationService } from "./service.js";
import { createSiteIntegrationWorker, createSitePreflightHandler, type SiteWorkerOptions } from "./worker.js";

export interface SiteIntegrationModuleService extends ReturnType<typeof createSiteIntegrationService> {
  importApprovedMappings(value: unknown): Promise<{ inserted: number; unchanged: number }>;
  /** Preflight: received orders become ready_for_import. No business writes. */
  createWorker(options?: SiteWorkerOptions): ReturnType<typeof createSiteIntegrationWorker>;
  /** Import: ready_for_import orders become one draft project each. */
  createImportWorker(options?: SiteWorkerOptions): ReturnType<typeof createSiteImportWorker>;
}

export type SiteIntegrationDependencies = SiteImportDependencies & SiteReviewDependencies & { readProject: SiteOrderProjectReader; conversion: SiteConversionDependencies };

export function createSiteIntegrationModule(db: Pool, dependencies: SiteIntegrationDependencies): SeverModule<SiteIntegrationModuleService> {
  const receiver = createSiteIntegrationService(db);
  const preflight = createSitePreflightHandler(db);
  const review = createSiteOrderReview(db, dependencies);
  const conversion = createSiteConversion(db, dependencies.conversion);
  return {
    name: "siteIntegration",
    migration: siteIntegrationMigration,
    service: {
      ...receiver,
      importApprovedMappings: value => importApprovedSiteMappings(db, value),
      createWorker: options => createSiteIntegrationWorker(db, preflight, options),
      createImportWorker: options => createSiteImportWorker(db, dependencies, options),
    },
    registerRoutes: (app, ctx) => {
      registerSiteIntegrationRoutes(app, receiver);
      registerSiteOrderRoutes(app, ctx, review, dependencies.readProject, conversion);
    },
  };
}
