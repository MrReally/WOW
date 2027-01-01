import type { ID, ISODateTime, Problem } from "./common.js";

export type TrackingMode = "serial" | "quantity" | "cable";
export type ReservationAssignmentMode = "planning" | "operations";
export type StorageZoneKind = "room" | "rack" | "shelf" | "bin" | "floor" | "other";

// ── Status model (no "written off" status, by design) ────────────────────────

export type UnitStatus =
  | "in_stock" // на складе
  | "reserved" // зарезервировано
  | "on_project" // на проекте
  | "in_repair" // в ремонте
  | "at_contractor" // у подрядчика
  | "installed" // permanently installed at a venue, outside warehouse stock
  | "lost"; // утеряно

export const UNIT_STATUSES: UnitStatus[] = [
  "in_stock",
  "reserved",
  "on_project",
  "in_repair",
  "at_contractor",
  "installed",
  "lost",
];

/** Human labels (ru) live in the UI; contract keeps stable machine codes. */

// ── DTOs: Type → Model → Unit hierarchy ──────────────────────────────────────

export interface EquipmentTypeDTO {
  id: ID;
  name: string;
  /** Serial units, generic counted stock, or cable stock with cable attrs. */
  trackingMode: TrackingMode;
  /** Null lets each model choose; otherwise every model of this type inherits it. */
  reservationAssignmentMode?: ReservationAssignmentMode | null;
  createdAt: ISODateTime;
}

/** User-managed top-level grouping used to build catalog views and filters. */
export interface EquipmentCategoryDTO {
  id: ID;
  name: string;
  active: boolean;
  sortOrder: number;
  createdAt: ISODateTime;
}

export interface EquipmentModelDTO {
  id: ID;
  typeId: ID;
  categoryId?: ID | null;
  /** Inherited from the model's type — serial units vs counted quantity. */
  trackingMode: TrackingMode;
  /** Model-level choice. Null means default Planning or inheritance from type. */
  reservationAssignmentMode?: ReservationAssignmentMode | null;
  /** Effective value after applying type inheritance and the Planning default. */
  effectiveReservationAssignmentMode?: ReservationAssignmentMode;
  name: string;
  /** Human equipment subtype prepended to the model in estimates, e.g. "Цифровой микшер" + "Flow 8". */
  subtype?: string | null;
  manufacturer: string | null;
  /** Optional model photo shared by mobile and desktop. PNG/JPEG data URL or hosted URL. */
  imageUrl: string | null;
  /** Purchase/replacement cost in EUR — basis for payback. */
  unitCostEUR: number;
  /** Default daily rental price in EUR. */
  dailyPriceEUR: number;
  /** Structured cable properties for counted cables and serial extensions. */
  attrs: CableAttrs | Record<string, unknown> | null;
  /** Component model ids required when issuing a unit of this model. */
  requiredComponentModelIds: ID[];
  archivedAt?: ISODateTime | null;
  createdAt: ISODateTime;
}

/** A commercial rental kit. Unlike requiredComponentModelIds, this is not a
 * property of a single appliance and is never used by the issue-completeness flow. */
export type EquipmentKitPricingMode = "fixed_daily" | "sum_components";
export interface EquipmentKitComponentDTO { modelId: ID; qty: number; sortOrder: number; }
export interface EquipmentKitDTO {
  id: ID; name: string; description: string | null; pricingMode: EquipmentKitPricingMode;
  dailyPriceEUR: number | null; components: EquipmentKitComponentDTO[];
  archivedAt: ISODateTime | null; createdAt: ISODateTime;
}
export interface CreateEquipmentKitInput {
  name: string; description?: string | null; pricingMode: EquipmentKitPricingMode;
  dailyPriceEUR?: number | null; components: EquipmentKitComponentDTO[];
}
export interface UpdateEquipmentKitInput extends Partial<Omit<CreateEquipmentKitInput, "components">> {
  components?: EquipmentKitComponentDTO[]; archived?: boolean;
}

