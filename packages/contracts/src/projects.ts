import type { ID, ISODateTime, Problem } from "./common.js";

// ── Clients (minimal directory, no CRM) ──────────────────────────────────────

export interface ClientDTO {
  id: ID;
  name: string;
  contacts: string | null;
  createdAt: ISODateTime;
}

/** Shown instead of the real name of a client created by a site order. */
export const SITE_CLIENT_LABEL = "Клиент с сайта";

/** Who is reading. Only records that came from the site depend on it. */
export interface ProjectViewer {
  userId: ID;
  /** Existing "sees every project" rule: projects.manage or projects.reservation.manage. */
  seesAll: boolean;
  /** Holds siteOrders.view. */
  siteOrders: boolean;
}

export type ProjectRecordKind =
  | "reservation" | "kitReservation" | "timing" | "task" | "checklistItem" | "role" | "assignment"
  | "reminder" | "contractorItem" | "contractorOrder" | "problem";

/** What a site order asked for. Never a booking and never priced. */
export interface RequestedEquipmentItemDTO {
  id: ID;
  siteLineId: string;
  targetKind: "own_model" | "contractor_catalog";
  targetId: ID;
  contractorId: ID | null;
  siteQuantity: number;
  requestedQuantity: number;
}

export interface CreateClientInput {
  name: string;
  contacts?: string | null;
}

// ── Projects ─────────────────────────────────────────────────────────────────

export type ProjectStatus =
  | "draft"
  | "confirmed"
  | "in_progress"
  | "awaiting_payment"
  | "awaiting_payouts"
  | "completed"
  | "cancelled";

export const PROJECT_STATUSES: ProjectStatus[] = [
  "draft",
  "confirmed",
  "in_progress",
  "awaiting_payment",
  "awaiting_payouts",
  "completed",
  "cancelled",
];

/** Primary statuses used by the current project workflow. Legacy terminal
 * statuses remain readable for existing records. */
export const PROJECT_WORKFLOW_STATUSES: ProjectStatus[] = [
  "draft",
  "confirmed",
  "in_progress",
  "awaiting_payment",
  "awaiting_payouts",
];

export type ProjectServiceMode = "full_service" | "dry_rental_pickup" | "dry_rental_delivery";

export function projectServiceSkipsStage(mode: ProjectServiceMode, stage: ProjectChecklistGroup): boolean {
  return mode === "dry_rental_pickup"
    ? stage === "delivery" || stage === "mount" || stage === "dismantle"
    : mode === "dry_rental_delivery"
      ? stage === "mount" || stage === "dismantle"
      : false;
}

export function projectRentalDays(startsAt: ISODateTime | null, endsAt: ISODateTime | null): number {
  return startsAt && endsAt
    ? Math.max(1, Math.ceil((Date.parse(endsAt) - Date.parse(startsAt)) / 86_400_000))
    : 1;
}

export interface ProjectDTO {
  id: ID;
  name: string;
  /** Unformatted name entered by the user; `name` is rendered from the global template. */
  baseName: string;
  clientId: ID;
  status: ProjectStatus;
  operationStage: ProjectChecklistGroup;
  warehouseTurnoverCompletedAt: ISODateTime | null;
  /** False excludes a legacy/project exception from client and contractor debt tracking. */
  financeTracked: boolean;
  /** Service workflow for delivery/mount/dismantle. */
  serviceMode: ProjectServiceMode;
  /** @deprecated Compatibility projection: true for either dry-rental mode. */
  dryRental: boolean;
  /** Opaque id of the venue (venues module, later phase). */
  venueId: ID | null;
  dressCodeOptionId: ID | null;
  dressCodeLabel: string | null;
  dressCodeUniform: boolean;
  /** Shared operational note. Null when the caller lacks permission. */
  note: string | null;
  startsAt: ISODateTime | null;
  endsAt: ISODateTime | null;
  /** Explicit commercial rental period. Schedule edits never change it implicitly. */
  rentalDays?: number;
  /** Recurrence metadata. Every occurrence remains an independent project. */
  seriesId: ID | null;
  seriesOccurrenceKey: string | null;
  seriesTemplateVersion: number | null;
  /** Opaque site import ID; null for projects created inside SEVER. */
  sourceImportId?: ID | null;
  createdAt: ISODateTime;
}

export interface CreateProjectInput {
  name: string;
  clientId: ID;
  startsAt?: ISODateTime | null;
  endsAt?: ISODateTime | null;
  rentalDays?: number;
  venueId?: ID | null;
  dressCodeOptionId?: ID | null;
  dressCodeLabel?: string | null;
  dressCodeUniform?: boolean;
  note?: string | null;
  financeTracked?: boolean;
  serviceMode?: ProjectServiceMode;
  /** @deprecated Use serviceMode. */
  dryRental?: boolean;
}

/** A contact usable for exact matching. The original spelling is kept for people. */
export interface SiteDraftContactIdentity {
  normalizedValue: string;
  originalValue: string;
}

/** One mapped component of a site line: a request, never a reservation, and it has no price. */
export interface SiteDraftEquipmentInput {
  siteLineId: string;
  componentKey: string;
  targetKind: "own_model" | "contractor_catalog";
  targetId: ID;
  contractorId: ID | null;
  siteQuantity: number;
  qtyPerSiteUnit: number;
  requestedQuantity: number;
}

export interface ImportSiteDraftInput {
  /** Opaque, stable site_integration import ID: at most one project may carry it. */
  sourceImportId: ID;
  environment: "test" | "live";
  /** Digest of the frozen order. A replay with another digest is a conflict. */
  digest: string;
  name: string;
  client: {
    name: string;
    contacts: string;
    phone: SiteDraftContactIdentity | null;
    instagram: SiteDraftContactIdentity | null;
  };
  startsAt: ISODateTime;
  endsAt: ISODateTime;
  rentalDays: number;
  serviceMode: Extract<ProjectServiceMode, "dry_rental_pickup" | "dry_rental_delivery">;
  equipment: SiteDraftEquipmentInput[];
}

