import type { Projects } from "@sever/contracts";
import type { SiteConversionBlocker, SiteConversionLineDTO, SiteConversionTarget } from "@sever/contracts/site-integration";
import { one, query, type Sql } from "../../core/db.js";
import { Conflict } from "../../core/errors.js";
import { assertSiteWriteDatabase } from "../../core/siteWriteGate.js";

export interface SiteConversionDraft {
  projectId: string;
  draft: Projects.ImportSiteDraftInput;
  /** Price before overall discount, in integer cents, once for each original site line. */
  prices: Record<string, number>;
}
interface RequestRow {
  id: string; source_import_id: string; source_site_line_id: string; source_mapping_component_key: string;
  target_kind: "own_model" | "contractor_catalog"; target_id: string; contractor_id: string | null;
  site_quantity: number; qty_per_site_unit: string; requested_quantity: string; review_status: string;
}
interface ProjectRow {
  id: string; status: string; client_id: string; source_import_client_id: string | null; source_import_id: string; source_import_digest: string; source_import_environment: string;
  starts_at: Date | null; ends_at: Date | null; rental_days: number; service_mode: string; series_id: string | null;
}
export interface SiteConversionPrepared {
  lines: SiteConversionLineDTO[];
  blockers: SiteConversionBlocker[];
}
export interface SiteConversionSaved {
  reservations: string[]; contractorItems: string[];
  estimate: { source: "equipment" | "contractor"; sourceRefId: string; name: string; qty: number; priceEUR: number; costEUR: number }[];
}
type Dependencies = {
  lockModels: (sql: Sql, modelIds: string[]) => Promise<void>;
  availability: (modelId: string, startsAt: string, endsAt: string, sql: Sql) => Promise<Projects.ReservationAvailabilityDTO>;
  reserve: (sql: Sql, input: Projects.CreateReservationInput, startsAt: string, endsAt: string) => Promise<{ id: string } | null>;
  contractor: (sql: Sql, input: Projects.CreateContractorOrderInput, catalog: { id: string; note: string | null }[]) => Promise<{ id: string } | null>;
};
const key = (line: { siteLineId: string; componentKey: string }) => `${line.siteLineId}\u0000${line.componentKey}`;
const sameInstant = (value: Date | null, expected: string) => value?.getTime() === Date.parse(expected);