/** Reusable visual designation of a model on technical plans. */
export interface StageSymbol {
  shape: "circle" | "square" | "rectangle" | "bar" | "diamond";
  /** Short stable label used when a placed element has no custom label. */
  code: string;
  /** Default footprint on the plan, in plan units. */
  width: number;
  height: number;
  /** Optional CSS hex color. The UI falls back to the layer color. */
  color?: string | null;
}

/** Common model attributes. Other technical attributes remain extensible. */
export interface DmxMode { name: string; channels: number }

export interface ModelAttrs extends Record<string, unknown> {
  dmxModes?: DmxMode[];
  stageSymbol?: StageSymbol;
  /** Nominal consumption copied into a newly placed plan element. */
  powerW?: number;
  /** Default DMX footprint copied into a newly placed plan element. */
  dmxChannels?: number | string;
}

export interface CableAttrs {
  cableType: string; // e.g. "DMX", "Power", "Audio"
  lengthM: number;
  sideAConnector: string;
  sideAQty: number;
  sideBConnector: string;
  sideBQty: number;
  /** Each physical branch can have its own connector; legacy single-connector fields remain supported. */
  sideAEnds?: string[];
  sideBEnds?: string[];
  /** Legacy/import compatibility. */
  connectors?: string | null;
  /** Cable models can also have a custom appearance in plan cards. */
  stageSymbol?: StageSymbol;
}

export interface CableSettingsDTO {
  connectors: string[];
  nameFormat: string[];
  extensionNameFormat: string[];
}

export interface CableConnectorDTO {
  id: ID;
  name: string;
  designation: string;
  imageDataUrl: string | null;
  active: boolean;
  createdAt: ISODateTime;
}

export interface EquipmentUnitDTO {
  id: ID;
  modelId: ID;
  /** Asset tag / marking shown on the physical item. */
  assetTag: string;
  serial: string | null;
  status: UnitStatus;
  /** Current storage location for this unit when it is in our warehouse flow. */
  warehouseId: ID | null;
  /** Optional room/rack/shelf/bin address inside the warehouse. */
  zoneId: ID | null;
  /** Opaque id of the project the unit is currently on (or reserved for). */
  currentProjectId: ID | null;
  /** Opaque venues id when status is installed. Never mixed with warehouseId. */
  installedVenueId: ID | null;
  /** Free-form per-unit notes: unique defects, quirks, marks, accessories. */
  notes: string | null;
  archivedAt?: ISODateTime | null;
  createdAt: ISODateTime;
}

/** For quantity-tracked models, current counts derived from the journal. */
export interface ModelStockDTO {
  modelId: ID;
  /** Null means aggregate across all warehouses. */
  warehouseId: ID | null;
  /** Optional preferred zone for this counted stock row. */
  zoneId: ID | null;
  total: number;
  inStock: number;
  onProjects: number;
  inRepair: number;
}

// ── Warehouses ───────────────────────────────────────────────────────────────

export interface WarehouseDTO {
  id: ID;
  /** Opaque id of the canonical place in the venues module. */
  placeId: ID | null;
  name: string;
  address: string | null;
  isDefault: boolean;
  /** Temporary place-backed storage is listed only while equipment is there or away from it. */
  temporary: boolean;
  createdAt: ISODateTime;
}

export interface StorageZoneDTO {
  id: ID;
  warehouseId: ID;
  parentId: ID | null;
  name: string;
  code: string;
  kind: StorageZoneKind;
  active: boolean;
  sortOrder: number;
  createdAt: ISODateTime;
}

// ── Journal: append-only event log per unit ─────────────────────────────────

export type JournalAction =
  | "created"
  | "reserved"
  | "issued" // выдано на проект
  | "returned" // возвращено полностью
  | "return_incomplete" // возврат с некомплектом
  | "return_reversed" // возврат отменён, единица снова на проекте
  | "replacement_detached"
  | "sent_to_repair"
  | "back_from_repair"
  | "sent_to_contractor"
  | "back_from_contractor"
  | "marked_lost"
  | "transferred"
  | "installed"
  | "uninstalled"
  | "status_changed"
  | "stock_corrected";