export type ImportSiteDraftResult =
  | { outcome: "created" | "existing"; projectId: ID; clientId: ID }
  /** Nothing was written: the contact cannot be attributed to one client safely. */
  | { outcome: "needs_review"; reason: "ambiguous_contact_identity" };

export interface UpdateProjectInput {
  name?: string;
  clientId?: ID;
  startsAt?: ISODateTime | null;
  endsAt?: ISODateTime | null;
  venueId?: ID | null;
  dressCodeOptionId?: ID | null;
  dressCodeLabel?: string | null;
  dressCodeUniform?: boolean;
  note?: string | null;
  financeTracked?: boolean;
  serviceMode?: ProjectServiceMode;
  /** @deprecated Use serviceMode. */
  dryRental?: boolean;
  rentalDays?: number;
}

export interface DuplicateProjectInput {
  name: string;
  startsAt: ISODateTime;
  endsAt: ISODateTime;
}

// ── Recurring project series ────────────────────────────────────────────────

export type ProjectSeriesFrequency = "daily" | "weekly" | "monthly";
export type ProjectSeriesEndMode = "never" | "until" | "count";

export interface ProjectSeriesSchedule {
  frequency: ProjectSeriesFrequency;
  /** Every N days/weeks/months. */
  interval: number;
  /** ISO weekday numbers (1 = Monday, 7 = Sunday); used for weekly series. */
  weekdays: number[];
  endMode: ProjectSeriesEndMode;
  until: ISODateTime | null;
  occurrenceCount: number | null;
  timeZone: string;
}

