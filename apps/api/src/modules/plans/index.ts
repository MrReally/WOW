import type { Plans, Equipment } from "@sever/contracts";
import type { Sql } from "../../core/db.js";
import type { SeverModule } from "../../core/module.js";
import { plansMigration } from "./migration.js";
import { createPlansService } from "./service.js";
import { registerPlansRoutes } from "./routes.js";

export function createPlansModule(db: Sql, assigned: (projectId: string, userId: string) => Promise<boolean>,
  models: () => Promise<Equipment.EquipmentModelDTO[]>, projectVenue: (id:string)=>Promise<string|null>, venueExists:(id:string)=>Promise<boolean>,
  sources: Plans.CatalogSources): SeverModule<Plans.PlansService> {
  const service = createPlansService(db);
  return {
    name: "plans",
    migration: plansMigration,
    service,
    registerRoutes: (app, ctx) => registerPlansRoutes(app, ctx, service, assigned, models, projectVenue, venueExists, sources),
  };
}