export interface JournalEntryDTO {
  id: ID;
  /** Set for serial units; null for quantity (cable) moves which are model-level. */
  unitId: ID | null;
  /** Set for quantity (cable) moves; null for serial-unit entries. */
  modelId: ID | null;
  /** Quantity moved, for quantity (cable) entries. */
  qty: number | null;
  action: JournalAction;
  fromStatus: UnitStatus | null;
  toStatus: UnitStatus | null;
  projectId: ID | null;
  warehouseId: ID | null;
  fromWarehouseId: ID | null;
  toWarehouseId: ID | null;
  /** Who performed it (people.userId). */
  actorId: ID | null;
  note: string | null;
  at: ISODateTime;
}

// ── Issue / return flow inputs ───────────────────────────────────────────────

export interface IssueUnitsInput {
  projectId: ID;
  unitIds: ID[];
  actorId: ID;
  note?: string;
}

export interface ReturnUnitsInput {
  projectId: ID;
  /** Units actually returned. Missing ones from the issued set => некомплект. */
  returnedUnitIds: ID[];
  /** The full set that was expected back (issued for this project). */
  expectedUnitIds: ID[];
  /** Destination warehouse; may differ from the source warehouse. */
  warehouseId?: ID | null;
  actorId: ID;
  note?: string;
  /** Internal guard: document reversals must not count as physical recovery. */
  confirmRecovery?: boolean;
}

export interface ReturnResult {
  returned: ID[];
  missing: ID[];
  /** Set when missing.length > 0; problem id surfaced to Apex. */
  problemId: ID | null;
}

export interface ReverseReturnInput {
  projectId: ID;
  unitId: ID;
  actorId: ID;
  note?: string;
}

export interface ProjectTurnoverReviewLineDTO {
  unitId: ID | null;
  modelId: ID | null;
  qty: number;
  fromWarehouseId: ID | null;
  toWarehouseId: ID | null;
  outcome: "returned" | "missing" | "broken" | "lost";
  notes: string[];
}

// ── Quantity (cable) operations — no serials, counted per model ──────────────

export interface QuantityMoveInput {
  requestId?: string;
  projectId: ID;
  modelId: ID;
  warehouseId?: ID | null;
  qty: number;
  actorId: ID;
  note?: string;
}

export interface QuantityServiceInput {
  modelId: ID;
  warehouseId?: ID | null;
  qty: number;
  actorId: ID;
  note?: string | null;
  costEUR?: number | null;
}

export interface TransferQuantityInput {
  modelId: ID;
  fromWarehouseId: ID;
  toWarehouseId: ID;
  qty: number;
  actorId: ID;
  note?: string;
}

// ── CSV import ───────────────────────────────────────────────────────────────

export interface ImportRow {
  type: string;
  trackingMode: TrackingMode;
  model: string;
  manufacturer?: string | null;
  unitCostEUR?: number;
  dailyPriceEUR?: number;
  /** Serial rows: one unit per row. */
  assetTag?: string | null;
  serial?: string | null;
  /** Quantity rows: stock count to set/add for the model. */
  qty?: number | null;
  /** Cable attributes (quantity rows). */
  cableType?: string | null;
  lengthM?: number | null;
  sideAConnector?: string | null;
  sideAQty?: number | null;
  sideBConnector?: string | null;
  sideBQty?: number | null;
  connectors?: string | null;
}

export interface ImportResult {
  typesCreated: number;
  modelsCreated: number;
  unitsCreated: number;
  stockUpdated: number;
  skipped: number;
  errors: string[];
}

// ── Repairs & contractors (full cycle: send out → take back, with history) ───

export interface ContractorDTO {
  id: ID;
  name: string;
  contacts: string | null;
  createdAt: ISODateTime;
}

export type RepairOutcome = "repaired" | "written_off";

export interface RepairDTO {
  id: ID;
  unitId: ID;
  status: "open" | "closed";
  problem: string;
  vendor: string | null;
  estCostEUR: number | null;
  costEUR: number | null;
  resolution: string | null;
  outcome: RepairOutcome | null;
  openedBy: ID | null;
  openedAt: ISODateTime;
  closedBy: ID | null;
  closedAt: ISODateTime | null;
}