export interface ProjectSeriesDTO {
  id: ID;
  name: string;
  templateProjectId: ID;
  schedule: ProjectSeriesSchedule;
  active: boolean;
  templateVersion: number;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface CreateProjectSeriesInput {
  name?: string;
  schedule: ProjectSeriesSchedule;
  /** Materialize occurrences through this instant; defaults to twelve weeks. */
  generateThrough?: ISODateTime;
}

export interface UpdateProjectSeriesInput {
  name?: string;
  schedule?: ProjectSeriesSchedule;
  active?: boolean;
}

export type ProjectSeriesChangeScope = "this_and_future" | "all";
export type ProjectSeriesConflictResolution = "keep_local" | "use_series";

export interface PreviewProjectSeriesChangeInput {
  sourceProjectId: ID;
  scope: ProjectSeriesChangeScope;
  projectPatch: UpdateProjectInput;
}

export interface ProjectSeriesFieldConflictDTO {
  field: keyof UpdateProjectInput;
  baselineValue: unknown;
  localValue: unknown;
  seriesValue: unknown;
}

export interface ProjectSeriesProjectChangeDTO {
  projectId: ID;
  projectName: string;
  startsAt: ISODateTime | null;
  automaticFields: (keyof UpdateProjectInput)[];
  conflicts: ProjectSeriesFieldConflictDTO[];
  protectedReasons: string[];
  /** Values observed when the preview was made; apply rejects a stale preview. */
  expectedValues: Partial<Record<keyof UpdateProjectInput, unknown>>;
}

export interface ProjectSeriesChangePreviewDTO {
  changeSetId: ID;
  seriesId: ID;
  sourceProjectId: ID;
  scope: ProjectSeriesChangeScope;
  projects: ProjectSeriesProjectChangeDTO[];
  createdAt: ISODateTime;
}

export interface ApplyProjectSeriesChangeInput {
  changeSetId: ID;
  /** Default is keep_local. Keys are `${projectId}:${field}`. */
  resolutions?: Record<string, ProjectSeriesConflictResolution>;
}

// ── Hourly reservations ──────────────────────────────────────────────────────
// Early reservations can be model-level (qty); resolved to specific units at
// warehouse prep. Conflicts never block — they create a Problem.

export interface ReservationDTO {
  id: ID;
  projectId: ID;
  modelId: ID;
  qty: number;
  /** Counted items packed at preparation; not a warehouse issue. Omitted when zero. */
  packedQty?: number;
  /** Operational spare: reserved and prepared, but never billed to the client. */
  isReserve: boolean;
  startsAt: ISODateTime | null;
  endsAt: ISODateTime | null;
  /** Specific unit ids once resolved at prep; empty while model-level. */
  resolvedUnitIds: ID[];
  /** Set only for a reservation generated by a commercial equipment kit. */
  kitReservationId?: ID | null;
  createdAt: ISODateTime;
}

export interface KitReservationComponentDTO {
  modelId: ID; modelName: string; qtyPerKit: number; totalQty: number;
  reservationId: ID; availability?: ReservationAvailabilityDTO;
}
export interface KitReservationDTO {
  id: ID; projectId: ID; kitId: ID; kitName: string; kitDescription: string | null;
  pricingMode: "fixed_daily" | "sum_components"; dailyPriceEUR: number | null;
  qty: number; isReserve: boolean; startsAt: ISODateTime | null; endsAt: ISODateTime | null;
  components: KitReservationComponentDTO[]; createdAt: ISODateTime;
}
export interface CreateKitReservationInput {
  projectId: ID; kitId: ID; qty: number; isReserve?: boolean;
  startsAt?: ISODateTime | null; endsAt?: ISODateTime | null;
}
export interface UpdateKitReservationInput { qty: number; }

export interface ReservationAvailabilityDTO {
  modelId: ID;
  startsAt: ISODateTime;
  endsAt: ISODateTime;
  total: number;
  /** Maximum number of units reserved at the same instant in this interval. */
  booked: number;
  free: number;
  shortage: number;
  /** Current physically free stock, separate from the planned interval calculation. */
  availableNow?: number;
  /** Free after existing reservations for the requested interval. */
  plannedAvailable?: number;
  /** Conservative promise: min(current physical, planned interval free). */
  guaranteedFree?: number;
  reason?: string | null;
}

export interface CreateReservationInput {
  projectId: ID;
  modelId: ID;
  qty: number;
  /** Reserve equipment participates in availability but is excluded from billing. */
  isReserve?: boolean;
  startsAt?: ISODateTime | null;
  endsAt?: ISODateTime | null;
}

export interface PlanBookingInput {
  projectId: ID;
  modelId: ID;
  reservationId: ID | null;
  startsAt: ISODateTime;
  endsAt: ISODateTime;
  expectedTotal: number;
  expectedQty: number;
  add: number;
}

export interface UpdateReservationInput {
  qty: number;
}

// ── Timings (schedule blocks within a project) ───────────────────────────────

export interface TimingDTO {
  id: ID;
  projectId: ID;
  title: string;
  startsAt: ISODateTime;
  endsAt: ISODateTime;
  /** People (assignment user ids) responsible for this block. */
  assigneeIds: ID[];
  /** Project roles responsible for this block, including roles with no people assigned. */
  roleIds: ID[];
}

export interface AddTimingInput {
  projectId: ID;
  title: string;
  startsAt: ISODateTime;
  endsAt: ISODateTime;
  assigneeIds?: ID[];
  roleIds?: ID[];
}

export interface UpdateTimingInput {
  title?: string;
  startsAt?: ISODateTime;
  endsAt?: ISODateTime;
}

// ── Operations tasks + field checklist ──────────────────────────────────────

export type ProjectTaskStatus = "todo" | "in_progress" | "done";

export const PROJECT_TASK_STATUSES: ProjectTaskStatus[] = ["todo", "in_progress", "done"];

export interface ProjectTaskDTO {
  id: ID;
  projectId: ID;
  title: string;
  status: ProjectTaskStatus;
  assigneeId: ID | null;
  timingId: ID | null;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
  completedAt: ISODateTime | null;
}

export interface CreateProjectTaskInput {
  projectId: ID;
  title: string;
  assigneeId?: ID | null;
  timingId?: ID | null;
}

export interface UpdateProjectTaskInput {
  title?: string;
  status?: ProjectTaskStatus;
  assigneeId?: ID | null;
  timingId?: ID | null;
}

export type ProjectChecklistGroup = "prep" | "pickup" | "delivery" | "mount" | "show" | "dismantle" | "return";

export const PROJECT_CHECKLIST_GROUPS: ProjectChecklistGroup[] = ["prep", "pickup", "delivery", "mount", "show", "dismantle", "return"];

export interface ProjectChecklistItemDTO {
  id: ID;
  projectId: ID;
  group: ProjectChecklistGroup;
  title: string;
  done: boolean;
  doneByUserId: ID | null;
  doneAt: ISODateTime | null;
  createdAt: ISODateTime;
}

export interface CreateProjectChecklistItemInput {
  projectId: ID;
  group: ProjectChecklistGroup;
  title: string;
}

export interface UpdateProjectChecklistItemInput {
  group?: ProjectChecklistGroup;
  title?: string;
  done?: boolean;
  actorId?: ID | null;
}

export interface UpdateProjectOperationStageInput {
  stage: ProjectChecklistGroup;
}

export interface ProjectOperationEventDTO {
  id: ID;
  projectId: ID;
  fromStage: ProjectChecklistGroup | null;
  toStage: ProjectChecklistGroup;
  actorId: ID | null;
  createdAt: ISODateTime;
}

export interface ProjectOperationBulkMarkEventDTO {
  id: ID;
  projectId: ID;
  stage: Extract<ProjectChecklistGroup, "delivery" | "mount" | "dismantle">;
  status: OperationUnitMarkStatus;
  unitIds: ID[];
  actorId: ID | null;
  createdAt: ISODateTime;
}

export type OperationUnitMarkStatus =
  | "kit_checked" // internal per-stage checklist progress; checked component ids are stored in note
  | "ready"
  | "packed"
  | "picked"
  | "missing"
  | "left"
  | "delivered"
  | "mounted"
  | "held_in_reserve"
  | "collected"
  | "broken"
  | "lost"
  | "returned";

export const OPERATION_UNIT_MARK_STATUSES: OperationUnitMarkStatus[] = [
  "kit_checked",
  "ready",
  "packed",
  "picked",
  "missing",
  "left",
  "delivered",
  "mounted",
  "held_in_reserve",
  "collected",
  "broken",
  "lost",
  "returned",
];

export interface OperationUnitMarkDTO {
  id: ID;
  projectId: ID;
  stage: ProjectChecklistGroup;
  unitId: ID;
  status: OperationUnitMarkStatus;
  actorId: ID | null;
  note: string | null;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface SetOperationUnitMarkInput {
  projectId: ID;
  stage: ProjectChecklistGroup;
  unitId: ID;
  status: OperationUnitMarkStatus;
  actorId?: ID | null;
  note?: string | null;
}

export interface ReplaceIssuedRepairInput {
  projectId: ID; reservationId: ID; modelId: ID; oldUnitId: ID; newUnitId: ID; requestId: ID;
  actorId: ID; seesAll: boolean; expectedStage: ProjectChecklistGroup; expectedAssignedIds: ID[]; reason: string;
  confirmed: {checked:boolean;packed:boolean;picked:boolean;delivered:boolean;mounted:boolean;heldInReserve:boolean};
}
export interface ReconcileIssueQuantityInput {
  projectId: ID; modelId: ID; warehouseId: ID; qty: number; expectedTotal: number; expectedAvailable: number; confirmedPhysicalQuantity: number; reason: string; requestId: ID; actorId: ID; seesAll: boolean;
}
export interface ClearOperationUnitMarkInput {
  actorId?: ID;
  projectId: ID;
  stage: ProjectChecklistGroup;
  unitId: ID;
  status: OperationUnitMarkStatus;
}

export interface BulkOperationUnitMarkInput {
  projectId: ID;
  stage: Extract<ProjectChecklistGroup, "delivery" | "mount" | "dismantle">;
  status: OperationUnitMarkStatus;
  unitIds: ID[];
  confirm: boolean;
  /** Candidate ids returned by preview; confirm rejects a changed server-side set. */
  expectedCandidateUnitIds?: ID[];
  /** Full candidate snapshot returned by preview; selections may be a subset. */
  previewCandidateUnitIds?: ID[];
  actorId?: ID | null;
}
export interface BulkOperationUnitCandidateDTO {
  unitId: ID;
  assetTag: string;
  modelId: ID;
  modelName: string;
}
export interface BulkOperationUnitMarkResult {
  projectId: ID;
  stage: ProjectChecklistGroup;
  status: OperationUnitMarkStatus;
  requested: number;
  marked: number;
  skipped: { unitId: ID; reason: string }[];
  candidates: BulkOperationUnitCandidateDTO[];
  candidateUnitIds: ID[];
  preview: boolean;
}

// ── Project roles + assignments (people on a project) ────────────────────────
// A project role is the staffing need: title, required seats, and per-person
// rate. Assignments are candidates/confirmed people attached to that role.

export interface ProjectRoleDTO {
  dressCodeEnabled: boolean;
  id: ID;
  projectId: ID;
  title: string;
  /** Internal operational comment, also shown in Telegram invitations. */
  comment: string | null;
  requiredCount: number;
  /** Planned per-person rate in EUR; null = unset / by agreement. */
  rateEUR: number | null;
  /** Explicit role-specific engagement window; null pair = derive the effective window. */
  startsAt: ISODateTime | null;
  endsAt: ISODateTime | null;
  /** Effective window: manual role window, linked-event bounds, then project window. */
  effectiveStartsAt: ISODateTime | null;
  effectiveEndsAt: ISODateTime | null;
  timingSource: "manual" | "events" | "project" | "unset";
  createdAt: ISODateTime;
}

export interface CreateProjectRoleInput {
  dressCodeEnabled?: boolean;
  projectId: ID;
  title: string;
  comment?: string | null;
  requiredCount: number;
  rateEUR?: number | null;
  startsAt?: ISODateTime | null;
  endsAt?: ISODateTime | null;
}

export interface UpdateProjectRoleInput {
  dressCodeEnabled?: boolean;
  title?: string;
  comment?: string | null;
  requiredCount?: number;
  rateEUR?: number | null;
  startsAt?: ISODateTime | null;
  endsAt?: ISODateTime | null;
}

// A person is either added directly (status "added") or invited (status
// "invited") — an invite is delivered to Telegram and the person accepts or
// declines. "cancelled" means the system closed the invite, usually because the
// role was filled before the person answered.

export type AssignmentStatus = "added" | "invited" | "accepted" | "declined" | "cancelled";

export const ASSIGNMENT_STATUSES: AssignmentStatus[] = ["added", "invited", "accepted", "declined", "cancelled"];

export interface AssignmentDTO {
  cancellationReason?: InviteCancelledEvent["reason"] | null;
  id: ID;
  projectId: ID;
  roleId: ID | null;
  userId: ID; // people.userId, opaque
  roleNote: string | null;
  status: AssignmentStatus;
  /** Agreed rate in EUR for this engagement; null = unset / by agreement. */
  rateEUR: number | null;
  dressCodeEnabled: boolean;
  paidEUR: number;
  telegramChatId: string | null;
  telegramMessageId: number | null;
  /** Who sent the invite (people id), null for a direct add. */
  invitedByUserId: ID | null;
  respondedAt: ISODateTime | null;
  createdAt: ISODateTime;
}

export interface AddAssignmentInput {
  projectId: ID;
  roleId?: ID | null;
  userId: ID;
  roleNote?: string | null;
  rateEUR?: number | null;
  /** When true, send a Telegram invite the person accepts/declines. */
  invite?: boolean;
  dressCodeEnabled?: boolean;
  /** People id of the inviter (set by the route from the auth context). */
  invitedByUserId?: ID | null;
}

export interface UpdateAssignmentInput {
  dressCodeEnabled?: boolean;
  paidEUR?: number;
}

// ── Telegram pings + project reminders ──────────────────────────────────────

export type ProjectPingStatus = "pending" | "confirmed" | "declined";
export type ProjectReminderRecipientMode = "project_team" | "selected";

export interface ProjectPingDTO {
  id: ID;
  projectId: ID;
  userId: ID;
  reminderId: ID | null;
  title: string;
  message: string;
  status: ProjectPingStatus;
  respondedAt: ISODateTime | null;
  createdByUserId: ID | null;
  createdAt: ISODateTime;
}

export interface CreateProjectPingInput {
  projectId: ID;
  userId: ID;
  reminderId?: ID | null;
  title?: string | null;
  message?: string | null;
  createdByUserId?: ID | null;
}

export interface ProjectReminderDTO {
  id: ID;
  projectId: ID;
  /** Optional timing event; null means the reminder is relative to project start. */
  timingId: ID | null;
  offsetMinutes: number;
  recipientMode: ProjectReminderRecipientMode;
  userIds: ID[];
  title: string;
  note: string | null;
  sentAt: ISODateTime | null;
  createdByUserId: ID | null;
  createdAt: ISODateTime;
}

export interface CreateProjectReminderInput {
  projectId: ID;
  timingId?: ID | null;
  offsetMinutes: number;
  recipientMode?: ProjectReminderRecipientMode;
  userIds?: ID[];
  title?: string | null;
  note?: string | null;
  createdByUserId?: ID | null;
}

// ── Contractor costs — external gear/services used on a project ───────────────
// Equipment is returnable subrent gear. Delivery/setup are service costs and do
// not appear in contractor return tracking.

export type ContractorItemKind = "equipment" | "delivery" | "setup";
export type ContractorPricingMode = "per_day" | "flat_total";

export interface ContractorItemDTO {
  /** Converted site supplier plan, not yet booked or received; not a payable debt. */
  sitePlanningOnly?: boolean;
  /** Commercial fields are masked for a caller without finance.view on converted site records. */
  financialsHidden?: boolean;
  siteConverted?: boolean;
  id: ID;
  projectId: ID;
  /** Opaque id of the contractor (equipment.contractors) — the source. */
  contractorId: ID;
  /** Package order that owns this commercial line; null for legacy/manual items. */
  orderId: ID | null;
  kind: ContractorItemKind;
  /** Equipment is normally daily; package/service quotes may already be a complete total. */
  pricingMode: ContractorPricingMode;
  name: string;
  qty: number;
  /** Price charged to the client, per unit. */
  priceEUR: number;
  /** Our cost to the contractor, per unit. */
  costEUR: number;
  /** Free-form spec / note. */
  note: string | null;
  /** Set in Operations when the manually planned item has physically been received. */
  receivedAt: ISODateTime | null;
  /** Null means we still need to return this rented contractor gear. */
  returnedAt: ISODateTime | null;
  /** Null means the contractor cost is still payable. */
  paidAt: ISODateTime | null;
  /** Operational booking confirmation; internal and never printed for a client. */
  booked: boolean;
  createdAt: ISODateTime;
}

export interface AddContractorItemInput {
  projectId: ID;
  contractorId: ID;
  kind?: ContractorItemKind;
  pricingMode?: ContractorPricingMode;
  name: string;
  qty: number;
  priceEUR: number;
  costEUR: number;
  note?: string | null;
}

export type UpdateContractorItemInput = Partial<Omit<AddContractorItemInput, "projectId">> & {
  booked?: boolean;
};

/** What we owe a contractor, summed across projects. */
export interface ContractorDebtDTO {
  contractorId: ID;
  debtEUR: number;
}

export type ContractorFulfillmentMode = "dry_rental" | "contractor_delivery";

export interface ContractorOrderLineDTO {
  id: ID;
  orderId: ID;
  catalogItemId: ID;
  name: string;
  /** Internal catalogue note copied when the order is created; never part of client pricing. */
  note: string | null;
  qty: number;
  receivedAt: ISODateTime | null;
  returnedAt: ISODateTime | null;
}

/** A supplier package: detailed physical lines with one commercial total. */
export interface ContractorOrderDTO {
  financialEditRestricted?: boolean;
  financialsHidden?: boolean;
  siteConverted?: boolean;
  id: ID;
  projectId: ID;
  contractorId: ID;
  warehouseId: ID | null;
  contractorItemId: ID;
  name: string;
  fulfillmentMode: ContractorFulfillmentMode;
  supplierPriceEUR: number;
  clientPriceEUR: number;
  deliveryAt: ISODateTime | null;
  pickupAt: ISODateTime | null;
  booked: boolean;
  receiptCompletedAt: ISODateTime | null;
  returnCompletedAt: ISODateTime | null;
  deliveryTimingId: ID | null;
  pickupTimingId: ID | null;
  lines: ContractorOrderLineDTO[];
  createdAt: ISODateTime;
}

export interface CreateContractorOrderInput {
  projectId: ID;
  contractorId: ID;
  warehouseId?: ID | null;
  name: string;
  fulfillmentMode: ContractorFulfillmentMode;
  supplierPriceEUR: number;
  clientPriceEUR: number;
  deliveryAt?: ISODateTime | null;
  pickupAt?: ISODateTime | null;
  booked?: boolean;
  lines: { catalogItemId: ID; name: string; qty: number }[];
}

/** After receipt, an order's composition is immutable, while its supplier and client prices remain correctable. */
export type UpdateContractorOrderInput = Omit<CreateContractorOrderInput, "projectId">;

// ── Public service contract ──────────────────────────────────────────────────

export interface ProjectsService {
  /** Re-renders stored display names after the global naming template changes. */
  refreshProjectNames(): Promise<void>;
  // Clients
  /** Clients created by site orders are masked here, so callers without a viewer cannot leak them. */
  listClients(): Promise<ClientDTO[]>;
  /**
   * Real site clients need siteOrders.view plus project access. Someone assigned
   * to the project without it gets the masked row; everyone else gets no row.
   */
  listClientsForViewer(viewer: ProjectViewer): Promise<ClientDTO[]>;
  /** Site-origin projects this viewer must not see; optionally limited to one project. */
  hiddenSiteProjectIds(viewer: ProjectViewer, projectId?: ID): Promise<ID[]>;
  /** Exact converted source records; used to apply new site commercial permissions only. */
  siteConvertedProjectIds(ids?: ID[]): Promise<ID[]>;
  siteConvertedContractorItemIds(ids: ID[]): Promise<ID[]>;
  siteConvertedContractorOrderIds(ids: ID[]): Promise<ID[]>;
  /** The project's client was created by a site order and this viewer only gets the neutral label. */
  isSiteClientMasked(viewer: ProjectViewer, projectId: ID): Promise<boolean>;
  /** A site-created client for whom listClientsForViewer gives this viewer no row. */
  isSiteClientHidden(viewer: ProjectViewer, clientId: ID): Promise<boolean>;
  /** Owning project of a record that is addressed by its own ID. */
  findRecordProjectId(kind: ProjectRecordKind, id: ID): Promise<ID | null>;
  /** Whether the template, or any project of the series, comes from the site and this viewer lacks siteOrders.view or access to it. */
  hiddenSiteSeries(viewer: ProjectViewer, seriesId: ID): Promise<{ template: boolean; any: boolean }>;
  listRequestedEquipment(projectId: ID): Promise<RequestedEquipmentItemDTO[]>;
  findProjectIdBySiteImport(sourceImportId: ID): Promise<ID | null>;
  createClient(input: CreateClientInput): Promise<ClientDTO>;

