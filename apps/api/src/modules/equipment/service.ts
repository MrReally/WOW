import { planningCapacity } from "./planningCapacity.js";
import type { Equipment, ID, Problem } from "@sever/contracts";
import { one, query, tx, type Sql } from "../../core/db.js";
import { BadRequest, NotFound } from "../../core/errors.js";
import type { EventBus } from "../../core/eventBus.js";

// ── Row types + mappers ──────────────────────────────────────────────────────

interface TypeRow {
  id: string;
  name: string;
  tracking_mode: Equipment.TrackingMode;
  reservation_assignment_mode: Equipment.ReservationAssignmentMode | null;
  created_at: Date;
}
interface CategoryRow { id:string; name:string; active:boolean; sort_order:number; created_at:Date }
interface KitRow { id:string; name:string; description:string|null; pricing_mode:Equipment.EquipmentKitPricingMode; daily_price_eur:string|null; archived_at:Date|null; created_at:Date }
interface KitComponentRow { model_id:string; qty:number; sort_order:number }
interface ModelRow {
  id: string;
  type_id: string;
  category_id: string | null;
  tracking_mode: Equipment.TrackingMode;
  reservation_assignment_mode: Equipment.ReservationAssignmentMode | null;
  type_reservation_assignment_mode: Equipment.ReservationAssignmentMode | null;
  name: string;
  subtype: string | null;
  manufacturer: string | null;
  image_url: string | null;
  unit_cost_eur: string;
  daily_price_eur: string;
  attrs: unknown;
  required_component_model_ids: string[];
  archived_at: Date | null;
  created_at: Date;
}
interface UnitRow {
  id: string;
  model_id: string;
  asset_tag: string;
  serial: string | null;
  status: Equipment.UnitStatus;
  warehouse_id: string | null;
  zone_id: string | null;
  current_project_id: string | null;
  installed_venue_id: string | null;
  notes: string | null;
  archived_at: Date | null;
  created_at: Date;
}
interface JournalRow {
  id: string;
  unit_id: string | null;
  model_id: string | null;
  qty: number | null;
  action: Equipment.JournalAction;
  from_status: Equipment.UnitStatus | null;
  to_status: Equipment.UnitStatus | null;
  project_id: string | null;
  warehouse_id: string | null;
  from_warehouse_id: string | null;
  to_warehouse_id: string | null;
  actor_id: string | null;
  note: string | null;
  at: Date;
}
interface WarehouseRow {
  id: string;
  place_id: string | null;
  name: string;
  address: string | null;
  is_default: boolean;
  is_temporary: boolean;
  created_at: Date;
}
interface StorageZoneRow {
  id: string;
  warehouse_id: string;
  parent_id: string | null;
  name: string;
  code: string;
  kind: Equipment.StorageZoneKind;
  active: boolean;
  sort_order: number;
  created_at: Date;
}
interface EquipmentSettingsRow {
  cable_connectors: string[];
  cable_name_format: string[];
  extension_name_format: string[];
}
interface CableConnectorRow { id:string; name:string; designation:string; image_data_url:string|null; active:boolean; created_at:Date }
interface ProblemRow {
  id: string;
  kind: Problem["kind"];
  severity: Problem["severity"];
  title: string;
  detail: string;
  refs: Record<string, string>;
  resolved: boolean;
  created_at: Date;
  resolved_at: Date | null;
}
interface ProblemListRow extends ProblemRow {
  unit_asset_tag: string | null;
  unit_model_name: string | null;
  unit_project_id: string | null;
}

const typeDTO = (r: TypeRow): Equipment.EquipmentTypeDTO => ({
  id: r.id,
  name: r.name,
  trackingMode: r.tracking_mode,
  reservationAssignmentMode: r.reservation_assignment_mode,
  createdAt: r.created_at.toISOString(),
});
const categoryDTO=(r:CategoryRow):Equipment.EquipmentCategoryDTO=>({id:r.id,name:r.name,active:r.active,sortOrder:r.sort_order,createdAt:r.created_at.toISOString()});
const kitDTO = (r: KitRow, components: KitComponentRow[]): Equipment.EquipmentKitDTO => ({
  id:r.id, name:r.name, description:r.description, pricingMode:r.pricing_mode,
  dailyPriceEUR:r.daily_price_eur === null ? null : Number(r.daily_price_eur),
  components:components.map(c=>({modelId:c.model_id,qty:c.qty,sortOrder:c.sort_order})),
  archivedAt:r.archived_at?.toISOString() ?? null, createdAt:r.created_at.toISOString(),
});
const modelDTO = (r: ModelRow): Equipment.EquipmentModelDTO => ({
  id: r.id,
  typeId: r.type_id,
  categoryId: r.category_id,
  trackingMode: r.tracking_mode,
  reservationAssignmentMode: r.reservation_assignment_mode,
  effectiveReservationAssignmentMode: r.type_reservation_assignment_mode ?? r.reservation_assignment_mode ?? "planning",
  name: r.name,
  subtype: r.subtype,
  manufacturer: r.manufacturer,
  imageUrl: r.image_url,
  unitCostEUR: Number(r.unit_cost_eur),
  dailyPriceEUR: Number(r.daily_price_eur),
  attrs: (r.attrs as Equipment.CableAttrs | null) ?? null,
  requiredComponentModelIds: r.required_component_model_ids,
  archivedAt: r.archived_at ? r.archived_at.toISOString() : null,
  createdAt: r.created_at.toISOString(),
});
const unitDTO = (r: UnitRow): Equipment.EquipmentUnitDTO => ({
  id: r.id,
  modelId: r.model_id,
  assetTag: r.asset_tag,
  serial: r.serial,
  status: r.status,
  warehouseId: r.warehouse_id,
  zoneId: r.zone_id,
  currentProjectId: r.current_project_id,
  installedVenueId: r.installed_venue_id,
  notes: r.notes,
  archivedAt: r.archived_at ? r.archived_at.toISOString() : null,
  createdAt: r.created_at.toISOString(),
});
const journalDTO = (r: JournalRow): Equipment.JournalEntryDTO => ({
  id: r.id,
  unitId: r.unit_id,
  modelId: r.model_id,
  qty: r.qty,
  action: r.action,
  fromStatus: r.from_status,
  toStatus: r.to_status,
  projectId: r.project_id,
  warehouseId: r.warehouse_id,
  fromWarehouseId: r.from_warehouse_id,
  toWarehouseId: r.to_warehouse_id,
  actorId: r.actor_id,
  note: r.note,
  at: r.at.toISOString(),
});
const warehouseDTO = (r: WarehouseRow): Equipment.WarehouseDTO => ({
  id: r.id,
  placeId: r.place_id,
  name: r.name,
  address: r.address,
  isDefault: r.is_default,
  temporary: r.is_temporary,
  createdAt: r.created_at.toISOString(),
});
const storageZoneDTO = (r: StorageZoneRow): Equipment.StorageZoneDTO => ({
  id: r.id,
  warehouseId: r.warehouse_id,
  parentId: r.parent_id,
  name: r.name,
  code: r.code,
  kind: r.kind,
  active: r.active,
  sortOrder: r.sort_order,
  createdAt: r.created_at.toISOString(),
});
const cableSettingsDTO = (r: EquipmentSettingsRow): Equipment.CableSettingsDTO => ({
  connectors: r.cable_connectors,
  nameFormat: r.cable_name_format,
  extensionNameFormat: r.extension_name_format,
});
const cableConnectorDTO = (r:CableConnectorRow):Equipment.CableConnectorDTO => ({ id:r.id,name:r.name,designation:r.designation,imageDataUrl:r.image_data_url,active:r.active,createdAt:r.created_at.toISOString() });
const problemDTO = (r: ProblemRow): Problem => ({
  id: r.id,
  kind: r.kind,
  severity: r.severity,
  title: r.title,
  detail: r.detail,
  refs: r.refs,
  resolved: r.resolved,
  createdAt: r.created_at.toISOString(),
  resolvedAt: r.resolved_at ? r.resolved_at.toISOString() : null,
});
const listedProblemDTO = (r: ProblemListRow): Problem => {
  const problem = problemDTO(r);
  if (problem.kind !== "unit_lost" || !r.unit_asset_tag) return problem;

  const unitLabel = [r.unit_model_name, r.unit_asset_tag].filter(Boolean).join(" · ");
  const hasUsefulDetail = problem.detail !== "Единица утеряна";
  return {
    ...problem,
    title: `Утеря: ${r.unit_asset_tag}`,
    detail: !hasUsefulDetail
      ? unitLabel
      : problem.detail.startsWith(unitLabel)
      ? problem.detail
      : `${unitLabel} · ${problem.detail}`,
    refs: {
      ...problem.refs,
      ...(problem.refs.projectId || !r.unit_project_id ? {} : { projectId: r.unit_project_id }),
    },
  };
};

interface ContractorRow { id: string; name: string; contacts: string | null; created_at: Date }
interface RepairRow {
  id: string;
  unit_id: string;
  status: "open" | "closed";
  problem: string;
  vendor: string | null;
  est_cost_eur: string | null;
  cost_eur: string | null;
  resolution: string | null;
  outcome: Equipment.RepairOutcome | null;
  opened_by: string | null;
  opened_at: Date;
  closed_by: string | null;
  closed_at: Date | null;
}
interface HandoverRow {
  id: string;
  unit_id: string;
  contractor_id: string;
  contractor_name: string;
  status: "out" | "returned";
  reason: string | null;
  note: string | null;
  cost_eur: string | null;
  expected_return: Date | null;
  sent_by: string | null;
  sent_at: Date;
  returned_by: string | null;
  returned_at: Date | null;
}
const contractorDTO = (r: ContractorRow): Equipment.ContractorDTO => ({
  id: r.id, name: r.name, contacts: r.contacts, createdAt: r.created_at.toISOString(),
});
const repairDTO = (r: RepairRow): Equipment.RepairDTO => ({
  id: r.id,
  unitId: r.unit_id,
  status: r.status,
  problem: r.problem,
  vendor: r.vendor,
  estCostEUR: r.est_cost_eur === null ? null : Number(r.est_cost_eur),
  costEUR: r.cost_eur === null ? null : Number(r.cost_eur),
  resolution: r.resolution,
  outcome: r.outcome,
  openedBy: r.opened_by,
  openedAt: r.opened_at.toISOString(),
  closedBy: r.closed_by,
  closedAt: r.closed_at ? r.closed_at.toISOString() : null,
});
const handoverDTO = (r: HandoverRow): Equipment.HandoverDTO => ({
  id: r.id,
  unitId: r.unit_id,
  contractorId: r.contractor_id,
  contractorName: r.contractor_name,
  status: r.status,
  reason: r.reason,
  note: r.note,
  costEUR: r.cost_eur === null ? null : Number(r.cost_eur),
  expectedReturn: r.expected_return ? r.expected_return.toISOString() : null,
  sentBy: r.sent_by,
  sentAt: r.sent_at.toISOString(),
  returnedBy: r.returned_by,
  returnedAt: r.returned_at ? r.returned_at.toISOString() : null,
});

// ── Service ──────────────────────────────────────────────────────────────────

