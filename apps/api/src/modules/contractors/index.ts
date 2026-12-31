import type { Contractors } from "@sever/contracts";
import { query, type Sql } from "../../core/db.js";
import type { SiteConversionTarget } from "@sever/contracts/site-integration";
import type { SeverModule } from "../../core/module.js";
import { contractorsMigration } from "./migration.js";
import { registerContractorsRoutes } from "./routes.js";
import { createContractorsService } from "./service.js";

export function createContractorsModule(db: Sql, isEquipmentUsed?: (id:string) => Promise<boolean>): SeverModule<Contractors.ContractorsService> {
  const service = createContractorsService(db, isEquipmentUsed);
  return { name:"contractors", migration:contractorsMigration, service, registerRoutes:(app, ctx) => registerContractorsRoutes(app, ctx, service) };
}

/** Catalog quotation is a reference only; manager must enter the actual supplier total. */
export async function siteContractorTargets(sql: Sql, ids: string[], lock: boolean): Promise<SiteConversionTarget[]> {
  if (!ids.length) return [];
  const rows = await query<{ id: string; contractor_id: string; name: string; available_qty: number; max_qty: number | null; reference: string | null; warehouse_id: string | null }>(sql,
    `SELECT id, contractor_id, name, available_qty, max_qty, COALESCE(dry_rental_cost_eur, default_cost_eur) AS reference, warehouse_id FROM contractors.equipment WHERE id=ANY($1::uuid[]) AND archived_at IS NULL ORDER BY id ${lock ? "FOR SHARE" : ""}`, [ids]);
  return rows.map(row => ({ targetKind: "contractor_catalog", targetId: row.id, contractorId: row.contractor_id, name: row.name, maxQty: row.max_qty, availableQty: row.available_qty, referenceCostEUR: row.reference === null ? null : Number(row.reference), warehouseId: row.warehouse_id }));
}