  // Projects
  listProjects(filter?: { status?: ProjectStatus }): Promise<ProjectDTO[]>;
  getProject(id: ID): Promise<ProjectDTO | null>;
  /**
   * Atomically creates one draft per sourceImportId from a site order. Writes
   * only client, contact identities, draft project and requested equipment: no
   * reservations, contractor orders, money, stock movements or events.
   */
  importSiteDraft(input: ImportSiteDraftInput): Promise<ImportSiteDraftResult>;
  /** Read-only list: never advances status or generates recurring projects. */
  listProjectsReadOnly(userId?: ID): Promise<ProjectDTO[]>;
  listProjectsPageReadOnly(filter: { userId?: ID; viewer?: ProjectViewer; limit: number; cursor?: ID; status?: ProjectStatus; statuses?: ProjectStatus[]; from?: ISODateTime; to?: ISODateTime; q?: string; venueIds?: ID[]; sort?: "dateDesc" | "dateAsc" | "nameAsc" | "nameDesc" }): Promise<{ items: ProjectDTO[]; nextCursor: ID | null; total: number }>;
  getProjectReadOnly(id: ID, userId?: ID): Promise<ProjectDTO | null>;
  /** Reads stored problems without synchronizing reservation state. */
  listProblemsReadOnly(): Promise<Problem[]>;
  /** Read-only context for availability; does not advance projects or generate a series. */
  getAvailabilityProjectContext(id: ID, userId: ID): Promise<{ status: ProjectStatus; assigned: boolean; name: string } | null>;
  createProject(input: CreateProjectInput): Promise<ProjectDTO>;
  duplicateProject(id: ID, input: DuplicateProjectInput): Promise<ProjectDTO>;
  createProjectSeries(projectId: ID, input: CreateProjectSeriesInput): Promise<ProjectSeriesDTO>;
  getProjectSeries(id: ID): Promise<ProjectSeriesDTO | null>;
  updateProjectSeries(id: ID, input: UpdateProjectSeriesInput): Promise<ProjectSeriesDTO>;
  listProjectSeriesOccurrences(id: ID): Promise<ProjectDTO[]>;
  generateProjectSeries(id: ID, through?: ISODateTime): Promise<ProjectDTO[]>;
  previewProjectSeriesChange(id: ID, input: PreviewProjectSeriesChangeInput): Promise<ProjectSeriesChangePreviewDTO>;
  applyProjectSeriesChange(id: ID, input: ApplyProjectSeriesChangeInput): Promise<ProjectDTO[]>;
  detachProjectFromSeries(projectId: ID): Promise<ProjectDTO>;
  updateProject(id: ID, input: UpdateProjectInput): Promise<ProjectDTO>;
  setStatus(id: ID, status: ProjectStatus, actorId?: ID | null): Promise<ProjectDTO>;
  setSettlementStatus(id: ID, expected: ProjectStatus, status: "awaiting_payment" | "awaiting_payouts" | "completed", actorId?: ID | null, silent?: boolean): Promise<boolean>;
  announceStatusToPersonnel(id: ID, actorId?: ID | null): Promise<ProjectDTO>;
  setOperationStage(id: ID, stage: ProjectChecklistGroup, actorId?: ID | null): Promise<ProjectDTO>;
  completeWarehouseTurnover(id: ID, actorId?: ID | null): Promise<ProjectDTO>;
  listOperationEvents(projectId: ID): Promise<ProjectOperationEventDTO[]>;
  listOperationBulkMarkEvents(projectId: ID): Promise<ProjectOperationBulkMarkEventDTO[]>;
  listOperationUnitMarks(projectId: ID): Promise<OperationUnitMarkDTO[]>;
  setReservationPackedQuantity(projectId: ID, reservationId: ID, qty: number): Promise<ReservationDTO>;
  setOperationUnitMark(input: SetOperationUnitMarkInput, scope?: {seesAll:boolean}): Promise<OperationUnitMarkDTO>;
  clearOperationUnitMark(input: ClearOperationUnitMarkInput, scope?: {seesAll:boolean}): Promise<void>;
  replaceIssuedRepair(input: ReplaceIssuedRepairInput): Promise<{assignedIds:ID[];requestId:ID}>;
  reconcileAndIssueQuantity(input: ReconcileIssueQuantityInput): Promise<import("./equipment.js").ModelStockDTO>;
  bulkOperationUnitMark(input: BulkOperationUnitMarkInput): Promise<BulkOperationUnitMarkResult>;