export interface OpenRepairInput {
  unitId: ID;
  problem: string;
  vendor?: string | null;
  estCostEUR?: number | null;
  actorId: ID;
}

export interface CloseRepairInput {
  costEUR?: number | null;
  resolution?: string | null;
  outcome: RepairOutcome;
  actorId: ID;
}

export interface HandoverDTO {
  id: ID;
  unitId: ID;
  contractorId: ID;
  contractorName: string;
  status: "out" | "returned";
  reason: string | null;
  note: string | null;
  costEUR: number | null;
  expectedReturn: ISODateTime | null;
  sentBy: ID | null;
  sentAt: ISODateTime;
  returnedBy: ID | null;
  returnedAt: ISODateTime | null;
}

export interface SendToContractorInput {
  unitId: ID;
  contractorId: ID;
  reason?: string | null;
  note?: string | null;
  costEUR?: number | null;
  expectedReturn?: ISODateTime | null;
  actorId: ID;
}

// ── Public service contract ──────────────────────────────────────────────────

export interface PlanningCapacity {
  total: number;
  issues: {projectId: ID|null; unitId: ID|null; qty: number}[];
}

export interface EquipmentService {
  // Warehouses
  listWarehouses(): Promise<WarehouseDTO[]>;
  createWarehouse(input: { name: string; address?: string | null; placeId?: ID | null }): Promise<WarehouseDTO>;
  /** Return the warehouse linked to a place, creating it when the place first holds stock. */
  ensurePlaceWarehouse(input: { placeId: ID; name: string; address?: string | null }): Promise<WarehouseDTO>;
  updateWarehouse(id: ID, input: { name?: string; address?: string | null; placeId?: ID | null; isDefault?: boolean }): Promise<WarehouseDTO>;
  listStorageZones(warehouseId?: ID): Promise<StorageZoneDTO[]>;
  createStorageZone(input: { warehouseId: ID; parentId?: ID | null; name: string; code: string; kind: StorageZoneKind; sortOrder?: number }): Promise<StorageZoneDTO>;
  updateStorageZone(id: ID, input: { parentId?: ID | null; name?: string; code?: string; kind?: StorageZoneKind; active?: boolean; sortOrder?: number }): Promise<StorageZoneDTO>;

  // Catalog
  listCategories(includeArchived?: boolean): Promise<EquipmentCategoryDTO[]>;
  createCategory(input: { name: string; sortOrder?: number }): Promise<EquipmentCategoryDTO>;
  updateCategory(id: ID, input: { name?: string; active?: boolean; sortOrder?: number }): Promise<EquipmentCategoryDTO>;
  listTypes(): Promise<EquipmentTypeDTO[]>;
  getCableSettings(): Promise<CableSettingsDTO>;
  updateCableSettings(input: CableSettingsDTO): Promise<CableSettingsDTO>;
  listCableConnectors(includeArchived?: boolean): Promise<CableConnectorDTO[]>;
  createCableConnector(input: { name: string; designation: string; imageDataUrl?: string | null }): Promise<CableConnectorDTO>;
  updateCableConnector(id: ID, input: { name?: string; designation?: string; imageDataUrl?: string | null; active?: boolean }): Promise<CableConnectorDTO>;
  createType(input: { name: string; trackingMode: TrackingMode; reservationAssignmentMode?: ReservationAssignmentMode | null }): Promise<EquipmentTypeDTO>;
  updateType(id: ID, input: { name?: string; reservationAssignmentMode?: ReservationAssignmentMode | null }): Promise<EquipmentTypeDTO>;
  listModels(typeId?: ID, includeArchived?: boolean): Promise<EquipmentModelDTO[]>;
  getModel(id: ID): Promise<EquipmentModelDTO | null>;
  listKits(includeArchived?: boolean): Promise<EquipmentKitDTO[]>;
  getKit(id: ID): Promise<EquipmentKitDTO | null>;
  createKit(input: CreateEquipmentKitInput): Promise<EquipmentKitDTO>;
  updateKit(id: ID, input: UpdateEquipmentKitInput): Promise<EquipmentKitDTO>;
  createModel(input: CreateModelInput): Promise<EquipmentModelDTO>;
  updateModel(id: ID, input: UpdateModelInput): Promise<EquipmentModelDTO>;
  setModelTrackingMode(id: ID, trackingMode: TrackingMode): Promise<EquipmentModelDTO>;
  deleteModel(id: ID): Promise<void>;

