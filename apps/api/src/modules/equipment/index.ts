import { query, type Sql } from "../../core/db.js";
import type { SiteConversionTarget } from "@sever/contracts/site-integration";
import type { EventBus } from "../../core/eventBus.js";
import type { SeverModule } from "../../core/module.js";
import { equipmentMigration } from "./migration.js";
import { createEquipmentService } from "./service.js";
import { registerEquipmentRoutes } from "./routes.js";

export type EquipmentTransactionService = ReturnType<typeof createEquipmentService>;

export function createEquipmentModule(
  db: Sql,
  bus: EventBus
): SeverModule<ReturnType<typeof createEquipmentService>> {
  const service = createEquipmentService(db, bus);
  return {
    name: "equipment",
    migration: equipmentMigration,
    service,
    registerRoutes: (app, ctx) => registerEquipmentRoutes(app, ctx, service),
  };
}

/** Current active catalog targets, locked when a manual conversion commits. */
export async function siteOwnTargets(sql: Sql, ids: string[], lock: boolean): Promise<SiteConversionTarget[]> {
  if (!ids.length) return [];
  const models = await query<{ id: string; name: string }>(sql, `SELECT id, name FROM equipment.models WHERE id=ANY($1::uuid[]) AND archived_at IS NULL ORDER BY id ${lock ? "FOR SHARE" : ""}`, [ids]);
  if (lock) {
    // Prevent stock/status changes during the same availability check and reservation write.
    await query(sql, "SELECT id FROM equipment.units WHERE model_id=ANY($1::uuid[]) ORDER BY id FOR SHARE", [ids]);
    await query(sql, "SELECT model_id FROM equipment.model_stock WHERE model_id=ANY($1::uuid[]) ORDER BY model_id, warehouse_id FOR SHARE", [ids]);
  }
  return models.map(row => ({ targetKind: "own_model", targetId: row.id, contractorId: null, name: row.name, maxQty: null, availableQty: null, referenceCostEUR: null, warehouseId: null }));
}

/** Confirm that a contractor itself still exists without exposing contacts. */
export async function siteContractorIds(sql: Sql, ids: string[], lock: boolean): Promise<string[]> {
  if (!ids.length) return [];
  return (await query<{ id: string }>(sql, `SELECT id FROM equipment.contractors WHERE id=ANY($1::uuid[]) ORDER BY id ${lock ? "FOR SHARE" : ""}`, [ids])).map(row => row.id);
}