  // Reservations
  listReservations(projectId: ID): Promise<ReservationDTO[]>;
  listKitReservations(projectId: ID): Promise<KitReservationDTO[]>;
  createKitReservation(input: CreateKitReservationInput): Promise<KitReservationDTO>;
  updateKitReservation(id: ID, input: UpdateKitReservationInput): Promise<KitReservationDTO>;
  deleteKitReservation(id: ID): Promise<void>;
  createReservation(input: CreateReservationInput): Promise<ReservationDTO>;
  updateReservation(id: ID, input: UpdateReservationInput): Promise<ReservationDTO>;
  /** `expectedUnitIds` are the units the person saw assigned: a conflict if they have changed since. Without them no unit can be taken off a booking that is still assigned automatically. Taking a unit off stops automatic assignment. */
  resolveReservation(id: ID, unitIds: ID[], expectedUnitIds?: ID[]): Promise<ReservationDTO>;
  /** Persist serial units selected at pickup for an Operations-assigned reservation. */
  assignReservationUnits(id: ID, unitIds: ID[]): Promise<ReservationDTO>;
  /** Remove serial units from an Operations-assigned reservation after issue reversal. */
  unassignReservationUnits(id: ID, unitIds: ID[]): Promise<ReservationDTO>;
  deleteReservation(id: ID): Promise<void>;
  /** Reservations overlapping [from,to] for a model — used for conflict checks. */
  findOverlapping(modelId: ID, from: ISODateTime, to: ISODateTime): Promise<ReservationDTO[]>;
  addPlanBooking(input: PlanBookingInput): Promise<ReservationDTO>;
  catalogAvailability(projectId: ID, from: ISODateTime, to: ISODateTime,
    capacity:Map<ID,import("./equipment.js").PlanningCapacity>,asOf:ISODateTime): Promise<Map<ID,number|null>>;
  reservationAvailability(modelId: ID, from: ISODateTime, to: ISODateTime): Promise<ReservationAvailabilityDTO>;