  // Units
  listUnits(filter?: { modelId?: ID; status?: UnitStatus; projectId?: ID; warehouseId?: ID; includeArchived?: boolean }): Promise<EquipmentUnitDTO[]>;
  getUnit(id: ID): Promise<EquipmentUnitDTO | null>;
  createUnit(input: { modelId: ID; assetTag: string; serial?: string | null; notes?: string | null; warehouseId?: ID | null; zoneId?: ID | null }): Promise<EquipmentUnitDTO>;
  /** Edit per-unit particulars (visible name/tag, serial, defects/notes). */
  updateUnit(id: ID, input: { modelId?: ID; assetTag?: string; serial?: string | null; notes?: string | null; zoneId?: ID | null; archived?: boolean }): Promise<EquipmentUnitDTO>;
  getUnitJournal(unitId: ID): Promise<JournalEntryDTO[]>;
  getJournalByActor(actorId: ID): Promise<JournalEntryDTO[]>;
  /** Cross-unit append-only movement projection for Backoffice reports. */
  listJournal(filter?: { limit?: number; projectId?: ID; warehouseId?: ID }): Promise<JournalEntryDTO[]>;
  planningCapacity(models: Pick<EquipmentModelDTO,"id"|"trackingMode">[]): Promise<Map<ID,PlanningCapacity>>;
  modelStock(modelId: ID, warehouseId?: ID | null): Promise<ModelStockDTO>;
  listModelStocks(warehouseId?: ID): Promise<ModelStockDTO[]>;
  transferUnit(unitId: ID, warehouseId: ID, actorId: ID, note?: string | null, zoneId?: ID | null): Promise<EquipmentUnitDTO>;
  installUnit(unitId: ID, venueId: ID, actorId: ID, note?: string | null): Promise<EquipmentUnitDTO>;
  uninstallUnit(unitId: ID, warehouseId: ID, actorId: ID, note?: string | null): Promise<EquipmentUnitDTO>;
  projectTurnoverReview(projectId: ID): Promise<ProjectTurnoverReviewLineDTO[]>;

  // Quantity (cable) stock — models whose type is tracked by quantity.
  setModelStockTotal(modelId: ID, total: number, warehouseId?: ID | null, zoneId?: ID | null): Promise<ModelStockDTO>;
  issueQuantity(input: QuantityMoveInput): Promise<ModelStockDTO>;
  returnQuantity(input: QuantityMoveInput): Promise<ModelStockDTO>;
  transferQuantity(input: TransferQuantityInput): Promise<ModelStockDTO>;
  sendQuantityToRepair(input: QuantityServiceInput): Promise<ModelStockDTO>;
  sendQuantityToContractor(input: QuantityServiceInput): Promise<ModelStockDTO>;

  // Bulk catalog import (CSV parsed upstream into rows).
  importCatalog(rows: ImportRow[]): Promise<ImportResult>;

  // Operations (Tech phone flow + warehouse)
  issueUnits(input: IssueUnitsInput): Promise<EquipmentUnitDTO[]>;
  returnUnits(input: ReturnUnitsInput): Promise<ReturnResult>;
  reverseReturn(input: ReverseReturnInput): Promise<EquipmentUnitDTO>;
  changeStatus(unitId: ID, toStatus: UnitStatus, actorId: ID, note?: string): Promise<EquipmentUnitDTO>;

  /** Count of units currently on a given project (for finance/apex). */
  countUnitsOnProject(projectId: ID): Promise<number>;