/** Both preview and the locked commit use this exact plan. No browser-supplied model, quantity, or client price. */
export function createProjectSiteConversion(deps: Dependencies) {
  /** Take the allocation locks before target-row locks: models (sorted), project, reservations. */
  async function lockWrites(sql: Sql, input: SiteConversionDraft): Promise<void> {
    await assertSiteWriteDatabase(sql);
    await deps.lockModels(sql, input.draft.equipment.filter(row => row.targetKind === "own_model").map(row => row.targetId));
    await query(sql, "SELECT id FROM projects.projects WHERE id=$1 FOR NO KEY UPDATE", [input.projectId]);
    await query(sql, "LOCK TABLE projects.reservations IN SHARE ROW EXCLUSIVE MODE");
  }
  async function prepare(sql: Sql, input: SiteConversionDraft, targets: SiteConversionTarget[], lock = false): Promise<SiteConversionPrepared> {
    const { projectId, draft, prices } = input;
    const project = await one<ProjectRow>(sql, `SELECT id,status,client_id,source_import_client_id,source_import_id,source_import_digest,source_import_environment,starts_at,ends_at,rental_days,service_mode,series_id FROM projects.projects WHERE id=$1 ${lock ? "FOR NO KEY UPDATE" : ""}`, [projectId]);
    const blockers: SiteConversionBlocker[] = [];
    if (!project?.source_import_client_id || project.client_id !== project.source_import_client_id) blockers.push("client_binding_changed");
    if (!project || project.status !== "draft" || project.series_id !== null || project.source_import_id !== draft.sourceImportId || project.source_import_digest !== draft.digest || project.source_import_environment !== "test" || !sameInstant(project.starts_at, draft.startsAt) || !sameInstant(project.ends_at, draft.endsAt) || project.rental_days !== draft.rentalDays || project.service_mode !== draft.serviceMode) blockers.push("project_changed");
    if (await one(sql, `SELECT 1 FROM projects.reservations WHERE project_id=$1 UNION ALL SELECT 1 FROM projects.contractor_items WHERE project_id=$1 UNION ALL SELECT 1 FROM projects.project_roles WHERE project_id=$1 UNION ALL SELECT 1 FROM projects.assignments WHERE project_id=$1 LIMIT 1`, [projectId])) blockers.push("existing_work");
    const rows = await query<RequestRow>(sql, `SELECT * FROM projects.requested_equipment WHERE project_id=$1 ORDER BY source_site_line_id,source_mapping_component_key ${lock ? "FOR UPDATE" : ""}`, [projectId]);
    const expected = new Map(draft.equipment.map(item => [key(item), item]));
    const actual = new Set<string>();
    for (const row of rows) {
      const k = key({ siteLineId: row.source_site_line_id, componentKey: row.source_mapping_component_key });
      const want = expected.get(k);
      if (!want || actual.has(k) || row.source_import_id !== draft.sourceImportId || row.target_kind !== want.targetKind || row.target_id !== want.targetId || row.contractor_id !== want.contractorId || row.site_quantity !== want.siteQuantity || Number(row.qty_per_site_unit) !== want.qtyPerSiteUnit || Number(row.requested_quantity) !== want.requestedQuantity || !["pending_review", "ready"].includes(row.review_status)) blockers.push("request_changed");
      actual.add(k);
    }
    if (expected.size !== actual.size || Object.keys(prices).some(id => !rows.some(row => row.source_site_line_id === id))) blockers.push("request_changed");
    const targetById = new Map(targets.map(target => [`${target.targetKind}:${target.targetId}:${target.contractorId ?? ""}`, target]));
    const targetOf = (row: RequestRow) => targetById.get(`${row.target_kind}:${row.target_id}:${row.contractor_id ?? ""}`);
    const targetKey = (row: RequestRow) => `${row.target_kind}:${row.target_id}:${row.contractor_id ?? ""}`;
    const totals = new Map<string, number>();
    for (const row of rows) totals.set(targetKey(row), (totals.get(targetKey(row)) ?? 0) + Number(row.requested_quantity));
    const free = new Map<string, number | null>();
    const allocatedPrice = new Set<string>();
    const lines: SiteConversionLineDTO[] = [];
    for (const row of rows) {
      const target = targetOf(row), qty = Number(row.requested_quantity), k = targetKey(row);
      const lineBlockers: SiteConversionBlocker[] = [];
      if (!target) lineBlockers.push("target_unavailable");
      if (!Number.isSafeInteger(qty) || qty < 1 || qty > 10000) lineBlockers.push("invalid_quantity");
      if (target?.targetKind === "own_model" && !blockers.includes("project_changed")) {
        if (!free.has(k)) free.set(k, (await deps.availability(target.targetId, draft.startsAt, draft.endsAt, sql)).free);
        if ((free.get(k) ?? 0) < totals.get(k)!) lineBlockers.push("stock_shortage");
      } else if (target?.targetKind === "contractor_catalog") {
        const limit = target.maxQty === null ? target.availableQty : Math.min(target.maxQty, target.availableQty ?? target.maxQty);
        free.set(k, limit);
        if (limit !== null && limit < totals.get(k)!) lineBlockers.push("supplier_limit");
      }
      const cents = allocatedPrice.has(row.source_site_line_id) ? 0 : prices[row.source_site_line_id];
      allocatedPrice.add(row.source_site_line_id);
      if (!Number.isSafeInteger(cents) || cents! < 0 || (target?.targetKind === "contractor_catalog" && cents! > 999999999999)) lineBlockers.push("request_changed");
      lines.push({ requestId: row.id, siteLineId: row.source_site_line_id, targetKind: row.target_kind, name: target?.name ?? null, quantity: qty, freeQuantity: free.get(k) ?? null, priceEUR: (cents ?? 0) / 100, supplierReferenceEUR: target?.referenceCostEUR ?? null, blockers: lineBlockers });
    }
    return { lines, blockers: [...new Set(blockers)] };
  }

  /** Executes only a plan just rebuilt inside the same transaction. Existing domain row primitives are reused. */
  async function save(sql: Sql, input: SiteConversionDraft, prepared: SiteConversionPrepared, targets: SiteConversionTarget[], supplierCostsEUR: Record<string, number>): Promise<SiteConversionSaved> {
    await assertSiteWriteDatabase(sql);
    if (prepared.blockers.length || prepared.lines.some(line => line.blockers.length)) throw Conflict("conversion plan is blocked");
    const rows = await query<RequestRow>(sql, "SELECT * FROM projects.requested_equipment WHERE project_id=$1 ORDER BY source_site_line_id,source_mapping_component_key", [input.projectId]);
    const result: SiteConversionSaved = { reservations: [], contractorItems: [], estimate: [] };
    for (const line of prepared.lines) {
      const row = rows.find(r => r.id === line.requestId)!;
      const target = targets.find(t => t.targetKind === row.target_kind && t.targetId === row.target_id && t.contractorId === row.contractor_id)!;
      let reservationId: string | null = null, contractorItemId: string | null = null, cost = 0;
      if (target.targetKind === "own_model") {
        reservationId = (await deps.reserve(sql, { projectId: input.projectId, modelId: target.targetId, qty: line.quantity }, input.draft.startsAt, input.draft.endsAt))!.id;
        result.reservations.push(reservationId);
      } else {
        cost = supplierCostsEUR[line.requestId]!;
        // This is a planned supplier order, not an actual booking/notification or payment.
        const order = await deps.contractor(sql, { projectId: input.projectId, contractorId: target.contractorId!, warehouseId: target.warehouseId, name: target.name, fulfillmentMode: "dry_rental", supplierPriceEUR: cost, clientPriceEUR: line.priceEUR, booked: false, lines: [{ catalogItemId: target.targetId, name: target.name, qty: line.quantity }] }, [{ id: target.targetId, note: null }]);
        contractorItemId = (await one<{ id: string }>(sql, "SELECT id FROM projects.contractor_items WHERE order_id=$1", [order!.id]))!.id;
        result.contractorItems.push(contractorItemId);
      }
      const changed = await query<{ id: string }>(sql, `UPDATE projects.requested_equipment SET review_status='converted', converted_reservation_id=$2, converted_contractor_item_id=$3, converted_at=clock_timestamp() WHERE id=$1 AND review_status IN ('pending_review','ready') RETURNING id`, [line.requestId, reservationId, contractorItemId]);
      if (changed.length !== 1) throw Conflict("requested equipment changed");
      result.estimate.push({ source: reservationId ? "equipment" : "contractor", sourceRefId: (reservationId ?? contractorItemId)!, name: target.name, qty: line.quantity, priceEUR: line.priceEUR, costEUR: cost });
    }
    // Keep the project as a draft; confirmation of event and logistics is a separate normal SEVER action.
    return result;
  }
  return { lockWrites, prepare, save };
}