  // Timings + assignments
  /** When opts.forUserId is set, only timings that user is assigned to. */
  listTimings(projectId: ID, opts?: { forUserId?: ID }): Promise<TimingDTO[]>;
  addTiming(input: AddTimingInput): Promise<TimingDTO>;
  updateTiming(id: ID, input: UpdateTimingInput): Promise<TimingDTO>;
  setTimingAssignees(timingId: ID, userIds: ID[]): Promise<TimingDTO>;
  setTimingRoles(timingId: ID, roleIds: ID[]): Promise<TimingDTO>;
  deleteTiming(id: ID): Promise<void>;
  listTasks(projectId: ID, opts?: { forUserId?: ID }): Promise<ProjectTaskDTO[]>;
  createTask(input: CreateProjectTaskInput): Promise<ProjectTaskDTO>;
  updateTask(id: ID, input: UpdateProjectTaskInput): Promise<ProjectTaskDTO>;
  deleteTask(id: ID): Promise<void>;
  listChecklist(projectId: ID): Promise<ProjectChecklistItemDTO[]>;
  createChecklistItem(input: CreateProjectChecklistItemInput): Promise<ProjectChecklistItemDTO>;
  updateChecklistItem(id: ID, input: UpdateProjectChecklistItemInput): Promise<ProjectChecklistItemDTO>;
  deleteChecklistItem(id: ID): Promise<void>;
  listProjectRoles(projectId: ID): Promise<ProjectRoleDTO[]>;
  createProjectRole(input: CreateProjectRoleInput): Promise<ProjectRoleDTO>;
  updateProjectRole(id: ID, input: UpdateProjectRoleInput): Promise<ProjectRoleDTO>;
  deleteProjectRole(id: ID): Promise<void>;
  listAssignments(projectId: ID): Promise<AssignmentDTO[]>;
  getAssignment(id: ID): Promise<AssignmentDTO | null>;
  updateAssignment(id: ID, input: UpdateAssignmentInput): Promise<AssignmentDTO>;
  addAssignment(input: AddAssignmentInput): Promise<AssignmentDTO>;
  recordAssignmentTelegramMessage(id: ID, chatId: string, messageId: number): Promise<void>;
  /** Remove a person from the project (also drops them from its timing blocks). */
  removeAssignment(id: ID): Promise<void>;
  /** Accept or decline an invite (called from the Telegram bot). Verifies the
   *  assignment belongs to byUserId. */
  respondToInvite(assignmentId: ID, accept: boolean, byUserId: ID): Promise<AssignmentDTO>;
  /** Projects a given user is assigned to (for the Tech "my projects" view). */
  listProjectsForUser(userId: ID): Promise<ProjectDTO[]>;
  listPings(projectId: ID): Promise<ProjectPingDTO[]>;
  createPing(input: CreateProjectPingInput): Promise<ProjectPingDTO>;
  respondToPing(id: ID, status: ProjectPingStatus, byUserId: ID): Promise<ProjectPingDTO>;
  listReminders(projectId: ID): Promise<ProjectReminderDTO[]>;
  createReminder(input: CreateProjectReminderInput): Promise<ProjectReminderDTO>;
  deleteReminder(id: ID): Promise<void>;
  listDueReminders(nowIso: ISODateTime): Promise<ProjectReminderDTO[]>;
  markReminderSent(id: ID): Promise<void>;