  // Problems detected by this module (некомплект, lost units).
  listProblems(opts?: { includeResolved?: boolean }): Promise<Problem[]>;
  resolveProblem(id: ID): Promise<void>;

  // Contractors directory
  listContractors(): Promise<ContractorDTO[]>;
  createContractor(input: { name: string; contacts?: string | null }): Promise<ContractorDTO>;
  updateContractor(id: ID, input: { name?: string; contacts?: string | null }): Promise<ContractorDTO>;

  // Repairs
  openRepair(input: OpenRepairInput): Promise<RepairDTO>;
  closeRepair(id: ID, input: CloseRepairInput): Promise<RepairDTO>;
  listRepairs(unitId: ID): Promise<RepairDTO[]>;
  listOpenRepairs(): Promise<RepairDTO[]>;
  /** Total spent on closed repairs of a unit (EUR). */
  unitRepairCostEUR(unitId: ID): Promise<number>;

  // Contractor handovers
  sendToContractor(input: SendToContractorInput): Promise<HandoverDTO>;
  returnFromContractor(id: ID, input: { note?: string | null; actorId: ID }): Promise<HandoverDTO>;
  listHandovers(unitId: ID): Promise<HandoverDTO[]>;
  listOpenHandovers(): Promise<HandoverDTO[]>;
}

export interface CreateModelInput {
  typeId: ID;
  categoryId?: ID | null;
  name: string;
  subtype?: string | null;
  manufacturer?: string | null;
  imageUrl?: string | null;
  unitCostEUR: number;
  dailyPriceEUR: number;
  attrs?: CableAttrs | Record<string, unknown> | null;
  requiredComponentModelIds?: ID[];
  reservationAssignmentMode?: ReservationAssignmentMode | null;
  /** Optionally create the first serial-tracked units together with the model. */
  initialUnits?: {
    count: number;
    assetTagPrefix: string;
  };
}

export interface UpdateModelInput {
  typeId?: ID;
  categoryId?: ID | null;
  name?: string;
  subtype?: string | null;
  manufacturer?: string | null;
  imageUrl?: string | null;
  unitCostEUR?: number;
  dailyPriceEUR?: number;
  attrs?: CableAttrs | Record<string, unknown> | null;
  requiredComponentModelIds?: ID[];
  archived?: boolean;
  reservationAssignmentMode?: ReservationAssignmentMode | null;
}

// ── Domain events (in-process bus now, broker later) ─────────────────────────

export interface UnitIssuedEvent {
  type: "equipment.unit.issued";
  unitId: ID;
  modelId: ID;
  projectId: ID;
  actorId: ID;
  at: ISODateTime;
}

export interface UnitReturnedEvent {
  type: "equipment.unit.returned";
  unitId: ID;
  projectId: ID;
  /** Warehouse that accepted the returned unit. */
  warehouseId: ID;
  complete: boolean;
  actorId?: ID | null;
  at: ISODateTime;
}

export interface UnitTransferredEvent {
  type: "equipment.unit.transferred";
  unitId: ID;
  fromWarehouseId: ID | null;
  toWarehouseId: ID;
  actorId: ID;
  at: ISODateTime;
}

export interface IncompleteReturnEvent {
  type: "equipment.return.incomplete";
  projectId: ID;
  /** Warehouse selected for the return operation. */
  warehouseId: ID;
  missingUnitIds: ID[];
  at: ISODateTime;
}

/** One event per issue action (batch), to drive notifications without spam. */
export interface UnitsIssuedBatchEvent {
  type: "equipment.units.issued";
  projectId: ID;
  /** Units actually issued by this action, excluding idempotent re-issues. */
  unitIds: ID[];
  /** Source warehouses represented in this issue action. */
  warehouseIds: ID[];
  count: number;
  actorId: ID;
  at: ISODateTime;
}

export type EquipmentEvent = UnitIssuedEvent | UnitReturnedEvent | UnitTransferredEvent | IncompleteReturnEvent | UnitsIssuedBatchEvent;
