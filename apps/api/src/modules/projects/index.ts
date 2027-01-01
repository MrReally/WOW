import type { AppSettings, Equipment } from "@sever/contracts";
import type { EquipmentTransactionService } from "../equipment/index.js";
import type { Sql } from "../../core/db.js";
import type { EventBus } from "../../core/eventBus.js";
import type { SeverModule } from "../../core/module.js";
import { stockBreakdownLoader } from "./availabilityQuery.js";
import { projectsMigration } from "./migration.js";
import { createProjectsService } from "./service.js";
import { registerProjectsRoutes } from "./routes.js";

export function createProjectsModule(
  db: Sql,
  bus: EventBus,
  loadEquipmentUnits: (unitIds: string[]) => Promise<(Equipment.EquipmentUnitDTO | null)[]>,
  loadEquipmentModels: (modelIds: string[]) => Promise<(Equipment.EquipmentModelDTO | null)[]>,
  loadEquipmentKit: (kitId: string) => Promise<Equipment.EquipmentKitDTO | null>,
  appSettings: AppSettings.AppSettingsService,
  loadVenueName: (venueId: string | null) => Promise<string | null>,
  loadContractorCatalogItems: (ids: string[]) => Promise<{id:string;maxQty:number|null;note:string|null}[]>,
  equipment: EquipmentTransactionService,
  syncEstimate: NonNullable<Parameters<typeof createProjectsService>[8]>, hasSupplierPayment?: (sql: Sql, projectId: string, contractorId: string) => Promise<boolean>,
): SeverModule<ReturnType<typeof createProjectsService>> {
  const service = createProjectsService(db, bus, loadEquipmentUnits, loadEquipmentModels, loadEquipmentKit, appSettings, loadVenueName, loadContractorCatalogItems, syncEstimate, equipment, hasSupplierPayment);
  return {
    name: "projects",
    migration: projectsMigration,
    service,
    registerRoutes: (app, ctx) => registerProjectsRoutes(app, ctx, service, stockBreakdownLoader(equipment)),
  };
}

export { assertOperationsProjectScope } from "./projectScope.js";