  // Contractor equipment (subrent)
  listContractorItems(projectId: ID): Promise<ContractorItemDTO[]>;
  listContractorItemsByContractor(contractorId: ID): Promise<ContractorItemDTO[]>;
  listOpenContractorItems(): Promise<ContractorItemDTO[]>;
  addContractorItem(input: AddContractorItemInput): Promise<ContractorItemDTO>;
  updateContractorItem(id: ID, input: UpdateContractorItemInput): Promise<ContractorItemDTO>;
  updateContractorOrder(id: ID, input: UpdateContractorOrderInput): Promise<ContractorOrderDTO>;
  setSiteContractorOrderBooked(id: ID, booked: boolean): Promise<ContractorOrderDTO>;
  setContractorItemsBooked(projectId: ID, contractorId: ID, booked: boolean): Promise<ContractorItemDTO[]>;
  /** Records physical receipt for a manually planned contractor-equipment item. */
  setContractorItemReceived(id: ID, received: boolean): Promise<ContractorItemDTO>;
  returnContractorItems(projectId: ID, contractorId: ID): Promise<ContractorItemDTO[]>;
  setContractorItemsPaid(projectId: ID, contractorId: ID, paid: boolean): Promise<ContractorItemDTO[]>;
  returnContractorItem(id: ID): Promise<ContractorItemDTO>;
  removeContractorItem(id: ID): Promise<void>;
  /** Owed-to-contractor totals (cost × qty) grouped by contractor. */
  contractorDebts(): Promise<ContractorDebtDTO[]>;
  listContractorOrders(projectId: ID): Promise<ContractorOrderDTO[]>;
  /** Whether a contractor catalog item is retained by an order line. */
  isContractorCatalogItemUsed(catalogItemId: ID): Promise<boolean>;
  createContractorOrder(input: CreateContractorOrderInput): Promise<ContractorOrderDTO>;
  setContractorOrderLineReceived(orderId: ID, lineId: ID, received: boolean): Promise<ContractorOrderDTO>;
  completeContractorOrderReceipt(orderId: ID): Promise<ContractorOrderDTO>;
  setContractorOrderLineReturned(orderId: ID, lineId: ID, returned: boolean): Promise<ContractorOrderDTO>;
  completeContractorOrderReturn(orderId: ID): Promise<ContractorOrderDTO>;