export function createEquipmentService(
  db: Sql,
  bus: EventBus
): Equipment.EquipmentService & {
  ensurePlaceWarehouseInTransaction(client:Sql,input:Parameters<Equipment.EquipmentService["ensurePlaceWarehouse"]>[0]):Promise<Equipment.WarehouseDTO>;
  quantityStockInTransaction(client:Sql,modelId:string,warehouseId:string):Promise<Equipment.ModelStockDTO>;
  reconcileAndIssueQuantityInTransaction(client:Sql,input:Equipment.QuantityMoveInput & {expectedTotal:number;expectedAvailable:number;reason:string;requestId:string},warehouseId:string):Promise<Equipment.ModelStockDTO>;
  issueQuantityInTransaction(client:Sql,input:Equipment.QuantityMoveInput,warehouseId:string):Promise<Equipment.ModelStockDTO>;
  returnQuantityInTransaction(client:Sql,input:Equipment.QuantityMoveInput,warehouseId:string):Promise<Equipment.ModelStockDTO>;
  /** Only the internal Operations document service supplies a trusted reversal document ID. */
  returnUnits(input: Equipment.ReturnUnitsInput, issueReversalDocumentId?: ID): Promise<Equipment.ReturnResult>;
  issueUnitsInTransaction(client: Sql, input: Equipment.IssueUnitsInput): Promise<{ issued: Equipment.EquipmentUnitDTO[]; newlyIssued: Equipment.EquipmentUnitDTO[] }>;
  publishIssuedUnits(input: Equipment.IssueUnitsInput, newlyIssued: Equipment.EquipmentUnitDTO[]): Promise<void>;
  reversePickupInTransaction(client: Sql, input: { projectId: string; unitId: string; actorId: string | null }): Promise<{warehouseId:string|null}|null>;
  /** Reads a model and its units again and keeps them unchanged until the end of the caller's transaction. Never waits:
   * `complete` is false when something is missing or another transaction holds it, and then nothing may be concluded. */
  lockModelUnitsInTransaction(client: Sql, modelId: string, unitIds?: string[]): Promise<{ model: Equipment.EquipmentModelDTO | null; units: Equipment.EquipmentUnitDTO[]; complete: boolean }>;
} {
  async function lockModelUnitsInTransaction(client: Sql, modelId: string, unitIds?: string[]) {
    const model = await one<ModelRow>(client, `${MODEL_SELECT} WHERE m.id=$1 FOR SHARE OF m, t SKIP LOCKED`, [modelId]);
    const ids = unitIds ? [...new Set(unitIds)]
      : (await query<{ id: string }>(client, `SELECT id FROM equipment.units WHERE model_id=$1 AND archived_at IS NULL`, [modelId])).map(row => row.id);
    const units = await query<UnitRow>(client, `SELECT * FROM equipment.units WHERE id=ANY($1::uuid[]) ORDER BY id FOR NO KEY UPDATE SKIP LOCKED`, [ids]);
    return { model: model && modelDTO(model), units: units.map(unitDTO), complete: !!model && units.length === ids.length };
  }
  async function ensurePlaceWarehouseInTransaction(client:Sql,input:Parameters<Equipment.EquipmentService["ensurePlaceWarehouse"]>[0]) {
        // A place is an opaque venues id here. The lock makes two simultaneous
        // returns to a new venue converge on the same warehouse row.
        await query(client, `SELECT pg_advisory_xact_lock(hashtext($1))`, [input.placeId]);
        const existing = await one<WarehouseRow>(client, `SELECT * FROM equipment.warehouses WHERE place_id=$1 LIMIT 1`, [input.placeId]);
        if (existing) {
          const row = await one<WarehouseRow>(
            client,
            `UPDATE equipment.warehouses SET name=$2,address=$3 WHERE id=$1 RETURNING *`,
            [existing.id, input.name, input.address ?? null]
          );
          return warehouseDTO(row!);
        }
        const row = await one<WarehouseRow>(
          client,
          `INSERT INTO equipment.warehouses (name,address,place_id,is_temporary) VALUES ($1,$2,$3,true) RETURNING *`,
          [input.name, input.address ?? null, input.placeId]
        );
        return warehouseDTO(row!);
  }
  async function issueUnitsInTransaction(client: Sql, input: Equipment.IssueUnitsInput) {
    if (!input.unitIds.length) throw BadRequest("no units to issue");
        const results: Equipment.EquipmentUnitDTO[] = [];
        const changed: Equipment.EquipmentUnitDTO[] = [];
        for (const unitId of input.unitIds) {
          const unit = await one<UnitRow>(
            client,
            `SELECT * FROM equipment.units WHERE id=$1 FOR UPDATE`,
            [unitId]
          );
          if (!unit) throw NotFound("unit", unitId);
          // Already on this project → idempotent no-op (don't double-journal).
          if (unit.status === "on_project" && unit.current_project_id === input.projectId) {
            results.push(unitDTO(unit));
            continue;
          }
          // On a different project → block with a clear message, not silently.
          if ((unit.current_project_id !== null || unit.status === "on_project") && unit.current_project_id !== input.projectId) {
            throw BadRequest(unit.asset_tag + ": сначала оформите возврат с другого проекта, затем выдайте оборудование.");
          }
          if (unit.status === "lost" || unit.status === "in_repair" || unit.status === "at_contractor") {
            throw BadRequest(`${unit.asset_tag}: статус «${unit.status}», нельзя выдать`);
          }
          const updated = await one<UnitRow>(
            client,
            `UPDATE equipment.units SET status='on_project', current_project_id=$2 WHERE id=$1 RETURNING *`,
            [unitId, input.projectId]
          );
          await appendJournal(client, {
            unitId,
            action: "issued",
            fromStatus: unit.status,
            toStatus: "on_project",
            projectId: input.projectId,
            actorId: input.actorId,
            warehouseId: unit.warehouse_id,
            fromWarehouseId: unit.warehouse_id,
            note: input.note ?? null,
          });
          results.push(unitDTO(updated!));
          changed.push(unitDTO(updated!));
        }

        await syncProjectKitProblems(client,input.projectId);
        return { issued: results, newlyIssued: changed };
  }
  async function publishIssuedUnits(input: Equipment.IssueUnitsInput, newlyIssued: Equipment.EquipmentUnitDTO[]) {
      for (const u of newlyIssued) {
        await bus.publish({
          type: "equipment.unit.issued",
          unitId: u.id,
          modelId: u.modelId,
          projectId: input.projectId,
          actorId: input.actorId,
          at: new Date().toISOString(),
        });
      }
      // One batch event for notifications (avoids per-unit spam). Only count
      // units that actually changed (idempotent re-issues stay quiet enough).
      if (newlyIssued.length > 0) {
        await bus.publish({
          type: "equipment.units.issued",
          projectId: input.projectId,
          unitIds: newlyIssued.map((unit) => unit.id),
          warehouseIds: [...new Set(newlyIssued.map((unit) => unit.warehouseId).filter((id): id is string => id !== null))],
          count: newlyIssued.length,
          actorId: input.actorId,
          at: new Date().toISOString(),
        });
      }

  }
  async function reversePickupInTransaction(client: Sql, input: { projectId: string; unitId: string; actorId: string | null }) {
    const unit = await one<UnitRow>(client, "SELECT * FROM equipment.units WHERE id=$1 FOR UPDATE", [input.unitId]);
    if (!unit) throw NotFound("unit", input.unitId);
    if (unit.current_project_id !== input.projectId) return null;
    if (unit.status !== "on_project") throw BadRequest("Проверьте состояние прибора перед отменой выдачи");
    const latest = await one<JournalRow>(client, "SELECT * FROM equipment.journal WHERE unit_id=$1 ORDER BY at DESC,id DESC LIMIT 1", [input.unitId]);
    if (!latest || latest.action !== "issued" || latest.project_id !== input.projectId || !latest.from_status || !["in_stock","installed"].includes(latest.from_status)) throw BadRequest("Отменить выдачу нельзя: в журнале уже есть другое движение прибора.");
    await query(client,"UPDATE equipment.units SET status=$2,current_project_id=NULL WHERE id=$1",[input.unitId,latest.from_status]);
    await appendJournal(client,{unitId:input.unitId,action:"returned",fromStatus:"on_project",toStatus:latest.from_status,projectId:input.projectId,warehouseId:unit.warehouse_id,fromWarehouseId:unit.warehouse_id,toWarehouseId:unit.warehouse_id,actorId:input.actorId,note:"Отмена отметки выдачи"});
    await syncProjectKitProblems(client,input.projectId);
    return {warehouseId:unit.warehouse_id};
  }
  async function beginQuantityMove(client:Sql,input:Equipment.QuantityMoveInput,warehouseId:string,action:"issued"|"returned") {
    if (!input.requestId) return true;
    const fingerprint=JSON.stringify({action,projectId:input.projectId,modelId:input.modelId,warehouseId,qty:input.qty,actorId:input.actorId});
    const inserted=await one(client,"INSERT INTO equipment.quantity_move_requests(request_id,fingerprint) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING request_id",[input.requestId,fingerprint]);
    if (inserted) return true;
    const existing=await one<{same:boolean}>(client,"SELECT fingerprint=$2::jsonb AS same FROM equipment.quantity_move_requests WHERE request_id=$1",[input.requestId,fingerprint]);
    if (!existing?.same) throw BadRequest("Этот запрос уже использован для другого движения оборудования.");
    return false;
  }
  async function reconcileAndIssueQuantityInTransaction(client:Sql,input:Equipment.QuantityMoveInput & {expectedTotal:number;expectedAvailable:number;reason:string;requestId:string},warehouseId:string) {
    await lockQuantityModel(client,input.modelId);
    const stock=await quantityStock(client,input.modelId,warehouseId);
    if (stock.total!==input.expectedTotal || stock.inStock!==input.expectedAvailable) throw BadRequest("Остаток изменился. Повторите сверку.");
    const deficit=input.qty-stock.inStock;
    if (!Number.isSafeInteger(input.qty)||input.qty<1||stock.inStock<0||deficit<=0) throw BadRequest("Сверка допустима только при подтверждённой недостаче выдаваемого количества.");
    if (!input.reason.trim()) throw BadRequest("Укажите причину сверки");
    const note="Сверка и выдача "+input.requestId+": всего "+stock.total+" → "+(stock.total+deficit)+", доступно "+stock.inStock+", добавлено "+deficit+". "+input.reason.trim();
    await query(client,"INSERT INTO equipment.model_stock(model_id,warehouse_id,total_qty) VALUES($1,$2,$3) ON CONFLICT (model_id,warehouse_id) DO UPDATE SET total_qty=equipment.model_stock.total_qty+EXCLUDED.total_qty",[input.modelId,warehouseId,deficit]);
    await appendJournal(client,{modelId:input.modelId,qty:deficit,action:"stock_corrected",projectId:input.projectId,warehouseId,actorId:input.actorId,note});
    return issueQuantityInTransaction(client,{...input,requestId:undefined,note},warehouseId);
  }
  async function issueQuantityInTransaction(client:Sql,input:Equipment.QuantityMoveInput,warehouseId:string) {
    if (!Number.isSafeInteger(input.qty) || input.qty <= 0) throw BadRequest("qty must be positive");

        await lockQuantityModel(client,input.modelId);
        if (!await beginQuantityMove(client,input,warehouseId,"issued")) return quantityStock(client,input.modelId,warehouseId);
        const stock = await quantityStock(client,input.modelId,warehouseId);
        if (input.qty > stock.inStock) throw BadRequest("На складе доступно: " + stock.inStock);
        await appendJournal(client,{modelId:input.modelId,qty:input.qty,action:"issued",projectId:input.projectId,warehouseId,fromWarehouseId:warehouseId,actorId:input.actorId,note:input.note??null});
        await syncProjectKitProblems(client,input.projectId);
        return quantityStock(client,input.modelId,warehouseId);
  }
  async function returnQuantityInTransaction(client:Sql,input:Equipment.QuantityMoveInput,warehouseId:string) {
    if (!Number.isSafeInteger(input.qty) || input.qty <= 0) throw BadRequest("qty must be positive");

        await lockQuantityModel(client,input.modelId);
        if (!await beginQuantityMove(client,input,warehouseId,"returned")) return quantityStock(client,input.modelId,warehouseId);
        const rows = await outstandingByWarehouse(client,input.modelId,input.projectId);
        const outstanding = rows.reduce((n,row)=>n+Number(row.out),0);
        if (input.qty > outstanding) throw BadRequest("На проект выдано: "+Math.max(0,outstanding));
        if (rows.some(row=>Number(row.out)<0 || !row.source_id)) throw BadRequest("В журнале есть старый возврат с неизвестным складом выдачи. Сначала сверьте остатки.");
        rows.sort((a,b)=> Number(b.source_id===warehouseId)-Number(a.source_id===warehouseId) || a.source_id.localeCompare(b.source_id));
        let remaining = input.qty;
        for (const row of rows) {
          const qty = Math.min(remaining,Number(row.out));
          if (qty <= 0) continue;
          await moveQuantityOwnership(client,input.modelId,row.source_id,warehouseId,qty);
          await appendJournal(client,{modelId:input.modelId,qty,action:"returned",projectId:input.projectId,warehouseId,fromWarehouseId:row.source_id,toWarehouseId:warehouseId,actorId:input.actorId,note:input.note??null});
          remaining-=qty;
        }
        if (remaining) throw BadRequest("Не найден склад выдачи. Сначала сверьте остатки.");
        await syncProjectKitProblems(client,input.projectId);
        return quantityStock(client,input.modelId,warehouseId);
  }
  async function lockQuantityModel(client: Sql, modelId: string) {
    const model = await one<{tracking_mode:string}>(client,"SELECT t.tracking_mode FROM equipment.models m JOIN equipment.types t ON t.id=m.type_id WHERE m.id=$1 AND m.archived_at IS NULL FOR UPDATE OF m",[modelId]);
    if (!model || !["quantity","cable"].includes(model.tracking_mode)) throw BadRequest("Модель не учитывается по количеству");
  }
  async function quantityStock(client:Sql,modelId:string,warehouseId?:string|null):Promise<Equipment.ModelStockDTO> {
    const row=await one<{total:string;out:string;zone_id:string|null}>(client,`
      SELECT (SELECT COALESCE(SUM(total_qty),0)::text FROM equipment.model_stock WHERE model_id=$1 AND ($2::uuid IS NULL OR warehouse_id=$2)) AS total,
      (SELECT COALESCE(SUM(CASE WHEN action IN ('issued','sent_to_repair','sent_to_contractor') THEN qty WHEN action IN ('returned','return_incomplete','back_from_repair','back_from_contractor') THEN -qty ELSE 0 END),0)::text FROM equipment.journal WHERE model_id=$1 AND qty IS NOT NULL AND ($2::uuid IS NULL OR (CASE WHEN action IN ('returned','return_incomplete') THEN COALESCE(from_warehouse_id,warehouse_id) ELSE warehouse_id END)=$2)) AS out,
      (SELECT zone_id FROM equipment.model_stock WHERE model_id=$1 AND warehouse_id=$2) AS zone_id
    `,[modelId,warehouseId??null]);
    const total=Number(row?.total??0),onProjects=Math.max(0,Number(row?.out??0));
    return {modelId,warehouseId:warehouseId??null,zoneId:row?.zone_id??null,total,inStock:total-onProjects,onProjects,inRepair:0};
  }
  async function moveQuantityOwnership(client:Sql,modelId:string,source:string,destination:string,qty:number) {
    if (source === destination) return;
    const changed = await one(client,"UPDATE equipment.model_stock SET total_qty=total_qty-$3 WHERE model_id=$1 AND warehouse_id=$2 AND total_qty >= $3 RETURNING model_id",[modelId,source,qty]);
    if (!changed) throw BadRequest("Количество на складе выдачи не совпадает с журналом. Нужна сверка остатков.");
    await query(client,"INSERT INTO equipment.model_stock(model_id,warehouse_id,total_qty) VALUES($1,$2,$3) ON CONFLICT (model_id,warehouse_id) DO UPDATE SET total_qty=equipment.model_stock.total_qty+EXCLUDED.total_qty",[modelId,destination,qty]);
  }
  async function outstandingByWarehouse(client:Sql,modelId:string,projectId:string) {
    return query<{source_id:string;out:string}>(client,"SELECT CASE WHEN action IN ('returned','return_incomplete') THEN COALESCE(from_warehouse_id,warehouse_id) ELSE warehouse_id END AS source_id, SUM(CASE WHEN action='issued' THEN qty ELSE -qty END)::text AS out FROM equipment.journal WHERE model_id=$1 AND project_id=$2 AND qty IS NOT NULL AND action IN ('issued','returned','return_incomplete') GROUP BY 1 ORDER BY 1",[modelId,projectId]);
  }
  async function appendJournal(
    client: Sql,
    entry: {
      unitId?: ID | null;
      modelId?: ID | null;
      qty?: number | null;
      action: Equipment.JournalAction;
      fromStatus?: Equipment.UnitStatus | null;
      toStatus?: Equipment.UnitStatus | null;
      projectId?: ID | null;
      warehouseId?: ID | null;
      fromWarehouseId?: ID | null;
      toWarehouseId?: ID | null;
      actorId?: ID | null;
      note?: string | null;
    }
  ): Promise<void> {
    await query(
      client,
      `INSERT INTO equipment.journal
         (unit_id, model_id, qty, action, from_status, to_status, project_id, warehouse_id, from_warehouse_id, to_warehouse_id, actor_id, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        entry.unitId ?? null,
        entry.modelId ?? null,
        entry.qty ?? null,
        entry.action,
        entry.fromStatus ?? null,
        entry.toStatus ?? null,
        entry.projectId ?? null,
        entry.warehouseId ?? null,
        entry.fromWarehouseId ?? null,
        entry.toWarehouseId ?? null,
        entry.actorId ?? null,
        entry.note ?? null,
      ]
    );
  }

  async function resolveRecoveredUnitLoss(client: Sql, unitId: string): Promise<void> {
    await query(
      client,
      `UPDATE equipment.problems
          SET resolved=true, resolved_at=now()
        WHERE kind='unit_lost' AND resolved=false AND refs->>'unitId'=$1`,
      [unitId]
    );
  }

  // Models always carry their type's tracking mode (same-schema join is fine).
  const MODEL_SELECT = `
    SELECT m.*, t.tracking_mode, t.reservation_assignment_mode AS type_reservation_assignment_mode
    FROM equipment.models m
    JOIN equipment.types t ON t.id = m.type_id`;

  async function defaultWarehouseId(client: Sql = db): Promise<string> {
    let row = await one<{ id: string }>(
      client,
      `SELECT id FROM equipment.warehouses ORDER BY is_default DESC, created_at LIMIT 1`
    );
    if (!row) {
      row = await one<{ id: string }>(
        client,
        `INSERT INTO equipment.warehouses (name, is_default) VALUES ('Main warehouse', true) RETURNING id`
      );
    }
    return row!.id;
  }

  async function assertWarehouse(id: string, client: Sql = db): Promise<void> {
    const row = await one<{ id: string }>(client, `SELECT id FROM equipment.warehouses WHERE id=$1`, [id]);
    if (!row) throw NotFound("warehouse", id);
  }
  async function kitWithComponents(id: string, client: Sql = db): Promise<Equipment.EquipmentKitDTO | null> {
    const row=await one<KitRow>(client,`SELECT * FROM equipment.kits WHERE id=$1`,[id]);
    if(!row) return null;
    const components=await query<KitComponentRow>(client,`SELECT model_id,qty,sort_order FROM equipment.kit_components WHERE kit_id=$1 ORDER BY sort_order,model_id`,[id]);
    return kitDTO(row,components);
  }
  function validateKit(input: { components: Equipment.EquipmentKitComponentDTO[]; pricingMode: Equipment.EquipmentKitPricingMode; dailyPriceEUR?: number | null }) {
    if (!input.components.length) throw BadRequest("комплект должен содержать хотя бы одну модель");
    if (input.components.some(c=>!Number.isInteger(c.qty)||c.qty<1)) throw BadRequest("количество в комплекте должно быть положительным целым числом");
    if (new Set(input.components.map(c=>c.modelId)).size !== input.components.length) throw BadRequest("модель нельзя добавить в комплект дважды");
    if (input.pricingMode === "fixed_daily" && (!Number.isFinite(input.dailyPriceEUR) || (input.dailyPriceEUR ?? -1) < 0)) throw BadRequest("укажите фиксированную дневную цену комплекта");
  }

  async function assertZone(zoneId: string | null | undefined, warehouseId: string, client: Sql = db): Promise<void> {
    if (!zoneId) return;
    const row = await one<{ id: string }>(client, `SELECT id FROM equipment.storage_zones WHERE id=$1 AND warehouse_id=$2 AND active=true`, [zoneId, warehouseId]);
    if (!row) throw BadRequest("зона хранения не относится к выбранному складу или архивирована");
  }

  async function ensureCableSettings(client: Sql = db): Promise<EquipmentSettingsRow> {
    let row = await one<EquipmentSettingsRow>(
      client,
      `SELECT cable_connectors, cable_name_format, extension_name_format FROM equipment.settings WHERE id=1`
    );
    if (!row) {
      row = await one<EquipmentSettingsRow>(
        client,
        `INSERT INTO equipment.settings (id) VALUES (1)
         ON CONFLICT (id) DO UPDATE SET id=EXCLUDED.id
         RETURNING cable_connectors, cable_name_format, extension_name_format`
      );
    }
    return row!;
  }

  async function syncProjectKitProblems(client:Sql,projectId:string):Promise<void>{
    await query(client,`UPDATE equipment.problems p SET resolved=true,resolved_at=now() WHERE p.kind='kit_incomplete' AND p.resolved=false AND p.refs->>'projectId'=$1::text AND NOT EXISTS (SELECT 1 FROM equipment.units u WHERE u.current_project_id=$1::uuid AND u.model_id=(p.refs->>'modelId')::uuid)`,[projectId]);
    const kitModels=await query<{id:string;name:string;required_component_model_ids:string[]}>(client,`SELECT DISTINCT m.id,m.name,m.required_component_model_ids FROM equipment.models m JOIN equipment.units u ON u.model_id=m.id WHERE u.current_project_id=$1 AND cardinality(m.required_component_model_ids)>0`,[projectId]);
    for(const kit of kitModels){
      const missingNames:string[]=[];
      for(const requiredId of kit.required_component_model_ids){
        const required=await one<{name:string;tracking_mode:Equipment.TrackingMode}>(client,`${MODEL_SELECT} WHERE m.id=$1`,[requiredId]);
        if(!required){missingNames.push(requiredId);continue;}
        const present=required.tracking_mode==="serial"
          ? !!await one(client,`SELECT 1 FROM equipment.units WHERE model_id=$1 AND current_project_id=$2 AND status='on_project' LIMIT 1`,[requiredId,projectId])
          : Number((await one<{qty:string}>(client,`SELECT COALESCE(SUM(CASE WHEN action='issued' THEN qty WHEN action IN ('returned','return_incomplete') THEN -qty ELSE 0 END),0)::text qty FROM equipment.journal WHERE model_id=$1 AND project_id=$2`,[requiredId,projectId]))?.qty??0)>0;
        if(!present)missingNames.push(required.name);
      }
      const existing=await one<{id:string}>(client,`SELECT id FROM equipment.problems WHERE kind='kit_incomplete' AND resolved=false AND refs->>'projectId'=$1 AND refs->>'modelId'=$2 LIMIT 1`,[projectId,kit.id]);
      if(missingNames.length&&!existing)await query(client,`INSERT INTO equipment.problems(kind,severity,title,detail,refs) VALUES('kit_incomplete','warning',$1,$2,$3)`,[`Неполный комплект: ${kit.name}`,`Не выданы: ${missingNames.join(", ")}`,JSON.stringify({projectId,modelId:kit.id})]);
      if(!missingNames.length&&existing)await query(client,`UPDATE equipment.problems SET resolved=true,resolved_at=now() WHERE id=$1`,[existing.id]);
    }
  }

  /**
   * An incomplete-return problem is a live projection, not a permanent
   * incident log.  The journal remains the audit trail; this problem must
   * disappear from Apex once every unit that was absent in that return is
   * physically back in stock.  It is deliberately re-opened if a return is
   * later reversed.
   */
  async function syncIncompleteReturnProblems(client: Sql, projectId: string): Promise<void> {
    await query(client, `
      WITH problem_state AS (
        SELECT p.id,
          NOT EXISTS (
            SELECT 1
            FROM unnest(string_to_array(COALESCE(p.refs->>'missingUnitIds', ''), ',')) AS missing(unit_id)
            LEFT JOIN equipment.units u ON u.id::text = missing.unit_id
            WHERE missing.unit_id <> ''
              AND (u.id IS NULL OR u.status <> 'in_stock' OR u.current_project_id IS NOT NULL)
          ) AS should_be_resolved
        FROM equipment.problems p
        WHERE p.kind='incomplete_return' AND p.refs->>'projectId'=$1
      )
      UPDATE equipment.problems p
      SET resolved=state.should_be_resolved,
          resolved_at=CASE
            WHEN state.should_be_resolved THEN COALESCE(p.resolved_at, now())
            ELSE NULL
          END
      FROM problem_state state
      WHERE p.id=state.id AND p.resolved IS DISTINCT FROM state.should_be_resolved
    `, [projectId]);
  }

  return {
    // ── Warehouses ──
    async listWarehouses() {
      const rows = await query<WarehouseRow>(db, `SELECT w.* FROM equipment.warehouses w
        WHERE NOT w.is_temporary
          OR EXISTS (SELECT 1 FROM equipment.units u WHERE u.warehouse_id=w.id AND u.status IN ('in_stock','reserved','on_project'))
          OR EXISTS (
            SELECT 1 FROM equipment.model_stock ms
            WHERE ms.warehouse_id=w.id AND ms.total_qty-COALESCE((
              SELECT SUM(CASE WHEN j.action IN ('issued','sent_to_repair','sent_to_contractor') THEN j.qty WHEN j.action IN ('returned','return_incomplete','back_from_repair','back_from_contractor') THEN -j.qty ELSE 0 END)
              FROM equipment.journal j WHERE j.model_id=ms.model_id AND (CASE WHEN j.action IN ('returned','return_incomplete') THEN COALESCE(j.from_warehouse_id,j.warehouse_id) ELSE j.warehouse_id END)=w.id
            ),0)>0
          )
          OR EXISTS (
            SELECT 1 FROM equipment.journal source
            WHERE source.warehouse_id=w.id AND source.action='issued' AND source.project_id IS NOT NULL AND source.model_id IS NOT NULL
              AND (SELECT COALESCE(SUM(CASE WHEN j.action='issued' THEN j.qty WHEN j.action IN ('returned','return_incomplete') THEN -j.qty ELSE 0 END),0) FROM equipment.journal j WHERE j.project_id=source.project_id AND j.model_id=source.model_id AND (CASE WHEN j.action IN ('returned','return_incomplete') THEN COALESCE(j.from_warehouse_id,j.warehouse_id) ELSE j.warehouse_id END)=w.id)>0
          )
        ORDER BY w.is_default DESC, w.name`);
      return rows.map(warehouseDTO);
    },
    async createWarehouse(input) {
      const row = await one<WarehouseRow>(
        db,
        `INSERT INTO equipment.warehouses (name, address, place_id) VALUES ($1,$2,$3) RETURNING *`,
        [input.name, input.address ?? null, input.placeId ?? null]
      );
      return warehouseDTO(row!);
    },
    ensurePlaceWarehouseInTransaction,
    async ensurePlaceWarehouse(input) {
      return tx(client=>ensurePlaceWarehouseInTransaction(client,input));
    },
    async updateWarehouse(id, input) {
      return tx(async (client) => {
        const existing = await one<WarehouseRow>(client, `SELECT * FROM equipment.warehouses WHERE id=$1`, [id]);
        if (!existing) throw NotFound("warehouse", id);
        if (input.isDefault) {
          await query(client, `UPDATE equipment.warehouses SET is_default=false`);
        }
        const row = await one<WarehouseRow>(
          client,
          `UPDATE equipment.warehouses SET
             name=$2,
             address=$3,
             is_default=$4,
             place_id=$5
           WHERE id=$1 RETURNING *`,
          [
            id,
            input.name ?? existing.name,
            input.address === undefined ? existing.address : input.address,
            input.isDefault === undefined ? existing.is_default : input.isDefault,
            input.placeId === undefined ? existing.place_id : input.placeId,
          ]
        );
        return warehouseDTO(row!);
      });
    },
    async listStorageZones(warehouseId) {
      const rows = await query<StorageZoneRow>(db, `SELECT * FROM equipment.storage_zones ${warehouseId ? "WHERE warehouse_id=$1" : ""} ORDER BY warehouse_id, sort_order, code`, warehouseId ? [warehouseId] : []);
      return rows.map(storageZoneDTO);
    },
    async createStorageZone(input) {
      await assertWarehouse(input.warehouseId);
      if (input.parentId) await assertZone(input.parentId, input.warehouseId);
      const row = await one<StorageZoneRow>(db, `INSERT INTO equipment.storage_zones (warehouse_id,parent_id,name,code,kind,sort_order) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [input.warehouseId,input.parentId??null,input.name,input.code,input.kind,input.sortOrder??0]);
      return storageZoneDTO(row!);
    },
    async updateStorageZone(id, input) {
      const existing = await one<StorageZoneRow>(db, `SELECT * FROM equipment.storage_zones WHERE id=$1`, [id]);
      if (!existing) throw NotFound("storage zone", id);
      const parentId = input.parentId === undefined ? existing.parent_id : input.parentId;
      if (parentId === id) throw BadRequest("зона не может быть родителем самой себя");
      if (parentId) {
        await assertZone(parentId, existing.warehouse_id);
        const cycle=await one(db,`WITH RECURSIVE ancestors AS (SELECT id,parent_id FROM equipment.storage_zones WHERE id=$1 UNION ALL SELECT z.id,z.parent_id FROM equipment.storage_zones z JOIN ancestors a ON z.id=a.parent_id) SELECT 1 FROM ancestors WHERE id=$2 LIMIT 1`,[parentId,id]);
        if(cycle)throw BadRequest("нельзя создать циклическую иерархию зон");
      }
      const row = await one<StorageZoneRow>(db, `UPDATE equipment.storage_zones SET parent_id=$2,name=$3,code=$4,kind=$5,active=$6,sort_order=$7 WHERE id=$1 RETURNING *`, [id,parentId,input.name??existing.name,input.code??existing.code,input.kind??existing.kind,input.active??existing.active,input.sortOrder??existing.sort_order]);
      return storageZoneDTO(row!);
    },

    // ── Catalog: types ──
    async getCableSettings() {
      return cableSettingsDTO(await ensureCableSettings());
    },
    async updateCableSettings(input) {
      const connectors = [...new Set(input.connectors.map((x) => x.trim()).filter(Boolean))];
      const format = input.nameFormat.map((x) => x.trim()).filter(Boolean);
      const extensionFormat = input.extensionNameFormat.map((x) => x.trim()).filter(Boolean);
      const row = await one<EquipmentSettingsRow>(
        db,
        `INSERT INTO equipment.settings (id, cable_connectors, cable_name_format, extension_name_format)
         VALUES (1,$1,$2,$3)
         ON CONFLICT (id) DO UPDATE SET cable_connectors=$1, cable_name_format=$2, extension_name_format=$3
         RETURNING cable_connectors, cable_name_format, extension_name_format`,
        [connectors, format.length ? format : ["[sideA]", "[arrow]", "[sideB]", "[length]"], extensionFormat.length ? extensionFormat.slice(0, 12) : ["E[length]m[outlets]s"]]
      );
      return cableSettingsDTO(row!);
    },
    async listCableConnectors(includeArchived=false) {
      return (await query<CableConnectorRow>(db, `SELECT * FROM equipment.cable_connectors ${includeArchived ? "" : "WHERE active=true"} ORDER BY active DESC,name`)).map(cableConnectorDTO);
    },
    async createCableConnector(input) {
      const row=await one<CableConnectorRow>(db,`INSERT INTO equipment.cable_connectors(name,designation,image_data_url) VALUES($1,$2,$3) RETURNING *`,[input.name,input.designation,input.imageDataUrl??null]);
      return cableConnectorDTO(row!);
    },
    async updateCableConnector(id,input) {
      const existing=await one<CableConnectorRow>(db,`SELECT * FROM equipment.cable_connectors WHERE id=$1`,[id]);
      if(!existing)throw NotFound("cable connector",id);
      const row=await one<CableConnectorRow>(db,`UPDATE equipment.cable_connectors SET name=$2,designation=$3,image_data_url=$4,active=$5 WHERE id=$1 RETURNING *`,[id,input.name??existing.name,input.designation??existing.designation,input.imageDataUrl===undefined?existing.image_data_url:input.imageDataUrl,input.active??existing.active]);
      return cableConnectorDTO(row!);
    },
    async listCategories(includeArchived=false) {
      const rows=await query<CategoryRow>(db,`SELECT * FROM equipment.categories ${includeArchived?"":"WHERE active=true"} ORDER BY sort_order,name`);
      return rows.map(categoryDTO);
    },
    async createCategory(input) {
      const row=await one<CategoryRow>(db,`INSERT INTO equipment.categories(name,sort_order) VALUES($1,$2) RETURNING *`,[input.name,input.sortOrder??0]);
      return categoryDTO(row!);
    },
    async updateCategory(id,input) {
      const existing=await one<CategoryRow>(db,`SELECT * FROM equipment.categories WHERE id=$1`,[id]);
      if(!existing)throw NotFound("category",id);
      const row=await one<CategoryRow>(db,`UPDATE equipment.categories SET name=$2,active=$3,sort_order=$4 WHERE id=$1 RETURNING *`,[id,input.name??existing.name,input.active??existing.active,input.sortOrder??existing.sort_order]);
      return categoryDTO(row!);
    },
    async listTypes() {
      const rows = await query<TypeRow>(db, `SELECT * FROM equipment.types ORDER BY name`);
      return rows.map(typeDTO);
    },
    async createType(input) {
      const row = await one<TypeRow>(
        db,
        `INSERT INTO equipment.types (name, tracking_mode, reservation_assignment_mode) VALUES ($1,$2,$3) RETURNING *`,
        [input.name, input.trackingMode, input.reservationAssignmentMode ?? null]
      );
      return typeDTO(row!);
    },
    async updateType(id, input) {
      const existing = await one<TypeRow>(db, `SELECT * FROM equipment.types WHERE id=$1`, [id]);
      if (!existing) throw NotFound("type", id);
      return tx(async (client) => {
        const reservationMode = input.reservationAssignmentMode === undefined ? existing.reservation_assignment_mode : input.reservationAssignmentMode;
        const row = await one<TypeRow>(
          client,
          `UPDATE equipment.types SET name=COALESCE($2, name), reservation_assignment_mode=$3 WHERE id=$1 RETURNING *`,
          [id, input.name ?? null, reservationMode]
        );
        if (reservationMode) await query(client, `UPDATE equipment.models SET reservation_assignment_mode=NULL WHERE type_id=$1`, [id]);
        return typeDTO(row!);
      });
    },

    // ── Catalog: models ──
    async listModels(typeId, includeArchived=false) {
      const rows = typeId
        ? await query<ModelRow>(db, `${MODEL_SELECT} WHERE m.type_id=$1 ${includeArchived ? "" : "AND m.archived_at IS NULL"} ORDER BY m.name`, [typeId])
        : await query<ModelRow>(db, `${MODEL_SELECT} ${includeArchived ? "" : "WHERE m.archived_at IS NULL"} ORDER BY m.name`);
      return rows.map(modelDTO);
    },
    async getModel(id) {
      const row = await one<ModelRow>(db, `${MODEL_SELECT} WHERE m.id=$1`, [id]);
      return row ? modelDTO(row) : null;
    },
    async listKits(includeArchived=false) {
      const rows=await query<KitRow>(db,`SELECT * FROM equipment.kits ${includeArchived?"":"WHERE archived_at IS NULL"} ORDER BY name`);
      return Promise.all(rows.map(row=>kitWithComponents(row.id).then(kit=>kit!)));
    },
    async getKit(id) { return kitWithComponents(id); },
    async createKit(input) {
      validateKit(input);
      return tx(async client=>{
        for (const component of input.components) if (!await one<{id:string}>(client,`SELECT id FROM equipment.models WHERE id=$1 AND archived_at IS NULL`,[component.modelId])) throw BadRequest("модель комплекта не найдена или архивирована");
        const row=await one<KitRow>(client,`INSERT INTO equipment.kits (name,description,pricing_mode,daily_price_eur) VALUES ($1,$2,$3,$4) RETURNING *`,[input.name.trim(),input.description?.trim()||null,input.pricingMode,input.pricingMode==="fixed_daily"?input.dailyPriceEUR:null]);
        for(const c of input.components) await query(client,`INSERT INTO equipment.kit_components (kit_id,model_id,qty,sort_order) VALUES ($1,$2,$3,$4)`,[row!.id,c.modelId,c.qty,c.sortOrder]);
        return (await kitWithComponents(row!.id,client))!;
      });
    },
    async updateKit(id,input) {
      const existing=await kitWithComponents(id); if(!existing) throw NotFound("equipment kit",id);
      const next={...existing,...input,components:input.components??existing.components,pricingMode:input.pricingMode??existing.pricingMode,dailyPriceEUR:input.dailyPriceEUR===undefined?existing.dailyPriceEUR:input.dailyPriceEUR};
      validateKit(next);
      return tx(async client=>{
        if(input.components) for(const c of input.components) if(!await one<{id:string}>(client,`SELECT id FROM equipment.models WHERE id=$1`,[c.modelId])) throw BadRequest("модель комплекта не найдена");
        await query(client,`UPDATE equipment.kits SET name=$2,description=$3,pricing_mode=$4,daily_price_eur=$5,archived_at=CASE WHEN $6 THEN COALESCE(archived_at,now()) WHEN $6=false THEN NULL ELSE archived_at END WHERE id=$1`,[id,next.name.trim(),next.description?.trim()||null,next.pricingMode,next.pricingMode==="fixed_daily"?next.dailyPriceEUR:null,input.archived ?? null]);
        if(input.components){ await query(client,`DELETE FROM equipment.kit_components WHERE kit_id=$1`,[id]); for(const c of input.components) await query(client,`INSERT INTO equipment.kit_components (kit_id,model_id,qty,sort_order) VALUES ($1,$2,$3,$4)`,[id,c.modelId,c.qty,c.sortOrder]); }
        return (await kitWithComponents(id,client))!;
      });
    },
    async createModel(input) {
      const selectedType = await one<TypeRow>(db,`SELECT * FROM equipment.types WHERE id=$1`,[input.typeId]);
      if (!selectedType) throw NotFound("type", input.typeId);
      if (input.initialUnits && selectedType.tracking_mode !== "serial") {
        throw BadRequest("единицы с инвентарными номерами можно создать только для модели с серийным учётом");
      }
      const defaultCategoryName=input.requiredComponentModelIds?.length?"Комплекты":selectedType.tracking_mode==="cable"?"Кабели":selectedType.tracking_mode==="quantity"?"Комплектующие":"Оборудование";
      const categoryId=input.categoryId??(await one<{id:string}>(db,`SELECT id FROM equipment.categories WHERE name=$1 AND active=true`,[defaultCategoryName]))?.id??null;
      return tx(async (client) => {
        const initialAssetTags = input.initialUnits
          ? Array.from(
              { length: input.initialUnits.count },
              (_, index) => `${input.initialUnits!.assetTagPrefix}-${String(index + 1).padStart(3, "0")}`
            )
          : [];
        if (initialAssetTags.length > 0) {
          const existing = await query<{ asset_tag: string }>(
            client,
            `SELECT asset_tag FROM equipment.units WHERE asset_tag=ANY($1::text[]) ORDER BY asset_tag`,
            [initialAssetTags]
          );
          if (existing.length > 0) throw BadRequest(`инвентарный номер уже используется: ${existing[0]!.asset_tag}`);
        }

        const inserted = await one<{ id: string }>(
          client,
          `INSERT INTO equipment.models
             (type_id, category_id, name, subtype, manufacturer, image_url, unit_cost_eur, daily_price_eur, attrs, required_component_model_ids, reservation_assignment_mode)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
           RETURNING id`,
          [
            input.typeId,
            categoryId,
            input.name,
            input.subtype?.trim() || null,
            input.manufacturer ?? null,
            input.imageUrl ?? null,
            input.unitCostEUR,
            input.dailyPriceEUR,
            input.attrs ? JSON.stringify(input.attrs) : null,
            input.requiredComponentModelIds ?? [],
            selectedType.reservation_assignment_mode ? null : input.reservationAssignmentMode ?? null,
          ]
        );

        if (initialAssetTags.length > 0) {
          const warehouseId = await defaultWarehouseId(client);
          for (const assetTag of initialAssetTags) {
            const unit = await one<UnitRow>(
              client,
              `INSERT INTO equipment.units (model_id, asset_tag, warehouse_id) VALUES ($1,$2,$3) RETURNING *`,
              [inserted!.id, assetTag, warehouseId]
            );
            await appendJournal(client, { unitId: unit!.id, action: "created", toStatus: "in_stock", warehouseId });
          }
        }

        const row = await one<ModelRow>(client, `${MODEL_SELECT} WHERE m.id=$1`, [inserted!.id]);
        return modelDTO(row!);
      });
    },
    async updateModel(id, input) {
      const existing = await one<ModelRow>(db, `SELECT * FROM equipment.models WHERE id=$1`, [id]);
      if (!existing) throw NotFound("model", id);
      if (input.typeId && !await one(db, `SELECT id FROM equipment.types WHERE id=$1`, [input.typeId])) throw NotFound("type", input.typeId);
      if (input.categoryId && !await one(db, `SELECT id FROM equipment.categories WHERE id=$1`, [input.categoryId])) throw NotFound("category", input.categoryId);
      if (input.requiredComponentModelIds?.includes(id)) throw BadRequest("модель не может требовать саму себя");
      if (input.archived) {
        const busy = await one(db, `SELECT 1 FROM equipment.units WHERE model_id=$1 AND status IN ('reserved','on_project','in_repair','at_contractor') LIMIT 1`, [id]);
        if (busy) throw BadRequest("нельзя архивировать модель, пока её приборы забронированы, на проекте или в сервисе");
      }
      if (input.requiredComponentModelIds) {
        const found = await query<{ id: string }>(db, `SELECT id FROM equipment.models WHERE id=ANY($1::uuid[])`, [input.requiredComponentModelIds]);
        if (found.length !== new Set(input.requiredComponentModelIds).size) throw BadRequest("одна из обязательных комплектующих не найдена");
      }
      const effectiveTypeId = input.typeId ?? existing.type_id;
      const selectedType = await one<TypeRow>(db, `SELECT * FROM equipment.types WHERE id=$1`, [effectiveTypeId]);
      if (!selectedType) throw NotFound("type", effectiveTypeId);
      const reservationMode = selectedType.reservation_assignment_mode
        ? null
        : input.reservationAssignmentMode === undefined
          ? existing.reservation_assignment_mode
          : input.reservationAssignmentMode;
      await query(
        db,
        `UPDATE equipment.models SET
           type_id          = COALESCE($2, type_id),
           category_id      = $3,
           name             = COALESCE($4, name),
           subtype          = $5,
           manufacturer     = $6,
           image_url        = $7,
           unit_cost_eur    = COALESCE($8, unit_cost_eur),
           daily_price_eur  = COALESCE($9, daily_price_eur),
           attrs            = $10,
           required_component_model_ids = $11,
           archived_at = CASE WHEN $12::boolean IS NULL THEN archived_at WHEN $12 THEN COALESCE(archived_at, now()) ELSE NULL END,
           reservation_assignment_mode = $13
         WHERE id=$1`,
        [
          id,
          input.typeId ?? null,
          input.categoryId === undefined ? existing.category_id : input.categoryId,
          input.name ?? null,
          input.subtype === undefined ? existing.subtype : input.subtype?.trim() || null,
          input.manufacturer === undefined ? existing.manufacturer : input.manufacturer,
          input.imageUrl === undefined ? existing.image_url : input.imageUrl,
          input.unitCostEUR ?? null,
          input.dailyPriceEUR ?? null,
          input.attrs === undefined ? existing.attrs : input.attrs ? JSON.stringify(input.attrs) : null,
          input.requiredComponentModelIds === undefined ? existing.required_component_model_ids : [...new Set(input.requiredComponentModelIds)],
          input.archived ?? null,
          reservationMode,
        ]
      );
      const row = await one<ModelRow>(db, `${MODEL_SELECT} WHERE m.id=$1`, [id]);
      return modelDTO(row!);
    },
    async setModelTrackingMode(id, trackingMode) {
      const existing = await one<ModelRow>(db, `${MODEL_SELECT} WHERE m.id=$1`, [id]);
      if (!existing) throw NotFound("model", id);
      if (existing.tracking_mode === trackingMode) return modelDTO(existing);
      return tx(async (client) => {
        const type = await one<TypeRow>(
          client,
          `SELECT t2.* FROM equipment.types t1
           JOIN equipment.types t2 ON lower(t2.name)=lower(t1.name) AND t2.tracking_mode=$2
           WHERE t1.id=$1
           ORDER BY t2.created_at LIMIT 1`,
          [existing.type_id, trackingMode]
        ) ?? await one<TypeRow>(
          client,
          `INSERT INTO equipment.types (name, tracking_mode)
           VALUES ((SELECT name FROM equipment.types WHERE id=$1), $2)
           RETURNING *`,
          [existing.type_id, trackingMode]
        );
        if (trackingMode === "quantity" || trackingMode === "cable") {
          const rows = await query<{ warehouse_id: string | null; count: string }>(
            client,
            `SELECT warehouse_id, COUNT(*)::text AS count
             FROM equipment.units
             WHERE model_id=$1 AND status <> 'lost'
             GROUP BY warehouse_id`,
            [id]
          );
          await query(client, `DELETE FROM equipment.model_stock WHERE model_id=$1`, [id]);
          for (const r of rows) {
            const warehouseId = r.warehouse_id ?? await defaultWarehouseId(client);
            await query(
              client,
              `INSERT INTO equipment.model_stock (model_id, warehouse_id, total_qty) VALUES ($1,$2,$3)
               ON CONFLICT (model_id, warehouse_id) DO UPDATE SET total_qty=EXCLUDED.total_qty`,
              [id, warehouseId, Number(r.count)]
            );
          }
          await query(client, `DELETE FROM equipment.repairs WHERE unit_id IN (SELECT id FROM equipment.units WHERE model_id=$1)`, [id]);
          await query(client, `DELETE FROM equipment.handovers WHERE unit_id IN (SELECT id FROM equipment.units WHERE model_id=$1)`, [id]);
          await query(client, `DELETE FROM equipment.journal WHERE unit_id IN (SELECT id FROM equipment.units WHERE model_id=$1)`, [id]);
          await query(client, `DELETE FROM equipment.units WHERE model_id=$1`, [id]);
        } else {
          await query(client, `DELETE FROM equipment.model_stock WHERE model_id=$1`, [id]);
        }
        await query(client, `UPDATE equipment.models SET type_id=$2 WHERE id=$1`, [id, type!.id]);
        const row = await one<ModelRow>(client, `${MODEL_SELECT} WHERE m.id=$1`, [id]);
        return modelDTO(row!);
      });
    },
    async deleteModel(id) {
      const existing = await one<ModelRow>(db, `${MODEL_SELECT} WHERE m.id=$1`, [id]);
      if (!existing) throw NotFound("model", id);
      await tx(async (client) => {
        const unitRows = await query<{ id: string }>(client, `SELECT id FROM equipment.units WHERE model_id=$1`, [id]);
        const unitIds = unitRows.map((u) => u.id);
        await query(client, `DELETE FROM projects.reservations WHERE model_id=$1::uuid`, [id]);
        if (unitIds.length > 0) {
          await query(client, `DELETE FROM projects.operation_unit_marks WHERE unit_id = ANY($1::uuid[])`, [unitIds]);
          await query(client, `UPDATE plans.elements SET unit_id=NULL WHERE unit_id = ANY($1::uuid[])`, [unitIds]);
          await query(client, `UPDATE plans.zone_elements SET unit_id=NULL WHERE unit_id = ANY($1::uuid[])`, [unitIds]);
        }
        await query(client, `UPDATE plans.elements SET model_id=NULL WHERE model_id=$1::uuid`, [id]);
        await query(client, `UPDATE plans.zone_elements SET model_id=NULL WHERE model_id=$1::uuid`, [id]);
        await query(client, `UPDATE equipment.models SET required_component_model_ids = array_remove(required_component_model_ids, $1::uuid)`, [id]);
        await query(client, `DELETE FROM equipment.repairs WHERE unit_id IN (SELECT id FROM equipment.units WHERE model_id=$1)`, [id]);
        await query(client, `DELETE FROM equipment.handovers WHERE unit_id IN (SELECT id FROM equipment.units WHERE model_id=$1)`, [id]);
        await query(client, `DELETE FROM equipment.journal WHERE unit_id IN (SELECT id FROM equipment.units WHERE model_id=$1) OR model_id=$1`, [id]);
        await query(client, `DELETE FROM equipment.problems WHERE refs->>'modelId'=$1::text OR refs->>'unitId' IN (SELECT id::text FROM equipment.units WHERE model_id=$1::uuid)`, [id]);
        await query(client, `DELETE FROM equipment.model_stock WHERE model_id=$1`, [id]);
        await query(client, `DELETE FROM equipment.units WHERE model_id=$1`, [id]);
        await query(client, `DELETE FROM equipment.models WHERE id=$1`, [id]);
      });
    },

    // ── Units ──
    async listUnits(filter) {
      const conds: string[] = filter?.includeArchived ? [] : ["archived_at IS NULL", "model_id IN (SELECT id FROM equipment.models WHERE archived_at IS NULL)"];
      const params: unknown[] = [];
      if (filter?.modelId) {
        params.push(filter.modelId);
        conds.push(`model_id = $${params.length}`);
      }
      if (filter?.status) {
        params.push(filter.status);
        conds.push(`status = $${params.length}`);
      }
      if (filter?.projectId) {
        params.push(filter.projectId);
        conds.push(`current_project_id = $${params.length}`);
      }
      if (filter?.warehouseId) {
        params.push(filter.warehouseId);
        conds.push(`warehouse_id = $${params.length}`);
      }
      const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
      const rows = await query<UnitRow>(
        db,
        `SELECT * FROM equipment.units ${where} ORDER BY asset_tag`,
        params
      );
      return rows.map(unitDTO);
    },
    async getUnit(id) {
      const row = await one<UnitRow>(db, `SELECT * FROM equipment.units WHERE id=$1`, [id]);
      return row ? unitDTO(row) : null;
    },
    async createUnit(input) {
      const model = await this.getModel(input.modelId);
      if (!model) throw NotFound("model", input.modelId);
      if (model.trackingMode !== "serial") throw BadRequest("количественные модели учитываются остатком, а не серийными единицами");
      return tx(async (client) => {
        const warehouseId = input.warehouseId ?? await defaultWarehouseId(client);
        await assertWarehouse(warehouseId, client);
        await assertZone(input.zoneId, warehouseId, client);
        const row = await one<UnitRow>(
          client,
          `INSERT INTO equipment.units (model_id, asset_tag, serial, notes, warehouse_id, zone_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
          [input.modelId, input.assetTag, input.serial ?? null, input.notes ?? null, warehouseId, input.zoneId ?? null]
        );
        await appendJournal(client, {
          unitId: row!.id,
          action: "created",
          toStatus: "in_stock",
          warehouseId,
        });
        return unitDTO(row!);
      });
    },
    async updateUnit(id, input) {
      const existing = await one<UnitRow>(db, `SELECT * FROM equipment.units WHERE id=$1`, [id]);
      if (!existing) throw NotFound("unit", id);
      if (input.archived && ["reserved", "on_project", "in_repair", "at_contractor"].includes(existing.status)) {
        throw BadRequest("сначала верните прибор на склад или завершите его обслуживание");
      }
      if (input.modelId && !await one(db, `SELECT id FROM equipment.models WHERE id=$1`, [input.modelId])) throw NotFound("model", input.modelId);
      await assertZone(input.zoneId, existing.warehouse_id ?? await defaultWarehouseId());
      const row = await one<UnitRow>(
        db,
        `UPDATE equipment.units SET
           model_id  = $2,
           asset_tag = $3,
           serial    = $4,
           notes     = $5,
           zone_id   = $6,
           archived_at = CASE WHEN $7::boolean IS NULL THEN archived_at WHEN $7 THEN COALESCE(archived_at, now()) ELSE NULL END
         WHERE id=$1 RETURNING *`,
        [
          id,
          input.modelId === undefined ? existing.model_id : input.modelId,
          input.assetTag === undefined ? existing.asset_tag : input.assetTag,
          input.serial === undefined ? existing.serial : input.serial,
          input.notes === undefined ? existing.notes : input.notes,
          input.zoneId === undefined ? existing.zone_id : input.zoneId,
          input.archived ?? null,
        ]
      );
      return unitDTO(row!);
    },
    async getUnitJournal(unitId) {
      const rows = await query<JournalRow>(
        db,
        `SELECT * FROM equipment.journal WHERE unit_id=$1 ORDER BY at`,
        [unitId]
      );
      return rows.map(journalDTO);
    },
    async getJournalByActor(actorId) {
      const rows = await query<JournalRow>(
        db,
        `SELECT * FROM equipment.journal WHERE actor_id=$1 ORDER BY at DESC LIMIT 200`,
        [actorId]
      );
      return rows.map(journalDTO);
    },
    async listJournal(filter) {
      const where: string[] = [];
      const params: unknown[] = [];
      if (filter?.projectId) {
        params.push(filter.projectId);
        where.push(`project_id=$${params.length}`);
      }
      if (filter?.warehouseId) {
        params.push(filter.warehouseId);
        where.push(`(warehouse_id=$${params.length} OR from_warehouse_id=$${params.length} OR to_warehouse_id=$${params.length})`);
      }
      params.push(Math.min(Math.max(filter?.limit ?? 500, 1), 2000));
      const rows = await query<JournalRow>(
        db,
        `SELECT * FROM equipment.journal ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY at DESC LIMIT $${params.length}`,
        params
      );
      return rows.map(journalDTO);
    },
    planningCapacity: models => planningCapacity(db,models),

    async modelStock(modelId, warehouseId) {
      const model = await this.getModel(modelId);
      if (!model) throw NotFound("model", modelId);
      if (warehouseId) await assertWarehouse(warehouseId);

      if (model.trackingMode === "quantity" || model.trackingMode === "cable") {
        return quantityStock(db,modelId,warehouseId);
      }

      const rows = await query<{ status: Equipment.UnitStatus; count: string }>(
        db,
        `SELECT status, count(*)::text AS count FROM equipment.units WHERE model_id=$1 ${warehouseId ? "AND warehouse_id=$2" : ""} GROUP BY status`,
        warehouseId ? [modelId, warehouseId] : [modelId]
      );
      const by = (s: Equipment.UnitStatus) => Number(rows.find((r) => r.status === s)?.count ?? 0);
      const total = rows.reduce((a, r) => a + Number(r.count), 0);
      return {
        modelId,
        warehouseId: warehouseId ?? null,
        zoneId: null,
        total,
        inStock: by("in_stock"),
        onProjects: by("on_project"),
        inRepair: by("in_repair"),
      };
    },
    async listModelStocks(warehouseId) {
      const models = await this.listModels();
      const tracked = models.filter(model => model.trackingMode === "quantity" || model.trackingMode === "cable");
      const rows = await Promise.all(tracked.map(model => this.modelStock(model.id, warehouseId)));
      return rows.filter(row => row.total > 0 || row.onProjects > 0);
    },

    // ── Quantity (cable) stock + moves ──
    async transferUnit(unitId, warehouseId, actorId, note, zoneId) {
      await assertWarehouse(warehouseId);
      await assertZone(zoneId, warehouseId);
      const result = await tx(async (client) => {
        const unit = await one<UnitRow>(client, `SELECT * FROM equipment.units WHERE id=$1 FOR UPDATE`, [unitId]);
        if (!unit) throw NotFound("unit", unitId);
        if (unit.status !== "in_stock") throw BadRequest("перемещать между складами можно только единицы на складе");
        if (unit.warehouse_id === warehouseId && unit.zone_id === (zoneId ?? null)) throw BadRequest("выберите другой склад или зону");
        const updated = await one<UnitRow>(
          client,
          `UPDATE equipment.units SET warehouse_id=$2, zone_id=$3 WHERE id=$1 RETURNING *`,
          [unitId, warehouseId, zoneId ?? null]
        );
        await appendJournal(client, {
          unitId,
          action: "transferred",
          fromStatus: unit.status,
          toStatus: unit.status,
          warehouseId,
          fromWarehouseId: unit.warehouse_id,
          toWarehouseId: warehouseId,
          actorId,
          note: note ?? `перемещение между складами`,
        });
        return { unit: unitDTO(updated!), fromWarehouseId: unit.warehouse_id };
      });
      await bus.publish({
        type: "equipment.unit.transferred",
        unitId,
        fromWarehouseId: result.fromWarehouseId,
        toWarehouseId: warehouseId,
        actorId,
        at: new Date().toISOString(),
      });
      return result.unit;
    },

    async installUnit(unitId, venueId, actorId, note) {
      const row = await tx(async client => {
        const unit = await one<UnitRow>(client, `SELECT * FROM equipment.units WHERE id=$1 FOR UPDATE`, [unitId]);
        if (!unit) throw NotFound("unit", unitId);
        if (unit.status !== "in_stock") throw BadRequest("инсталлировать можно только оборудование со склада");
        const updated = await one<UnitRow>(client, `UPDATE equipment.units SET status='installed',warehouse_id=NULL,zone_id=NULL,current_project_id=NULL,installed_venue_id=$2 WHERE id=$1 RETURNING *`, [unitId,venueId]);
        await appendJournal(client,{unitId,action:"installed",fromStatus:unit.status,toStatus:"installed",fromWarehouseId:unit.warehouse_id,actorId,note:note??`инсталлировано на площадке ${venueId}`});
        await resolveRecoveredUnitLoss(client, unitId);
        return updated!;
      });
      return unitDTO(row);
    },
    async uninstallUnit(unitId, warehouseId, actorId, note) {
      await assertWarehouse(warehouseId);
      const row = await tx(async client => {
        const unit = await one<UnitRow>(client, `SELECT * FROM equipment.units WHERE id=$1 FOR UPDATE`, [unitId]);
        if (!unit) throw NotFound("unit", unitId);
        if (unit.status !== "installed") throw BadRequest("оборудование не отмечено как инсталлированное");
        const updated = await one<UnitRow>(client, `UPDATE equipment.units SET status='in_stock',warehouse_id=$2,installed_venue_id=NULL WHERE id=$1 RETURNING *`, [unitId,warehouseId]);
        await appendJournal(client,{unitId,action:"uninstalled",fromStatus:"installed",toStatus:"in_stock",warehouseId,toWarehouseId:warehouseId,actorId,note:note??"возвращено с инсталляции"});
        await resolveRecoveredUnitLoss(client, unitId);
        return updated!;
      });
      return unitDTO(row);
    },
    async projectTurnoverReview(projectId) {
      const rows = await query<JournalRow>(db, `SELECT * FROM equipment.journal WHERE project_id=$1 ORDER BY at`, [projectId]);
      const keys = [...new Set(rows.filter(r=>r.unit_id||r.model_id).map(r=>r.unit_id ? `u:${r.unit_id}` : `m:${r.model_id}`))];
      return keys.map(key => {
        const entries = rows.filter(r => (r.unit_id ? `u:${r.unit_id}` : `m:${r.model_id}`) === key);
        const issued = entries.find(r => r.action === "issued");
        const latestMovement = [...entries].reverse().find(r => r.action === "issued" || r.action === "returned" || r.action === "return_incomplete" || r.action === "return_reversed");
        const returned = latestMovement?.action === "returned" || latestMovement?.action === "return_incomplete" ? latestMovement : undefined;
        const status = [...entries].reverse().find(r => r.to_status === "lost" || r.to_status === "in_repair");
        return { unitId: entries[0]?.unit_id ?? null, modelId: entries[0]?.model_id ?? null, qty: entries[0]?.unit_id ? 1 : Math.max(1, entries.filter(r=>r.action==="issued").reduce((n,r)=>n+(r.qty??1),0)), fromWarehouseId: issued?.from_warehouse_id ?? issued?.warehouse_id ?? null, toWarehouseId: returned?.to_warehouse_id ?? returned?.warehouse_id ?? null, outcome: status?.to_status === "lost" ? "lost" as const : status?.to_status === "in_repair" ? "broken" as const : returned ? "returned" as const : "missing" as const, notes: entries.map(r=>r.note).filter((x):x is string=>!!x) };
      });
    },

    async setModelStockTotal(modelId, total, warehouseIdInput, zoneId) {
      const model = await this.getModel(modelId);
      if (!model) throw NotFound("model", modelId);
      if (model.trackingMode !== "quantity" && model.trackingMode !== "cable") throw BadRequest("model is not quantity-tracked");
      const warehouseId = warehouseIdInput ?? await defaultWarehouseId();
      await assertWarehouse(warehouseId);
      await assertZone(zoneId, warehouseId);
      return tx(async client => {
        await lockQuantityModel(client,modelId);
        await query(
        client,
        `INSERT INTO equipment.model_stock (model_id, warehouse_id, total_qty, zone_id) VALUES ($1,$2,$3,$4)
         ON CONFLICT (model_id, warehouse_id) DO UPDATE SET total_qty=$3, zone_id=$4`,
        [modelId, warehouseId, Math.max(0, Math.trunc(total)), zoneId ?? null]
      );
        return quantityStock(client,modelId,warehouseId);
      });
    },

    quantityStockInTransaction: quantityStock,
    reconcileAndIssueQuantityInTransaction,
    issueQuantityInTransaction,
    async issueQuantity(input) {
      const warehouseId = input.warehouseId ?? await defaultWarehouseId();
      await assertWarehouse(warehouseId);
      return tx(client=>issueQuantityInTransaction(client,input,warehouseId));
    },
    returnQuantityInTransaction,
    async returnQuantity(input) {
      const warehouseId = input.warehouseId ?? await defaultWarehouseId();
      await assertWarehouse(warehouseId);
      return tx(client=>returnQuantityInTransaction(client,input,warehouseId));
    },
    async transferQuantity(input) {
      if (input.qty <= 0) throw BadRequest("qty must be positive");
      if (input.fromWarehouseId === input.toWarehouseId) throw BadRequest("выберите разные склады");
      await assertWarehouse(input.fromWarehouseId);
      await assertWarehouse(input.toWarehouseId);
      await tx(async (client) => {
        await lockQuantityModel(client,input.modelId);
        const stock = await quantityStock(client,input.modelId,input.fromWarehouseId);
        if (input.qty > stock.inStock) throw BadRequest(`only ${stock.inStock} available on stock`);
        await query(
          client,
          `INSERT INTO equipment.model_stock (model_id, warehouse_id, total_qty) VALUES ($1,$2,0)
           ON CONFLICT (model_id, warehouse_id) DO NOTHING`,
          [input.modelId, input.fromWarehouseId]
        );
        await query(
          client,
          `INSERT INTO equipment.model_stock (model_id, warehouse_id, total_qty) VALUES ($1,$2,0)
           ON CONFLICT (model_id, warehouse_id) DO NOTHING`,
          [input.modelId, input.toWarehouseId]
        );
        await query(
          client,
          `UPDATE equipment.model_stock SET total_qty=total_qty-$3 WHERE model_id=$1 AND warehouse_id=$2`,
          [input.modelId, input.fromWarehouseId, input.qty]
        );
        await query(
          client,
          `UPDATE equipment.model_stock SET total_qty=total_qty+$3 WHERE model_id=$1 AND warehouse_id=$2`,
          [input.modelId, input.toWarehouseId, input.qty]
        );
        await appendJournal(client, {
          modelId: input.modelId,
          qty: input.qty,
          action: "transferred",
          warehouseId: input.toWarehouseId,
          fromWarehouseId: input.fromWarehouseId,
          toWarehouseId: input.toWarehouseId,
          actorId: input.actorId,
          note: input.note ?? `перемещение между складами`,
        });
      });
      return this.modelStock(input.modelId, input.toWarehouseId);
    },

    async sendQuantityToRepair(input) {
      if (input.qty <= 0) throw BadRequest("qty must be positive");
      const warehouseId = input.warehouseId ?? await defaultWarehouseId();
      await assertWarehouse(warehouseId);
      return tx(async client=>{
      await lockQuantityModel(client,input.modelId);
      const stock = await quantityStock(client,input.modelId, warehouseId);
      if (input.qty > stock.inStock) throw BadRequest(`only ${stock.inStock} available on stock`);
      await appendJournal(client, {
        modelId: input.modelId,
        qty: input.qty,
        action: "sent_to_repair",
        warehouseId,
        actorId: input.actorId,
        note: [input.note ?? "ремонт", input.costEUR != null ? `cost ${input.costEUR} EUR` : ""].filter(Boolean).join(" · "),
      });
      return quantityStock(client,input.modelId,warehouseId);
      });
    },

    async sendQuantityToContractor(input) {
      if (input.qty <= 0) throw BadRequest("qty must be positive");
      const warehouseId = input.warehouseId ?? await defaultWarehouseId();
      await assertWarehouse(warehouseId);
      return tx(async client=>{
      await lockQuantityModel(client,input.modelId);
      const stock = await quantityStock(client,input.modelId, warehouseId);
      if (input.qty > stock.inStock) throw BadRequest(`only ${stock.inStock} available on stock`);
      await appendJournal(client, {
        modelId: input.modelId,
        qty: input.qty,
        action: "sent_to_contractor",
        warehouseId,
        actorId: input.actorId,
        note: [input.note ?? "сервис", input.costEUR != null ? `cost ${input.costEUR} EUR` : ""].filter(Boolean).join(" · "),
      });
      return quantityStock(client,input.modelId,warehouseId);
      });
    },

    // ── CSV import ──
    async importCatalog(rows) {
      const result: Equipment.ImportResult = {
        typesCreated: 0,
        modelsCreated: 0,
        unitsCreated: 0,
        stockUpdated: 0,
        skipped: 0,
        errors: [],
      };
      const typeCache = new Map<string, { id: string; trackingMode: Equipment.TrackingMode }>();
      const modelCache = new Map<string, string>(); // `${typeId}::${name}` -> modelId
      const warehouseId = await defaultWarehouseId();

      const findOrCreateType = async (name: string, mode: Equipment.TrackingMode) => {
        const key = name.toLowerCase();
        const cached = typeCache.get(key);
        if (cached) return cached;
        let row = await one<TypeRow>(db, `SELECT * FROM equipment.types WHERE lower(name)=lower($1)`, [name]);
        if (!row) {
          row = await one<TypeRow>(
            db,
            `INSERT INTO equipment.types (name, tracking_mode) VALUES ($1,$2) RETURNING *`,
            [name, mode]
          );
          result.typesCreated++;
        }
        const val = { id: row!.id, trackingMode: row!.tracking_mode };
        typeCache.set(key, val);
        return val;
      };

      const findOrCreateModel = async (row: Equipment.ImportRow, typeId: string) => {
        const key = `${typeId}::${row.model.toLowerCase()}`;
        const cached = modelCache.get(key);
        if (cached) return cached;
        let m = await one<ModelRow>(
          db,
          `${MODEL_SELECT} WHERE m.type_id=$1 AND lower(m.name)=lower($2) LIMIT 1`,
          [typeId, row.model]
        );
        if (!m) {
          const attrs =
            row.cableType || row.lengthM != null || row.connectors
              ? {
                  cableType: row.cableType ?? "",
                  lengthM: row.lengthM ?? 0,
                  sideAConnector: row.sideAConnector ?? row.connectors ?? "",
                  sideAQty: row.sideAQty ?? 1,
                  sideBConnector: row.sideBConnector ?? row.connectors ?? "",
                  sideBQty: row.sideBQty ?? 1,
                  connectors: row.connectors ?? null,
                }
              : null;
          await query(
            db,
            `INSERT INTO equipment.models
               (type_id, name, manufacturer, unit_cost_eur, daily_price_eur, attrs)
             VALUES ($1,$2,$3,$4,$5,$6)`,
            [typeId, row.model, row.manufacturer ?? null, row.unitCostEUR ?? 0, row.dailyPriceEUR ?? 0, attrs ? JSON.stringify(attrs) : null]
          );
          m = await one<ModelRow>(
            db,
            `${MODEL_SELECT} WHERE m.type_id=$1 AND m.name=$2 ORDER BY m.created_at DESC LIMIT 1`,
            [typeId, row.model]
          );
          result.modelsCreated++;
        }
        modelCache.set(key, m!.id);
        return m!.id;
      };

      for (const [i, row] of rows.entries()) {
        try {
          if (!row.type || !row.model) {
            result.errors.push(`row ${i + 1}: type and model are required`);
            continue;
          }
          const type = await findOrCreateType(row.type, row.trackingMode);
          const modelId = await findOrCreateModel(row, type.id);

          if (type.trackingMode === "quantity" || type.trackingMode === "cable") {
            const qty = row.qty ?? 0;
            if (qty > 0) {
              await query(
                db,
                `INSERT INTO equipment.model_stock (model_id, warehouse_id, total_qty) VALUES ($1,$2,$3)
                 ON CONFLICT (model_id, warehouse_id) DO UPDATE SET total_qty = equipment.model_stock.total_qty + $3`,
                [modelId, warehouseId, Math.trunc(qty)]
              );
              result.stockUpdated++;
            } else {
              result.skipped++;
            }
          } else {
            if (!row.assetTag) {
              result.skipped++;
              continue;
            }
            const exists = await one<{ id: string }>(
              db,
              `SELECT id FROM equipment.units WHERE asset_tag=$1`,
              [row.assetTag]
            );
            if (exists) {
              result.skipped++;
              continue;
            }
            await tx(async (client) => {
              const u = await one<UnitRow>(
                client,
                `INSERT INTO equipment.units (model_id, asset_tag, serial, warehouse_id) VALUES ($1,$2,$3,$4) RETURNING *`,
                [modelId, row.assetTag, row.serial ?? null, warehouseId]
              );
              await appendJournal(client, { unitId: u!.id, action: "created", toStatus: "in_stock", warehouseId });
            });
            result.unitsCreated++;
          }
        } catch (err) {
          result.errors.push(`row ${i + 1}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      return result;
    },

    // ── Operations ──
    issueUnitsInTransaction, publishIssuedUnits, reversePickupInTransaction, lockModelUnitsInTransaction,
    async issueUnits(input) {
      const { issued, newlyIssued } = await tx(client => issueUnitsInTransaction(client,input));
      await publishIssuedUnits(input,newlyIssued);
      return issued;
    },
    async returnUnits(input,issueReversalDocumentId?:ID) {
      const targetWarehouseId = input.warehouseId ?? await defaultWarehouseId();
      await assertWarehouse(targetWarehouseId);
      const returnedSet = new Set(input.returnedUnitIds);
      const missing = input.expectedUnitIds.filter((id) => !returnedSet.has(id));

      const problemId = await tx(async (client) => {
        for (const unitId of input.returnedUnitIds) {
          const unit = await one<UnitRow>(
            client,
            `SELECT * FROM equipment.units WHERE id=$1 FOR UPDATE`,
            [unitId]
          );
          if (!unit) throw NotFound("unit", unitId);
          // A reversal can race replacement and later reissue to the same project.
          // Check the trusted original document ID while holding this serial lock.
          if (issueReversalDocumentId && (
            await one(client,"SELECT id FROM projects.serial_replacement_events WHERE project_id=$1 AND old_unit_id=$2 AND $3=ANY(retired_issue_document_ids) LIMIT 1",[input.projectId,unitId,issueReversalDocumentId])
            || unit.status==="in_repair" && unit.current_project_id===input.projectId && await one(client,"SELECT id FROM equipment.repairs WHERE unit_id=$1 AND status='open' LIMIT 1",[unitId])
          )) throw BadRequest("Cannot reverse issue document for a replaced or repairing serial");
          // A replaced serial was detached to a real repair, not returned.
          // An old issue document must not return it into stock again.
          if (unit.current_project_id !== input.projectId && await one(client,"SELECT id FROM equipment.journal WHERE unit_id=$1 AND project_id=$2 AND action='replacement_detached' LIMIT 1",[unitId,input.projectId])) {
            throw BadRequest("Replaced repair serial is no longer part of this project");
          }
          if (unit.current_project_id && unit.current_project_id!==input.projectId) throw BadRequest(unit.asset_tag + ": прибор находится на другом проекте, оформите возврат с него.");
          await query(
            client,
            `UPDATE equipment.units SET status='in_stock', current_project_id=NULL, warehouse_id=$2, zone_id=NULL WHERE id=$1`,
            [unitId,targetWarehouseId]
          );
          await appendJournal(client, {
            unitId,
            action: missing.length > 0 ? "return_incomplete" : "returned",
            fromStatus: unit.status,
            toStatus: "in_stock",
            projectId: input.projectId,
            actorId: input.actorId,
            warehouseId: targetWarehouseId,
            fromWarehouseId: unit.warehouse_id,
            toWarehouseId: targetWarehouseId,
            note: input.note ?? null,
          });
          if (input.confirmRecovery !== false) await resolveRecoveredUnitLoss(client, unitId);
        }
        await syncProjectKitProblems(client,input.projectId);
        await syncIncompleteReturnProblems(client, input.projectId);

        // Missing units stay on_project; a Problem is raised but nothing blocks.
        if (missing.length === 0) return null;
        const problem = await one<ProblemRow>(
          client,
          `INSERT INTO equipment.problems (kind, severity, title, detail, refs)
           VALUES ('incomplete_return','warning',$1,$2,$3) RETURNING *`,
          [
            `Некомплект при возврате`,
            `${missing.length} ед. не вернулись с проекта`,
            JSON.stringify({ projectId: input.projectId, missingUnitIds: missing.join(",") }),
          ]
        );
        for (const unitId of missing) {
          await appendJournal(client, {
            unitId,
            action: "return_incomplete",
            projectId: input.projectId,
            actorId: input.actorId,
            note: "не возвращено (некомплект)",
          });
        }
        return problem!.id;
      });

      for (const unitId of input.returnedUnitIds) {
        await bus.publish({
          type: "equipment.unit.returned",
          unitId,
          projectId: input.projectId,
          warehouseId: targetWarehouseId,
          complete: missing.length === 0,
          actorId: input.actorId,
          at: new Date().toISOString(),
        });
      }
      if (missing.length > 0) {
        await bus.publish({
          type: "equipment.return.incomplete",
          projectId: input.projectId,
          warehouseId: targetWarehouseId,
          missingUnitIds: missing,
          at: new Date().toISOString(),
        });
      }

      return { returned: input.returnedUnitIds, missing, problemId };
    },


    async reverseReturn(input) {
      return tx(async (client) => {
        const unit = await one<UnitRow>(
          client,
          `SELECT * FROM equipment.units WHERE id=$1 FOR UPDATE`,
          [input.unitId]
        );
        if (!unit) throw NotFound("unit", input.unitId);

        const latestMovement = await one<{ action: Equipment.JournalAction; project_id: string | null }>(
          client,
          `SELECT action, project_id
             FROM equipment.journal
            WHERE unit_id=$1
              AND action IN ('issued','returned','return_incomplete','return_reversed')
            ORDER BY at DESC, id DESC
            LIMIT 1`,
          [input.unitId]
        );

        // The physical move may have succeeded while the client was waiting to
        // clear its UI mark. Treat that exact retry as a successful no-op.
        if (unit.status === "on_project" && unit.current_project_id === input.projectId && latestMovement?.action === "return_reversed") {
          return unitDTO(unit);
        }
        if (unit.status !== "in_stock") throw BadRequest("отменить можно только возврат единицы, находящейся на складе");
        if (!latestMovement || latestMovement.project_id !== input.projectId || (latestMovement.action !== "returned" && latestMovement.action !== "return_incomplete")) {
          throw BadRequest("последний возврат единицы не относится к этому проекту");
        }

        const updated = await one<UnitRow>(
          client,
          `UPDATE equipment.units SET status='on_project', current_project_id=$2 WHERE id=$1 RETURNING *`,
          [input.unitId, input.projectId]
        );
        await appendJournal(client, {
          unitId: input.unitId,
          action: "return_reversed",
          fromStatus: "in_stock",
          toStatus: "on_project",
          projectId: input.projectId,
          warehouseId: unit.warehouse_id,
          fromWarehouseId: unit.warehouse_id,
          actorId: input.actorId,
          note: input.note ?? null,
        });
        await syncProjectKitProblems(client, input.projectId);
        await syncIncompleteReturnProblems(client, input.projectId);
        return unitDTO(updated!);
      });
    },

    async changeStatus(unitId, toStatus, actorId, note) {
      return tx(async (client) => {
        const unit = await one<UnitRow>(
          client,
          `SELECT * FROM equipment.units WHERE id=$1 FOR UPDATE`,
          [unitId]
        );
        if (!unit) throw NotFound("unit", unitId);
        const updated = await one<UnitRow>(
          client,
          `UPDATE equipment.units SET status=$2 WHERE id=$1 RETURNING *`,
          [unitId, toStatus]
        );
        const action: Equipment.JournalAction =
          toStatus === "in_repair"
            ? "sent_to_repair"
            : toStatus === "at_contractor"
            ? "sent_to_contractor"
            : toStatus === "lost"
            ? "marked_lost"
            : toStatus === "in_stock" && unit.status === "in_repair"
            ? "back_from_repair"
            : "status_changed";
        await appendJournal(client, {
          unitId,
          action,
          fromStatus: unit.status,
          toStatus,
          actorId,
          note: note ?? null,
        });
        if (unit.current_project_id) {
          await syncIncompleteReturnProblems(client, unit.current_project_id);
        }
        if (toStatus === "lost") {
          const model = await one<{ name: string }>(
            client,
            `SELECT name FROM equipment.models WHERE id=$1`,
            [unit.model_id]
          );
          const unitLabel = [model?.name, unit.asset_tag].filter(Boolean).join(" · ");
          await query(
            client,
            `INSERT INTO equipment.problems (kind, severity, title, detail, refs)
             VALUES ('unit_lost','critical',$1,$2,$3)`,
            [
              `Утеря: ${unit.asset_tag}`,
              note ? `${unitLabel} · ${note}` : unitLabel,
              JSON.stringify({
                unitId,
                ...(unit.current_project_id ? { projectId: unit.current_project_id } : {}),
              }),
            ]
          );
        }
        return unitDTO(updated!);
      });
    },

    async countUnitsOnProject(projectId) {
      const row = await one<{ count: string }>(
        db,
        `SELECT count(*)::text AS count FROM equipment.units WHERE current_project_id=$1`,
        [projectId]
      );
      return Number(row?.count ?? 0);
    },

    // ── Problems ──
    async listProblems(opts) {
      const rows = await query<ProblemListRow>(
        db,
        opts?.includeResolved
          ? `SELECT p.*, u.asset_tag AS unit_asset_tag, m.name AS unit_model_name,
                    u.current_project_id AS unit_project_id
               FROM equipment.problems p
               LEFT JOIN equipment.units u ON u.id=(p.refs->>'unitId')::uuid
               LEFT JOIN equipment.models m ON m.id=u.model_id
              ORDER BY p.created_at DESC`
          : `SELECT p.*, u.asset_tag AS unit_asset_tag, m.name AS unit_model_name,
                    u.current_project_id AS unit_project_id
               FROM equipment.problems p
               LEFT JOIN equipment.units u ON u.id=(p.refs->>'unitId')::uuid
               LEFT JOIN equipment.models m ON m.id=u.model_id
              WHERE p.resolved=false
              ORDER BY p.created_at DESC`
      );
      return rows.map(listedProblemDTO);
    },
    async resolveProblem(id) {
      const problem = await one<ProblemRow>(db, `SELECT * FROM equipment.problems WHERE id=$1`, [id]);
      if (!problem) throw NotFound("problem", id);
      if (problem.kind !== "unit_lost") {
        throw BadRequest("only loss problems can be hidden manually");
      }
      await query(
        db,
        `UPDATE equipment.problems SET resolved=true, resolved_at=now() WHERE id=$1`,
        [id]
      );
    },

    // ── Contractors ──
    async listContractors() {
      const rows = await query<ContractorRow>(db, `SELECT * FROM equipment.contractors ORDER BY name`);
      return rows.map(contractorDTO);
    },
    async createContractor(input) {
      const row = await one<ContractorRow>(
        db,
        `INSERT INTO equipment.contractors (name, contacts) VALUES ($1,$2) RETURNING *`,
        [input.name, input.contacts ?? null]
      );
      return contractorDTO(row!);
    },
    async updateContractor(id, input) {
      const row = await one<ContractorRow>(
        db,
        `UPDATE equipment.contractors
         SET name=COALESCE($2, name),
             contacts=CASE WHEN $3 THEN $4 ELSE contacts END
         WHERE id=$1
         RETURNING *`,
        [id, input.name, Object.prototype.hasOwnProperty.call(input, "contacts"), input.contacts ?? null]
      );
      if (!row) throw NotFound("contractor", id);
      return contractorDTO(row);
    },

    // ── Repairs ──
    async openRepair(input) {
      return tx(async (client) => {
        const unit = await one<UnitRow>(client, `SELECT * FROM equipment.units WHERE id=$1 FOR UPDATE`, [input.unitId]);
        if (!unit) throw NotFound("unit", input.unitId);
        const alreadyOpen = await one<{ id: string }>(client, `SELECT id FROM equipment.repairs WHERE unit_id=$1 AND status='open' LIMIT 1`, [input.unitId]);
        if (alreadyOpen) throw BadRequest("для этой единицы уже открыт ремонт");
        await query(client, `UPDATE equipment.units SET status='in_repair' WHERE id=$1`, [input.unitId]);
        const row = await one<RepairRow>(
          client,
          `INSERT INTO equipment.repairs (unit_id, problem, vendor, est_cost_eur, opened_by)
           VALUES ($1,$2,$3,$4,$5) RETURNING *`,
          [input.unitId, input.problem, input.vendor ?? null, input.estCostEUR ?? null, input.actorId]
        );
        await appendJournal(client, {
          unitId: input.unitId,
          action: "sent_to_repair",
          fromStatus: unit.status,
          toStatus: "in_repair",
          actorId: input.actorId,
          note: input.problem,
        });
        const model = await one<{ name: string }>(client, `SELECT name FROM equipment.models WHERE id=$1`, [unit.model_id]);
        await query(
          client,
          `INSERT INTO equipment.problems (kind, severity, title, detail, refs)
           VALUES ('unit_repair','warning',$1,$2,$3)`,
          [
            `Ремонт: ${unit.asset_tag}`,
            `${[model?.name, unit.asset_tag].filter(Boolean).join(" · ")} · ${input.problem}`,
            JSON.stringify({
              unitId: input.unitId,
              repairId: row!.id,
              ...(unit.current_project_id ? { projectId: unit.current_project_id } : {}),
            }),
          ]
        );
        return repairDTO(row!);
      });
    },
    async closeRepair(id, input) {
      return tx(async (client) => {
        const repair = await one<RepairRow>(client, `SELECT * FROM equipment.repairs WHERE id=$1 FOR UPDATE`, [id]);
        if (!repair) throw NotFound("repair", id);
        if (repair.status === "closed") throw BadRequest("ремонт уже закрыт");
        const toStatus: Equipment.UnitStatus = input.outcome === "written_off" ? "lost" : "in_stock";
        const unit = await one<UnitRow>(client, `SELECT * FROM equipment.units WHERE id=$1 FOR UPDATE`, [repair.unit_id]);
        await query(client, `UPDATE equipment.units SET status=$2 WHERE id=$1`, [repair.unit_id, toStatus]);
        const row = await one<RepairRow>(
          client,
          `UPDATE equipment.repairs SET status='closed', cost_eur=$2, resolution=$3, outcome=$4, closed_by=$5, closed_at=now()
           WHERE id=$1 RETURNING *`,
          [id, input.costEUR ?? null, input.resolution ?? null, input.outcome, input.actorId]
        );
        await appendJournal(client, {
          unitId: repair.unit_id,
          action: input.outcome === "written_off" ? "marked_lost" : "back_from_repair",
          fromStatus: unit?.status ?? "in_repair",
          toStatus,
          actorId: input.actorId,
          note: input.resolution ?? (input.outcome === "written_off" ? "списано после ремонта" : "из ремонта"),
        });
        await query(
          client,
          `UPDATE equipment.problems
           SET resolved=true, resolved_at=now()
           WHERE kind='unit_repair' AND refs->>'repairId'=$1 AND resolved=false`,
          [id]
        );
        if (input.outcome === "repaired" && unit?.status === "in_repair") {
          await resolveRecoveredUnitLoss(client, repair.unit_id);
        }
        if (input.outcome === "written_off") {
          const model = unit
            ? await one<{ name: string }>(client, `SELECT name FROM equipment.models WHERE id=$1`, [unit.model_id])
            : null;
          const unitLabel = [model?.name, unit?.asset_tag].filter(Boolean).join(" · ");
          await query(
            client,
            `INSERT INTO equipment.problems (kind, severity, title, detail, refs)
             VALUES ('unit_lost','critical',$1,$2,$3)`,
            [
              unit ? `Списание: ${unit.asset_tag}` : "Списание после ремонта",
              `${unitLabel ? `${unitLabel} · ` : ""}Единица не подлежит восстановлению`,
              JSON.stringify({
                unitId: repair.unit_id,
                ...(unit?.current_project_id ? { projectId: unit.current_project_id } : {}),
              }),
            ]
          );
        }
        return repairDTO(row!);
      });
    },
    async listRepairs(unitId) {
      const rows = await query<RepairRow>(db, `SELECT * FROM equipment.repairs WHERE unit_id=$1 ORDER BY opened_at DESC`, [unitId]);
      return rows.map(repairDTO);
    },
    async listOpenRepairs() {
      const rows = await query<RepairRow>(db, `SELECT * FROM equipment.repairs WHERE status='open' ORDER BY opened_at DESC`);
      return rows.map(repairDTO);
    },
    async unitRepairCostEUR(unitId) {
      const row = await one<{ s: string }>(
        db,
        `SELECT COALESCE(SUM(cost_eur),0)::text AS s FROM equipment.repairs WHERE unit_id=$1 AND status='closed'`,
        [unitId]
      );
      return Number(row?.s ?? 0);
    },

    // ── Contractor handovers ──
    async sendToContractor(input) {
      return tx(async (client) => {
        const unit = await one<UnitRow>(client, `SELECT * FROM equipment.units WHERE id=$1 FOR UPDATE`, [input.unitId]);
        if (!unit) throw NotFound("unit", input.unitId);
        const contractor = await one<ContractorRow>(client, `SELECT * FROM equipment.contractors WHERE id=$1`, [input.contractorId]);
        if (!contractor) throw NotFound("contractor", input.contractorId);
        await query(client, `UPDATE equipment.units SET status='at_contractor' WHERE id=$1`, [input.unitId]);
        await query(
          client,
          `INSERT INTO equipment.handovers (unit_id, contractor_id, reason, note, cost_eur, expected_return, sent_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [input.unitId, input.contractorId, input.reason ?? null, input.note ?? null, input.costEUR ?? null, input.expectedReturn ?? null, input.actorId]
        );
        await appendJournal(client, {
          unitId: input.unitId,
          action: "sent_to_contractor",
          fromStatus: unit.status,
          toStatus: "at_contractor",
          actorId: input.actorId,
          note: [input.reason ?? contractor.name, input.costEUR != null ? `cost ${input.costEUR} EUR` : ""].filter(Boolean).join(" · "),
        });
        const row = await one<HandoverRow>(
          client,
          `SELECT h.*, c.name AS contractor_name FROM equipment.handovers h
           JOIN equipment.contractors c ON c.id=h.contractor_id
           WHERE h.unit_id=$1 ORDER BY h.sent_at DESC LIMIT 1`,
          [input.unitId]
        );
        return handoverDTO(row!);
      });
    },
    async returnFromContractor(id, input) {
      return tx(async (client) => {
        const ho = await one<HandoverRow>(
          client,
          `SELECT h.*, c.name AS contractor_name FROM equipment.handovers h
           JOIN equipment.contractors c ON c.id=h.contractor_id WHERE h.id=$1 FOR UPDATE OF h`,
          [id]
        );
        if (!ho) throw NotFound("handover", id);
        if (ho.status === "returned") throw BadRequest("уже возвращено");
        const unit = await one<UnitRow>(client, `SELECT * FROM equipment.units WHERE id=$1 FOR UPDATE`, [ho.unit_id]);
        await query(client, `UPDATE equipment.units SET status='in_stock' WHERE id=$1`, [ho.unit_id]);
        const row = await one<HandoverRow>(
          client,
          `UPDATE equipment.handovers SET status='returned', returned_by=$2, returned_at=now(), note=COALESCE($3,note)
           WHERE id=$1 RETURNING *, (SELECT name FROM equipment.contractors WHERE id=contractor_id) AS contractor_name`,
          [id, input.actorId, input.note ?? null]
        );
        await appendJournal(client, {
          unitId: ho.unit_id,
          action: "back_from_contractor",
          fromStatus: unit?.status ?? "at_contractor",
          toStatus: "in_stock",
          actorId: input.actorId,
          note: input.note ?? "возврат от подрядчика",
        });
        await resolveRecoveredUnitLoss(client, ho.unit_id);
        return handoverDTO(row!);
      });
    },
    async listHandovers(unitId) {
      const rows = await query<HandoverRow>(
        db,
        `SELECT h.*, c.name AS contractor_name FROM equipment.handovers h
         JOIN equipment.contractors c ON c.id=h.contractor_id
         WHERE h.unit_id=$1 ORDER BY h.sent_at DESC`,
        [unitId]
      );
      return rows.map(handoverDTO);
    },
    async listOpenHandovers() {
      const rows = await query<HandoverRow>(
        db,
        `SELECT h.*, c.name AS contractor_name FROM equipment.handovers h
         JOIN equipment.contractors c ON c.id=h.contractor_id
         WHERE h.status='out' ORDER BY h.sent_at DESC`
      );
      return rows.map(handoverDTO);
    },
  };
}