  // Problems detected by this module (reservation conflicts).
  listProblems(opts?: { includeResolved?: boolean }): Promise<Problem[]>;
  resolveProblem(id: ID): Promise<void>;
}

// ── Domain events ────────────────────────────────────────────────────────────

export interface ProjectConfirmedEvent {
  type: "project.confirmed";
  projectId: ID;
  at: ISODateTime;
}

export interface ProjectDuplicatedEvent {
  type: "project.duplicated";
  sourceProjectId: ID;
  projectId: ID;
  sourceRefMap: Record<ID, ID>;
  at: ISODateTime;
}

export interface ReservationConflictEvent {
  type: "reservation.conflict";
  projectId: ID;
  modelId: ID;
  at: ISODateTime;
}

export interface ReservationDeletedEvent {
  type: "reservation.deleted";
  reservationId: ID;
  projectId: ID;
  at: ISODateTime;
}

export interface ReservationUpdatedEvent {
  type: "reservation.updated";
  reservationId: ID;
  projectId: ID;
  at: ISODateTime;
}

/** Project time range changed; daily-priced commercial sources must be rebuilt. */
export interface ProjectScheduleUpdatedEvent {
  type: "project.schedule.updated";
  projectId: ID;
  at: ISODateTime;
}

export interface ProjectAssignedEvent {
  type: "project.assigned";
  projectId: ID;
  userId: ID;
  at: ISODateTime;
}

/** An active staffing assignment was removed. Scope is determined after
 * deletion in the same transaction; another assignment can keep the person
 * on the same role or project. "none" is for legacy duplicate assignments. */
export interface ProjectUnassignedEvent {
  type: "project.unassigned";
  projectId: ID;
  userId: ID;
  assignmentId: ID;
  roleNote: string | null;
  removalScope: "none" | "role" | "project";
  /** Pending invitations alone are not project membership, but remain valid. */
  hasPendingInvites: boolean;
  at: ISODateTime;
}

/** A person was invited (not yet accepted) — triggers a Telegram invite. */
export interface ProjectInvitedEvent {
  type: "project.invited";
  projectId: ID;
  userId: ID;
  assignmentId: ID;
  at: ISODateTime;
}

/** The invited person accepted or declined — notify the inviter. */
export interface InviteRespondedEvent {
  type: "project.invite.responded";
  projectId: ID;
  userId: ID;
  assignmentId: ID;
  accepted: boolean;
  at: ISODateTime;
}

export interface InviteCancelledEvent {
  type: "project.invite.cancelled";
  projectId: ID;
  userId: ID;
  assignmentId: ID;
  reason: "role_filled" | "already_assigned" | "role_removed" | "assignment_removed" | "project_cancelled";
  roleNote?: string | null;
  telegramChatId?: string | null;
  telegramMessageId?: number | null;
  at: ISODateTime;
}

export interface ProjectOperationStageChangedEvent {
  type: "project.operation_stage.changed";
  projectId: ID;
  fromStage: ProjectChecklistGroup | null;
  toStage: ProjectChecklistGroup;
  actorId: ID | null;
  at: ISODateTime;
}
export interface ProjectWarehouseTurnoverCompletedEvent {
  type: "project.warehouse_turnover.completed";
  projectId: ID;
  actorId: ID | null;
  at: ISODateTime;
}
export interface ProjectAssignmentPaymentUpdatedEvent {
  type: "project.assignment.payment.updated";
  projectId: ID;
  assignmentId: ID;
  at: ISODateTime;
}

export interface ProjectContractorItemsChangedEvent {
  type: "project.contractor_items.changed";
  projectId: ID;
  contractorId: ID;
  at: ISODateTime;
}

export interface ProjectStatusChangedEvent {
  type: "project.status.changed";
  projectId: ID;
  fromStatus: ProjectStatus;
  toStatus: ProjectStatus;
  actorId: ID | null;
  at: ISODateTime;
}

export interface ProjectStatusPersonnelAnnouncementEvent {
  type: "project.status.personnel_announcement";
  projectId: ID;
  status: ProjectStatus;
  actorId: ID | null;
  at: ISODateTime;
}

export interface ProjectPingCreatedEvent {
  type: "project.ping.created";
  projectId: ID;
  pingId: ID;
  userId: ID;
  at: ISODateTime;
}

export interface ProjectPingConfirmedEvent {
  type: "project.ping.confirmed";
  projectId: ID;
  pingId: ID;
  userId: ID;
  previousStatus: ProjectPingStatus;
  at: ISODateTime;
}

export interface ProjectPingDeclinedEvent {
  type: "project.ping.declined";
  projectId: ID;
  pingId: ID;
  userId: ID;
  previousStatus: ProjectPingStatus;
  at: ISODateTime;
}

export interface ProjectDressCodeChangedEvent {
  type: "project.dress_code.changed";
  projectId: ID;
  roleId: ID | null;
  at: ISODateTime;
}

/** A role detail visible in pending invitations was changed. */
export interface ProjectRoleUpdatedEvent {
  type: "project.role.updated";
  projectId: ID;
  roleId: ID;
  at: ISODateTime;
}

export interface ProjectSettlementTermsChangedEvent { type: "project.settlement_terms.changed"; projectId: ID; at: ISODateTime; }

export type ProjectsEvent =
  | ProjectSettlementTermsChangedEvent
  | ProjectDressCodeChangedEvent
  | ProjectRoleUpdatedEvent
  | ProjectConfirmedEvent
  | ProjectDuplicatedEvent
  | ReservationConflictEvent
  | ReservationDeletedEvent
  | ReservationUpdatedEvent
  | ProjectScheduleUpdatedEvent
  | ProjectAssignedEvent
  | ProjectUnassignedEvent
  | ProjectInvitedEvent
  | InviteRespondedEvent
  | InviteCancelledEvent
  | ProjectStatusChangedEvent
  | ProjectStatusPersonnelAnnouncementEvent
  | ProjectOperationStageChangedEvent
  | ProjectWarehouseTurnoverCompletedEvent
  | ProjectAssignmentPaymentUpdatedEvent
  | ProjectContractorItemsChangedEvent
  | ProjectPingCreatedEvent
  | ProjectPingConfirmedEvent
  | ProjectPingDeclinedEvent;

/** Read-only selection request. Mixing reserves a fixed quantity of each model for the full interval. */
export interface AvailabilitySelectionInput {
  from: ISODateTime;
  to: ISODateTime;
  lines: { mode: "any" | "all"; qty?: number; mixAllowed?: boolean; models: { modelId: ID; qty?: number }[] }[];
}
export interface AvailabilityBookingDTO {
  projectId: ID | null;
  projectName?: string | null;
  startsAt: ISODateTime;
  endsAt: ISODateTime;
  qty: number;
}
export interface AvailabilityModelSelectionDTO {
  modelId: ID;
  promisable: number | null;
  /** Counts are explanatory only; no stock is changed by an availability query. */
  breakdown: { catalog: number; repair: number | null; onProjects?: number; reservedUnits?: number; availableNow?: number; plannedAvailable?: number; guaranteed: boolean; reason: string | null; availableBeforeRequest: number | null; availableAfterRequest: number | null; reserves: AvailabilityBookingDTO[]; bookings: AvailabilityBookingDTO[]; tentative: AvailabilityBookingDTO[] };
  byDay: { from: ISODateTime; to: ISODateTime; promisable: number | null }[];
}
export interface AvailabilitySelectionResultDTO {
  lines: { ok: boolean | null; fits: ID[]; blocking: ID[]; models: AvailabilityModelSelectionDTO[] }[];
}
