import { replaceIssuedRepairSerial } from "./replaceIssuedRepairSerial.js";
import { assertOperationsProjectScope } from "./projectScope.js";
import { randomUUID } from "node:crypto";
import type { EquipmentTransactionService } from "../equipment/index.js";
import { catalogAvailability } from "./catalogAvailability.js";
import { projectRentalDays, DEFAULT_DATE_TIME_SETTINGS, DEFAULT_PROJECT_NAME_TEMPLATE, PROJECT_CHECKLIST_GROUPS, formatProjectName, projectServiceSkipsStage, type AppSettings, type Equipment, type Projects, type Problem, type ISODateTime, type ID } from "@sever/contracts";
import { one, query, tx, type Sql } from "../../core/db.js";
import { NotFound, BadRequest, Conflict } from "../../core/errors.js";
import { peakBookedQuantity } from "./reservationAvailability.js";
import { createSiteAccess, titleClientName, visibleSiteProjectSql } from "./siteAccess.js";
import { importSiteDraft, siteDraftName } from "./siteDraft.js";
import { createProjectSiteConversion } from "./siteConversion.js";

function assertRange(startsAt: string | null, endsAt: string | null) {
  if (startsAt === null && endsAt === null) return;
  if (!startsAt || !endsAt) throw BadRequest("укажите обе даты или оставьте обе пустыми");
  if (Date.parse(endsAt) <= Date.parse(startsAt)) {
    throw BadRequest("конец должен быть позже начала");
  }
}
import type { EventBus } from "../../core/eventBus.js";

interface ClientRow {
  id: string;
  name: string;
  contacts: string | null;
  site_origin: boolean;
  created_at: Date;
}
interface ProjectRow {
  id: string;
  name: string;
  base_name: string;
  client_id: string;
  status: Projects.ProjectStatus;
  operation_stage: Projects.ProjectChecklistGroup;
  warehouse_turnover_completed_at: Date | null;
  finance_tracked: boolean;
  service_mode: Projects.ProjectServiceMode;
  dry_rental: boolean;
  venue_id: string | null;
  dress_code_option_id: string | null;
  dress_code_label: string | null;
  dress_code_uniform: boolean;
  note: string | null;
  starts_at: Date | null;
  ends_at: Date | null;
  rental_days: number;
  series_id: string | null;
  series_occurrence_key: string | null;
  series_template_version: number | null;
  series_baseline: Record<string, unknown> | null;
  source_import_id: string | null;
  created_at: Date;
}
interface ProjectSeriesRow {
  id: string;
  name: string;
  template_project_id: string;
  frequency: Projects.ProjectSeriesFrequency;
  interval_count: number;
  weekdays: number[];
  end_mode: Projects.ProjectSeriesEndMode;
  until_at: Date | null;
  occurrence_count: number | null;
  time_zone: string;
  active: boolean;
  template_version: number;
  created_at: Date;
  updated_at: Date;
}
interface ReservationRow {
  id: string;
  project_id: string;
  model_id: string;
  qty: number;
  packed_qty?: number;
  is_reserve: boolean;
  starts_at: Date | null;
  ends_at: Date | null;
  resolved_unit_ids: string[];
  created_at: Date;
  kit_reservation_id: string | null;
  auto_allocate: boolean;
}
interface KitReservationRow { id:string; project_id:string; kit_id:string; kit_name:string; kit_description:string|null; pricing_mode:"fixed_daily"|"sum_components"; daily_price_eur:string|null; qty:number; is_reserve:boolean; starts_at:Date|null; ends_at:Date|null; components:{modelId:string;qty:number;sortOrder:number;modelName:string}[]; created_at:Date }
interface TimingRow {
  id: string;
  project_id: string;
  title: string;
  starts_at: Date;
  ends_at: Date;
  assignee_ids?: string[];
  role_ids?: string[];
}
interface ProjectTaskRow {
  id: string;
  project_id: string;
  title: string;
  status: Projects.ProjectTaskStatus;
  assignee_id: string | null;
  timing_id: string | null;
  created_at: Date;
  updated_at: Date;
  completed_at: Date | null;
}
interface ProjectChecklistRow {
  id: string;
  project_id: string;
  group_key: Projects.ProjectChecklistGroup;
  title: string;
  done: boolean;
  done_by_user_id: string | null;
  done_at: Date | null;
  created_at: Date;
}
interface OperationEventRow {
  id: string;
  project_id: string;
  from_stage: Projects.ProjectChecklistGroup | null;
  to_stage: Projects.ProjectChecklistGroup;
  actor_id: string | null;
  created_at: Date;
}
interface OperationBulkMarkEventRow {
  id: string;
  project_id: string;
  stage: Extract<Projects.ProjectChecklistGroup, "delivery" | "mount" | "dismantle">;
  status: Projects.OperationUnitMarkStatus;
  unit_ids: string[];
  actor_id: string | null;
  created_at: Date;
}
interface OperationUnitMarkRow {
  id: string;
  project_id: string;
  stage: Projects.ProjectChecklistGroup;
  unit_id: string;
  status: Projects.OperationUnitMarkStatus;
  actor_id: string | null;
  note: string | null;
  created_at: Date;
  updated_at: Date;
}
interface ProjectRoleRow {
  dress_code_enabled: boolean;
  id: string;
  project_id: string;
  title: string;
  comment: string | null;
  required_count: number;
  rate_eur: string | null;
  starts_at: Date | null;
  ends_at: Date | null;
  created_at: Date;
  event_starts_at?: Date | null;
  event_ends_at?: Date | null;
  project_starts_at?: Date | null;
  project_ends_at?: Date | null;
}
interface AssignmentRow {
  cancellation_reason: Projects.InviteCancelledEvent["reason"] | null;
  id: string;
  project_id: string;
  role_id: string | null;
  user_id: string;
  role_note: string | null;
  status: Projects.AssignmentStatus;
  rate_eur: string | null;
  dress_code_enabled: boolean;
  paid_eur: string;
  telegram_chat_id: string | null;
  telegram_message_id: number | null;
  invited_by: string | null;
  responded_at: Date | null;
  created_at: Date;
}
interface ProjectPingRow {
  id: string;
  project_id: string;
  user_id: string;
  reminder_id: string | null;
  title: string;
  message: string;
  status: Projects.ProjectPingStatus;
  responded_at: Date | null;
  created_by_user_id: string | null;
  created_at: Date;
}
interface ProjectReminderRow {
  id: string;
  project_id: string;
  timing_id: string | null;
  offset_minutes: number;
  recipient_mode: Projects.ProjectReminderRecipientMode;
  user_ids: string[];
  title: string;
  note: string | null;
  sent_at: Date | null;
  created_by_user_id: string | null;
  created_at: Date;
}
interface ContractorItemRow {
  site_planning_only?: boolean;
  client_price_eur?: string | null;
  supplier_price_eur?: string | null;
  id: string;
  project_id: string;
  contractor_id: string;
  order_id: string | null;
  kind: Projects.ContractorItemKind;
  pricing_mode: Projects.ContractorPricingMode;
  name: string;
  qty: number;
  price_eur: string;
  cost_eur: string;
  note: string | null;
  received_at: Date | null;
  returned_at: Date | null;
  paid_at: Date | null;
  booked: boolean;
  created_at: Date;
}
interface ContractorOrderRow {
  id:string; project_id:string; contractor_id:string; warehouse_id:string|null; name:string;
  fulfillment_mode:Projects.ContractorFulfillmentMode; supplier_price_eur:string; client_price_eur:string;
  delivery_at:Date|null; pickup_at:Date|null; booked:boolean; receipt_completed_at:Date|null; return_completed_at:Date|null;
  delivery_timing_id:string|null; pickup_timing_id:string|null; created_at:Date;
}
interface ContractorOrderLineRow { id:string; order_id:string; catalog_item_id:string; name:string; note:string|null; qty:number; received_at:Date|null; returned_at:Date|null }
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

const clientDTO = (r: ClientRow): Projects.ClientDTO => ({
  id: r.id,
  name: r.name,
  contacts: r.contacts,
  createdAt: r.created_at.toISOString(),
});
const projectDTO = (r: ProjectRow): Projects.ProjectDTO => ({
  id: r.id,
  name: r.name,
  baseName: r.base_name ?? r.name,
  clientId: r.client_id,
  status: r.status,
  operationStage: r.operation_stage ?? "prep",
  warehouseTurnoverCompletedAt: r.warehouse_turnover_completed_at ? r.warehouse_turnover_completed_at.toISOString() : null,
  financeTracked: r.finance_tracked ?? true,
  serviceMode: r.service_mode ?? (r.dry_rental ? "dry_rental_pickup" : "full_service"),
  dryRental: (r.service_mode ?? (r.dry_rental ? "dry_rental_pickup" : "full_service")) !== "full_service",
  venueId: r.venue_id,
  dressCodeOptionId: r.dress_code_option_id,
  dressCodeLabel: r.dress_code_label,
  dressCodeUniform: r.dress_code_uniform ?? false,
  note: r.note,
  startsAt: r.starts_at?.toISOString() ?? null,
  endsAt: r.ends_at?.toISOString() ?? null,
  rentalDays: r.rental_days ?? projectRentalDays(r.starts_at?.toISOString() ?? null, r.ends_at?.toISOString() ?? null),
  seriesId: r.series_id ?? null,
  seriesOccurrenceKey: r.series_occurrence_key ?? null,
  seriesTemplateVersion: r.series_template_version ?? null,
  sourceImportId: r.source_import_id ?? null,
  createdAt: r.created_at.toISOString(),
});
const projectSeriesDTO = (r: ProjectSeriesRow): Projects.ProjectSeriesDTO => ({
  id: r.id,
  name: r.name,
  templateProjectId: r.template_project_id,
  schedule: {
    frequency: r.frequency,
    interval: r.interval_count,
    weekdays: r.weekdays,
    endMode: r.end_mode,
    until: r.until_at?.toISOString() ?? null,
    occurrenceCount: r.occurrence_count,
    timeZone: r.time_zone,
  },
  active: r.active,
  templateVersion: r.template_version,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
});
const reservationDTO = (r: ReservationRow): Projects.ReservationDTO => ({
  id: r.id,
  projectId: r.project_id,
  modelId: r.model_id,
  qty: r.qty,
  ...(r.packed_qty ? { packedQty: Math.min(r.packed_qty, r.qty) } : {}),
  isReserve: r.is_reserve ?? false,
  startsAt: r.starts_at?.toISOString() ?? null,
  endsAt: r.ends_at?.toISOString() ?? null,
  resolvedUnitIds: r.resolved_unit_ids,
  createdAt: r.created_at.toISOString(),
  kitReservationId: r.kit_reservation_id,
});
const timingDTO = (r: TimingRow): Projects.TimingDTO => ({
  id: r.id,
  projectId: r.project_id,
  title: r.title,
  startsAt: r.starts_at.toISOString(),
  endsAt: r.ends_at.toISOString(),
  assigneeIds: r.assignee_ids ?? [],
  roleIds: r.role_ids ?? [],
});
const taskDTO = (r: ProjectTaskRow): Projects.ProjectTaskDTO => ({
  id: r.id,
  projectId: r.project_id,
  title: r.title,
  status: r.status,
  assigneeId: r.assignee_id,
  timingId: r.timing_id,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
  completedAt: r.completed_at ? r.completed_at.toISOString() : null,
});
const checklistDTO = (r: ProjectChecklistRow): Projects.ProjectChecklistItemDTO => ({
  id: r.id,
  projectId: r.project_id,
  group: r.group_key,
  title: r.title,
  done: r.done,
  doneByUserId: r.done_by_user_id,
  doneAt: r.done_at ? r.done_at.toISOString() : null,
  createdAt: r.created_at.toISOString(),
});
const operationEventDTO = (r: OperationEventRow): Projects.ProjectOperationEventDTO => ({
  id: r.id,
  projectId: r.project_id,
  fromStage: r.from_stage,
  toStage: r.to_stage,
  actorId: r.actor_id,
  createdAt: r.created_at.toISOString(),
});
const operationBulkMarkEventDTO = (r: OperationBulkMarkEventRow): Projects.ProjectOperationBulkMarkEventDTO => ({
  id: r.id,
  projectId: r.project_id,
  stage: r.stage,
  status: r.status,
  unitIds: r.unit_ids,
  actorId: r.actor_id,
  createdAt: r.created_at.toISOString(),
});
const operationUnitMarkDTO = (r: OperationUnitMarkRow): Projects.OperationUnitMarkDTO => ({
  id: r.id,
  projectId: r.project_id,
  stage: r.stage,
  unitId: r.unit_id,
  status: r.status,
  actorId: r.actor_id,
  note: r.note,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
});
const projectRoleDTO = (r: ProjectRoleRow): Projects.ProjectRoleDTO => ({
  dressCodeEnabled: r.dress_code_enabled,
  id: r.id,
  projectId: r.project_id,
  title: r.title,
  comment: r.comment,
  requiredCount: r.required_count,
  rateEUR: r.rate_eur === null ? null : Number(r.rate_eur),
  startsAt: r.starts_at ? r.starts_at.toISOString() : null,
  endsAt: r.ends_at ? r.ends_at.toISOString() : null,
  effectiveStartsAt: (r.starts_at ?? r.event_starts_at ?? r.project_starts_at)?.toISOString() ?? null,
  effectiveEndsAt: (r.ends_at ?? r.event_ends_at ?? r.project_ends_at)?.toISOString() ?? null,
  timingSource: r.starts_at && r.ends_at ? "manual" : r.event_starts_at && r.event_ends_at ? "events" : r.project_starts_at && r.project_ends_at ? "project" : "unset",
  createdAt: r.created_at.toISOString(),
});
const assignmentDTO = (r: AssignmentRow): Projects.AssignmentDTO => ({
  cancellationReason: r.cancellation_reason,
  id: r.id,
  projectId: r.project_id,
  roleId: r.role_id,
  userId: r.user_id,
  roleNote: r.role_note,
  status: r.status,
  rateEUR: r.rate_eur === null ? null : Number(r.rate_eur),
  dressCodeEnabled: r.dress_code_enabled ?? false,
  paidEUR: Number(r.paid_eur ?? 0),
  telegramChatId: r.telegram_chat_id,
  telegramMessageId: r.telegram_message_id,
  invitedByUserId: r.invited_by,
  respondedAt: r.responded_at ? r.responded_at.toISOString() : null,
  createdAt: r.created_at.toISOString(),
});
const pingDTO = (r: ProjectPingRow): Projects.ProjectPingDTO => ({
  id: r.id,
  projectId: r.project_id,
  userId: r.user_id,
  reminderId: r.reminder_id,
  title: r.title,
  message: r.message,
  status: r.status,
  respondedAt: r.responded_at ? r.responded_at.toISOString() : null,
  createdByUserId: r.created_by_user_id,
  createdAt: r.created_at.toISOString(),
});
const reminderDTO = (r: ProjectReminderRow): Projects.ProjectReminderDTO => ({
  id: r.id,
  projectId: r.project_id,
  timingId: r.timing_id,
  offsetMinutes: r.offset_minutes,
  recipientMode: r.recipient_mode,
  userIds: r.user_ids,
  title: r.title,
  note: r.note,
  sentAt: r.sent_at ? r.sent_at.toISOString() : null,
  createdByUserId: r.created_by_user_id,
  createdAt: r.created_at.toISOString(),
});
const contractorItemDTO = (r: ContractorItemRow): Projects.ContractorItemDTO => ({
  ...(r.site_planning_only ? { sitePlanningOnly: true } : {}),
  id: r.id,
  projectId: r.project_id,
  contractorId: r.contractor_id,
  orderId: r.order_id ?? null,
  kind: r.kind,
  pricingMode: r.pricing_mode ?? "flat_total",
  name: r.name,
  qty: r.qty,
  priceEUR: r.client_price_eur == null ? Number(r.price_eur) : Number(r.client_price_eur) / r.qty,
  costEUR: r.supplier_price_eur == null ? Number(r.cost_eur) : Number(r.supplier_price_eur) / r.qty,
  note: r.note,
  receivedAt: r.received_at ? r.received_at.toISOString() : null,
  returnedAt: r.returned_at ? r.returned_at.toISOString() : null,
  paidAt: r.paid_at ? r.paid_at.toISOString() : null,
  booked: r.booked ?? false,
  createdAt: r.created_at.toISOString(),
});
const contractorOrderLineDTO = (r:ContractorOrderLineRow):Projects.ContractorOrderLineDTO => ({ id:r.id,orderId:r.order_id,catalogItemId:r.catalog_item_id,name:r.name,note:r.note,qty:r.qty,receivedAt:r.received_at?.toISOString()??null,returnedAt:r.returned_at?.toISOString()??null });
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

const defaultChecklist: { group: Projects.ProjectChecklistGroup; title: string }[] = [
  { group: "prep", title: "Собрано" },
  { group: "prep", title: "Комплект" },
  { group: "pickup", title: "Забрано" },
  { group: "delivery", title: "На площадке" },
  { group: "mount", title: "Смонтировано" },
  { group: "mount", title: "Проверено" },
  { group: "show", title: "Готово" },
  { group: "dismantle", title: "Собрано обратно" },
  { group: "return", title: "Вернули на склад" },
];

const stageRequiredMarks: Partial<Record<Projects.ProjectChecklistGroup, Projects.OperationUnitMarkStatus[][]>> = {
  prep: [["ready"], ["packed"]],
  pickup: [["picked", "missing", "left"]],
  delivery: [["delivered"]],
  mount: [["mounted"]],
  dismantle: [["collected", "broken", "lost", "missing"]],
  return: [["returned"]],
};

const seriesProjectFields: (keyof Projects.UpdateProjectInput)[] = [
  "name", "clientId", "startsAt", "endsAt", "venueId", "dressCodeOptionId",
  "dressCodeLabel", "dressCodeUniform", "note", "financeTracked",
  "serviceMode", "dryRental", "rentalDays",
];

function projectBaseline(project: Projects.ProjectDTO): Record<string, unknown> {
  return Object.fromEntries(seriesProjectFields.map((field) => [field, project[field]]));
}

function assertSeriesSchedule(schedule: Projects.ProjectSeriesSchedule): void {
  if (!Number.isInteger(schedule.interval) || schedule.interval < 1) throw BadRequest("интервал серии должен быть положительным целым числом");
  if (schedule.frequency === "weekly" && (schedule.weekdays.length < 1 || schedule.weekdays.some((day) => !Number.isInteger(day) || day < 1 || day > 7))) {
    throw BadRequest("для еженедельной серии выберите дни недели");
  }
  if (schedule.endMode === "until" && !schedule.until) throw BadRequest("укажите дату окончания серии");
  if (schedule.endMode === "count" && (!schedule.occurrenceCount || schedule.occurrenceCount < 1)) throw BadRequest("укажите количество повторений");
  try { new Intl.DateTimeFormat("en", { timeZone: schedule.timeZone }).format(); } catch { throw BadRequest("неизвестный часовой пояс"); }
}

function occurrenceKey(value: Date): string {
  return value.toISOString();
}

function nextSeriesStart(current: Date, series: ProjectSeriesRow): Date {
  if (series.frequency === "monthly") {
    const next = new Date(current);
    next.setUTCMonth(next.getUTCMonth() + series.interval_count);
    return next;
  }
  if (series.frequency === "daily") return new Date(current.getTime() + series.interval_count * 86_400_000);
  const allowed = new Set(series.weekdays.length ? series.weekdays : [current.getUTCDay() || 7]);
  for (let days = 1; days <= 7 * series.interval_count; days += 1) {
    const candidate = new Date(current.getTime() + days * 86_400_000);
    const weekday = candidate.getUTCDay() || 7;
    const week = Math.floor((days - 1) / 7) + 1;
    if (allowed.has(weekday) && (series.interval_count === 1 || week === series.interval_count)) return candidate;
  }
  return new Date(current.getTime() + 7 * series.interval_count * 86_400_000);
}

type EstimateAmounts = { qty: number; price: number; cost: number };

export function createProjectsService(
  db: Sql,
  bus: EventBus,
  loadEquipmentUnits: (unitIds: string[]) => Promise<(Equipment.EquipmentUnitDTO | null)[]>,
  loadEquipmentModels: (modelIds: string[]) => Promise<(Equipment.EquipmentModelDTO | null)[]>,
  loadEquipmentKit: (kitId: string) => Promise<Equipment.EquipmentKitDTO | null> = async () => null,
  appSettings?: AppSettings.AppSettingsService,
  loadVenueName: (venueId: string | null) => Promise<string | null> = async () => null,
  loadContractorCatalogItems: (ids:string[])=>Promise<{id:string;maxQty:number|null;note:string|null}[]> = async()=>[],
  syncEstimate?: (client: Sql, projectId: string, itemId: string, before: EstimateAmounts, after: EstimateAmounts | null) => Promise<void>,
  movementService?: EquipmentTransactionService, hasSupplierPayment?: (sql: Sql, projectId: string, contractorId: string) => Promise<boolean>,
): Projects.ProjectsService & { siteConversion: ReturnType<typeof createProjectSiteConversion> } {
  const equipmentMovement = () => { if (!movementService) throw new Error("Equipment movement service unavailable"); return movementService; };
  async function recordPickupDocument(client:Sql,projectId:string,unitId:string,actorId:string,kind:"issue"|"return",warehouseId?:string|null,issueNote?:string) {
    const id=randomUUID(),at=new Date();
    const number=(kind==="issue"?"ISS":"RET")+"-"+at.toISOString().slice(0,10).replaceAll("-","")+"-"+id.slice(0,8).toUpperCase();
    const payload=kind==="issue"?{kind,projectId,unitIds:[unitId],note:issueNote??"Выдача по отметке «Забрано»"}:{kind,projectId,returnedUnitIds:[unitId],expectedUnitIds:[unitId],warehouseId:warehouseId??null,note:"Отмена отметки выдачи"};
    await query(client,`INSERT INTO operations.documents(id,number,kind,status,payload,document_at,created_by,updated_by,posted_at,version) VALUES($1,$2,$3,'posted',$4,$5,$6,$6,now(),2)`,[id,number,kind,JSON.stringify(payload),at,actorId]);
    await query(client,`INSERT INTO operations.document_revisions(document_id,version,action,payload,document_at,actor_id) VALUES($1,1,'created',$2,$3,$4),($1,2,'posted',$2,$3,$4)`,[id,JSON.stringify(payload),at,actorId]);
  }
  async function syncItem(client: Sql, before: ContractorItemRow, after: ContractorItemRow | null, previousDays?: number) {
    if (!syncEstimate) return;
    const project = await one<Pick<ProjectRow, "rental_days">>(client, `SELECT rental_days FROM projects.projects WHERE id=$1`, [before.project_id]);
    const days = project?.rental_days ?? 1;
    const amounts = (row: ContractorItemRow, periods = days) => {
      if (row.client_price_eur != null) return { qty: row.qty, price: Number(row.client_price_eur), cost: Number(row.supplier_price_eur) };
      const units = row.qty * (row.pricing_mode === "per_day" ? periods : 1);
      return { qty: row.qty, price: Math.round(Number(row.price_eur) * units * 100) / 100, cost: Math.round(Number(row.cost_eur) * units * 100) / 100 };
    };
    await syncEstimate(client, before.project_id, before.id, amounts(before, previousDays), after && amounts(after));
  }

  async function kitReservationDTO(row: KitReservationRow): Promise<Projects.KitReservationDTO> {
    const childRows=await query<ReservationRow>(db,`SELECT * FROM projects.reservations WHERE kit_reservation_id=$1 ORDER BY created_at`,[row.id]);
    const byModel=new Map(childRows.map(child=>[child.model_id,child]));
    const components=await Promise.all(row.components.map(async component=>{
      const child=byModel.get(component.modelId)!;
      const availability=row.starts_at&&row.ends_at ? await computeReservationAvailability(component.modelId,row.starts_at.toISOString(),row.ends_at.toISOString()) : undefined;
      return {modelId:component.modelId,modelName:component.modelName,qtyPerKit:component.qty,totalQty:component.qty*row.qty,reservationId:child.id,availability};
    }));
    return {id:row.id,projectId:row.project_id,kitId:row.kit_id,kitName:row.kit_name,kitDescription:row.kit_description,pricingMode:row.pricing_mode,dailyPriceEUR:row.daily_price_eur===null?null:Number(row.daily_price_eur),qty:row.qty,isReserve:row.is_reserve,startsAt:row.starts_at?.toISOString()??null,endsAt:row.ends_at?.toISOString()??null,components,createdAt:row.created_at.toISOString()};
  }
  async function loadTiming(id: string, sql: Sql = db): Promise<TimingRow | null> {
    return one<TimingRow>(
      sql,
      `SELECT t.*,
              ARRAY(SELECT ta.user_id FROM projects.timing_assignees ta WHERE ta.timing_id=t.id ORDER BY ta.user_id) AS assignee_ids,
              ARRAY(SELECT tr.role_id FROM projects.timing_roles tr WHERE tr.timing_id=t.id ORDER BY tr.role_id) AS role_ids
       FROM projects.timings t WHERE t.id=$1`,
      [id],
    );
  }

  async function loadProjectRole(id: string, sql: Sql = db): Promise<ProjectRoleRow | null> {
    return one<ProjectRoleRow>(
      sql,
      `SELECT r.*,
              bounds.event_starts_at, bounds.event_ends_at,
              p.starts_at AS project_starts_at, p.ends_at AS project_ends_at
       FROM projects.project_roles r
       JOIN projects.projects p ON p.id=r.project_id
       LEFT JOIN LATERAL (
         SELECT MIN(t.starts_at) AS event_starts_at, MAX(t.ends_at) AS event_ends_at
         FROM projects.timing_roles tr
         JOIN projects.timings t ON t.id=tr.timing_id
         WHERE tr.role_id=r.id
       ) bounds ON true
       WHERE r.id=$1`,
      [id],
    );
  }

  async function renderedProjectName(baseName: string, clientName: string, venueId: string | null, startsAt: string | null, endsAt: string | null) {
    const [template, dateTime, location] = await Promise.all([
      appSettings?.getProjectNameTemplateSettings() ?? Promise.resolve({ template: DEFAULT_PROJECT_NAME_TEMPLATE }),
      appSettings?.getDateTimeSettings() ?? Promise.resolve(DEFAULT_DATE_TIME_SETTINGS),
      loadVenueName(venueId),
    ]);
    return formatProjectName(template.template, { name: baseName, client: clientName, location, startsAt, endsAt }, dateTime);
  }
  async function activateDueProjects(): Promise<void> {
    await query(
      db,
      `UPDATE projects.projects
       SET status='in_progress'
       WHERE status='confirmed' AND starts_at IS NOT NULL AND starts_at <= now() + interval '1 hour'`
    );
  }
  function insertReservation(sql: Sql, input: Projects.CreateReservationInput, startsAt: string | null, endsAt: string | null) {
    return one<ReservationRow>(
      sql,
      `INSERT INTO projects.reservations (project_id, model_id, qty, is_reserve, starts_at, ends_at, auto_allocate)
       VALUES ($1,$2,$3,$4,$5,$6,true) RETURNING *`,
      [input.projectId, input.modelId, input.qty, input.isReserve ?? false, startsAt, endsAt]
    );
  }

  /**
   * Everything that writes the assigned units of a model waits here, so two bookings cannot take the same unit. The order is
   * always model, project, booking, units. NO KEY leaves foreign keys to the project usable.
   */
  async function lockAllocationModels(client: Sql, modelIds: ID[]) {
    for (const modelId of [...new Set(modelIds.map(id => id.toLowerCase()))].sort()) {
      await query(client, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`projects.allocation:${modelId}`]);
    }
  }
  async function lockAllocation(client: Sql, modelId: ID, projectId: ID) {
    await lockAllocationModels(client, [modelId]);
    return one<ProjectRow>(client, `SELECT * FROM projects.projects WHERE id=$1 FOR NO KEY UPDATE`, [projectId]);
  }
  /** The booking as it is after the wait. */
  async function lockReservation(client: Sql, id: ID) {
    const found = await one<Pick<ReservationRow, "model_id" | "project_id">>(client, `SELECT model_id, project_id FROM projects.reservations WHERE id=$1`, [id]);
    if (!found) throw NotFound("reservation", id);
    const project = await lockAllocation(client, found.model_id, found.project_id);
    if (!project) throw NotFound("project", found.project_id);
    const row = await one<ReservationRow>(client, `SELECT * FROM projects.reservations WHERE id=$1 FOR UPDATE`, [id]);
    if (!row) throw NotFound("reservation", id);
    return { row, project };
  }

  /**
   * Assigns the missing units of a just saved booking when there is nothing to choose: exactly as many units are free as are
   * missing, all in one warehouse, and no other booking of the period waits for units of this model. Anything unclear, also a
   * unit that another operation holds at this moment, leaves the booking for a person. Units only get booked: no status,
   * journal, document or price changes. The model, the project and the booking must be locked.
   */
  async function allocateExact(client: Sql, row: ReservationRow, project: ProjectRow): Promise<ReservationRow> {
    const need = row.qty - row.resolved_unit_ids.length;
    if (!movementService || !row.auto_allocate || row.kit_reservation_id || !row.starts_at || !row.ends_at || need < 1) return row;
    if (!["draft", "confirmed", "in_progress"].includes(project.status) || project.operation_stage !== "prep" || project.warehouse_turnover_completed_at) return row;
    const waiting = await one(client,
      `SELECT 1 FROM projects.reservations r JOIN projects.projects p ON p.id=r.project_id
       WHERE r.id<>$1 AND r.model_id=$2 AND r.starts_at < $4 AND r.ends_at > $3 AND p.status <> 'cancelled'
         AND cardinality(r.resolved_unit_ids) < r.qty LIMIT 1`,
      [row.id, row.model_id, row.starts_at, row.ends_at]);
    if (waiting) return row;

    const { model, units, complete } = await movementService.lockModelUnitsInTransaction(client, row.model_id);
    if (!complete || !model || model.archivedAt || model.trackingMode !== "serial" || (model.effectiveReservationAssignmentMode ?? "planning") !== "planning") return row;
    // Read after the locks, so it includes whatever was saved while waiting for them.
    const taken = new Set((await query<{ unit_id: string }>(client,
      `SELECT DISTINCT unnest(r.resolved_unit_ids) AS unit_id FROM projects.reservations r JOIN projects.projects p ON p.id=r.project_id
       WHERE r.id<>$1 AND r.starts_at < $3 AND r.ends_at > $2 AND p.status <> 'cancelled'`,
      [row.id, row.starts_at, row.ends_at])).map(item => item.unit_id));
    const free: Equipment.EquipmentUnitDTO[] = [];
    for (const unit of units) {
      if (row.resolved_unit_ids.includes(unit.id) || taken.has(unit.id) || unit.archivedAt || unit.modelId !== row.model_id) continue;
      if (["in_repair", "at_contractor", "lost"].includes(unit.status)) continue;
      if (unit.status === "installed") {
        // A person may use the installation of this venue, so it is a choice.
        if (project.venue_id && unit.installedVenueId === project.venue_id) return row;
        continue;
      }
      if (unit.status === "on_project") {
        // Known to come back only if its project booked it.
        const holder = unit.currentProjectId && unit.currentProjectId !== row.project_id ? await one<{ starts_at: Date | null; ends_at: Date | null }>(client,
          `SELECT p.starts_at, p.ends_at FROM projects.projects p WHERE p.id=$1 AND p.status <> 'cancelled'
             AND EXISTS (SELECT 1 FROM projects.reservations r WHERE r.project_id=p.id AND $2=ANY(r.resolved_unit_ids))`,
          [unit.currentProjectId, unit.id]) : null;
        if (!holder?.starts_at || !holder.ends_at) return row;
        if (holder.starts_at < row.ends_at && holder.ends_at > row.starts_at) continue;
      } else if (unit.status !== "in_stock" || unit.currentProjectId) return row;
      free.push(unit);
    }
    const warehouseId = free[0]?.warehouseId;
    if (free.length !== need || !warehouseId || free.some(unit => unit.warehouseId !== warehouseId)) return row;
    return (await one<ReservationRow>(client,
      `UPDATE projects.reservations SET resolved_unit_ids=resolved_unit_ids || $2::uuid[] WHERE id=$1 RETURNING *`,
      [row.id, free.map(unit => unit.id)]))!;
  }

  async function computeReservationAvailability(modelId: ID, from: ISODateTime, to: ISODateTime, sql: Sql = db): Promise<Projects.ReservationAvailabilityDTO> {
    assertRange(from, to);
    const model = await one<{ tracking_mode: "serial" | "quantity" | "cable" }>(
      sql,
      `SELECT t.tracking_mode
       FROM equipment.models m
       JOIN equipment.types t ON t.id=m.type_id
       WHERE m.id=$1`,
      [modelId]
    );
    if (!model) throw NotFound("model", modelId);
    const totalRow = model.tracking_mode === "quantity" || model.tracking_mode === "cable"
      ? await one<{ total: string }>(
          sql,
          `SELECT COALESCE(SUM(total_qty),0)::text AS total FROM equipment.model_stock WHERE model_id=$1`,
          [modelId]
        )
      : await one<{ total: string }>(
          sql,
          `SELECT COUNT(*)::text AS total
           FROM equipment.units
           WHERE model_id=$1 AND archived_at IS NULL
             AND status IN ('in_stock','reserved','on_project')`,
          [modelId]
        );
    const bookingRows = await query<{ starts_at: Date; ends_at: Date; qty: number }>(
      sql,
      `SELECT r.starts_at, r.ends_at, r.qty
       FROM projects.reservations r
       JOIN projects.projects p ON p.id=r.project_id
       WHERE r.model_id=$1 AND r.starts_at < $3 AND r.ends_at > $2
         AND p.status <> 'cancelled'`,
      [modelId, from, to]
    );
    const total = Number(totalRow?.total ?? 0);
    const booked = peakBookedQuantity(bookingRows);
    const shortage = Math.max(0, booked - total);
    const plannedAvailable = Math.max(0, total - booked);
    let availableNow: number;
    if (model.tracking_mode === "serial") {
      const nowRow = await one<{ available: string }>(sql, `SELECT COUNT(*)::text AS available FROM equipment.units WHERE model_id=$1 AND archived_at IS NULL AND status='in_stock'`, [modelId]);
      availableNow = Number(nowRow?.available ?? 0);
    } else {
      const stockRow = await one<{ total: string }>(sql, `SELECT COALESCE(SUM(total_qty),0)::text AS total FROM equipment.model_stock WHERE model_id=$1`, [modelId]);
      const movedRow = await one<{ out: string }>(sql, `SELECT COALESCE(SUM(CASE WHEN action IN ('issued','sent_to_repair','sent_to_contractor') THEN qty WHEN action IN ('returned','return_incomplete','back_from_repair','back_from_contractor') THEN -qty ELSE 0 END),0)::text AS out FROM equipment.journal WHERE model_id=$1 AND qty IS NOT NULL`, [modelId]);
      availableNow = Math.max(0, Number(stockRow?.total ?? 0) - Math.max(0, Number(movedRow?.out ?? 0)));
    }
    const guaranteedFree = Math.min(plannedAvailable, availableNow);
    const reason = availableNow < plannedAvailable ? `сейчас свободно: ${availableNow}, планово на период: ${plannedAvailable}` : null;
    return { modelId, startsAt: from, endsAt: to, total, booked, free: plannedAvailable, shortage, availableNow, plannedAvailable, guaranteedFree, reason };
  }

  async function syncReservationAvailabilityProblems(modelId: ID, from: ISODateTime, to: ISODateTime) {
    const reservations = await query<ReservationRow & { project_status: Projects.ProjectStatus }>(
      db,
      `SELECT r.*, p.status AS project_status FROM projects.reservations r
       JOIN projects.projects p ON p.id=r.project_id
       WHERE r.model_id=$1 AND r.starts_at < $3 AND r.ends_at > $2
       ORDER BY r.starts_at`,
      [modelId, from, to]
    );
    for (const reservation of reservations) {
      if (!reservation.starts_at || !reservation.ends_at) continue;
      const availability = await computeReservationAvailability(modelId, reservation.starts_at.toISOString(), reservation.ends_at.toISOString());
      const existing = await one<ProblemRow>(
        db,
        `SELECT * FROM projects.problems
         WHERE kind='reservation_conflict' AND refs->>'reservationId'=$1 AND resolved=false
         LIMIT 1`,
        [reservation.id]
      );
      if (reservation.project_status !== "cancelled" && availability.shortage > 0) {
        const detail = `Одновременно забронировано до ${availability.booked} из ${availability.total}: не хватает ${availability.shortage}`;
        if (existing) {
          await query(
            db,
            `UPDATE projects.problems SET severity='warning', title=$2, detail=$3, refs=$4 WHERE id=$1`,
            [
              existing.id,
              "Дефицит оборудования",
              detail,
              JSON.stringify({ reservationId: reservation.id, projectId: reservation.project_id, modelId }),
            ]
          );
        } else {
          await query(
            db,
            `INSERT INTO projects.problems (kind, severity, title, detail, refs)
             VALUES ('reservation_conflict','warning',$1,$2,$3)`,
            [
              "Дефицит оборудования",
              detail,
              JSON.stringify({ reservationId: reservation.id, projectId: reservation.project_id, modelId }),
            ]
          );
        }
      } else if (existing) {
        await query(db, `UPDATE projects.problems SET resolved=true, resolved_at=now() WHERE id=$1`, [existing.id]);
      }
    }
  }

  async function syncAllReservationAvailabilityProblems() {
    const reservations = await query<ReservationRow>(
      db,
      `SELECT * FROM projects.reservations WHERE starts_at IS NOT NULL AND ends_at IS NOT NULL ORDER BY starts_at`
    );
    const seen = new Set<string>();
    for (const reservation of reservations) {
      if (!reservation.starts_at || !reservation.ends_at) continue;
      const key = `${reservation.model_id}:${reservation.starts_at.toISOString()}:${reservation.ends_at.toISOString()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      await syncReservationAvailabilityProblems(
        reservation.model_id,
        reservation.starts_at.toISOString(),
        reservation.ends_at.toISOString()
      );
    }
  }

  async function contractorOrderDTO(row: ContractorOrderRow, client: Sql = db): Promise<Projects.ContractorOrderDTO> {
    const [lines, item] = await Promise.all([
      query<ContractorOrderLineRow>(client, `SELECT * FROM projects.contractor_order_lines WHERE order_id=$1 ORDER BY name`, [row.id]),
      one<{id:string}>(client, `SELECT id FROM projects.contractor_items WHERE order_id=$1`, [row.id]),
    ]);
    return {
      id:row.id, projectId:row.project_id, contractorId:row.contractor_id, warehouseId:row.warehouse_id,
      contractorItemId:item?.id ?? "", name:row.name, fulfillmentMode:row.fulfillment_mode,
      supplierPriceEUR:Number(row.supplier_price_eur), clientPriceEUR:Number(row.client_price_eur),
      deliveryAt:row.delivery_at?.toISOString()??null, pickupAt:row.pickup_at?.toISOString()??null, booked:row.booked,
      receiptCompletedAt:row.receipt_completed_at?.toISOString()??null, returnCompletedAt:row.return_completed_at?.toISOString()??null,
      deliveryTimingId:row.delivery_timing_id, pickupTimingId:row.pickup_timing_id,
      lines:lines.map(contractorOrderLineDTO), createdAt:row.created_at.toISOString(),
    };
  }

  async function loadChecklist(projectId: ID): Promise<ProjectChecklistRow[]> {
    return query<ProjectChecklistRow>(
      db,
      `SELECT * FROM projects.project_checklist WHERE project_id=$1
       ORDER BY
         CASE group_key
           WHEN 'prep' THEN 0
           WHEN 'pickup' THEN 1
           WHEN 'delivery' THEN 2
           WHEN 'mount' THEN 3
           WHEN 'show' THEN 4
           WHEN 'dismantle' THEN 5
           ELSE 6
         END,
         created_at`,
      [projectId]
    );
  }

  async function roleFilled(client: Sql, roleId: ID, exceptAssignmentId?: ID): Promise<boolean> {
    const role = await one<ProjectRoleRow>(client, `SELECT * FROM projects.project_roles WHERE id=$1`, [roleId]);
    if (!role) return false;
    const filled = await one<{ count: string }>(
      client,
      `SELECT COUNT(*)::text AS count FROM projects.assignments
       WHERE role_id=$1 AND status IN ('added','accepted') AND ($2::uuid IS NULL OR id <> $2::uuid)`,
      [roleId, exceptAssignmentId ?? null]
    );
    return Number(filled?.count ?? 0) >= role.required_count;
  }

  async function cancelOverflowInvites(client: Sql, roleId: ID, exceptAssignmentId?: ID): Promise<AssignmentRow[]> {
    if (!(await roleFilled(client, roleId))) return [];
    return query<AssignmentRow>(
      client,
      `UPDATE projects.assignments
       SET status='cancelled', responded_at=now()
       WHERE role_id=$1
         AND status='invited'
         AND ($2::uuid IS NULL OR id <> $2::uuid)
       RETURNING *`,
      [roleId, exceptAssignmentId ?? null]
    );
  }

  async function publishCancelled(rows: AssignmentRow[], reason: Projects.InviteCancelledEvent["reason"]) {
    for (const row of rows) {
      await bus.publish({
        type: "project.invite.cancelled",
        projectId: row.project_id,
        userId: row.user_id,
        assignmentId: row.id,
        reason,
        roleNote: row.role_note,
        telegramChatId: row.telegram_chat_id,
        telegramMessageId: row.telegram_message_id,
        at: new Date().toISOString(),
      });
    }
  }

  /** Called after deleting an active assignment, while holding the same
   * project lock used by addAssignment/respondToInvite. Direct timing
   * assignees are independent of individual role rows: only the last real
   * assignment leaving the project should clear them. */
  async function classifyUnassignment(client: Sql, row: AssignmentRow): Promise<Projects.ProjectUnassignedEvent> {
    const candidates = await query<Pick<AssignmentRow, "role_id" | "role_note" | "status">>(
      client,
      "SELECT role_id, role_note, status FROM projects.assignments WHERE project_id=$1 AND user_id=$2 AND status IN ('added','accepted','invited')",
      [row.project_id, row.user_id]
    );
    const remaining = candidates.filter(other => other.status === "added" || other.status === "accepted");
    if (remaining.length === 0) {
      await query(
        client,
        "DELETE FROM projects.timing_assignees WHERE user_id=$1 AND timing_id IN (SELECT id FROM projects.timings WHERE project_id=$2)",
        [row.user_id, row.project_id]
      );
    }
    const sameRole = remaining.some(other => other.role_id === row.role_id && (row.role_id !== null || other.role_note === row.role_note));
    return {
      type: "project.unassigned",
      projectId: row.project_id,
      userId: row.user_id,
      assignmentId: row.id,
      roleNote: row.role_note,
      removalScope: remaining.length === 0 ? "project" : sameRole ? "none" : "role",
      hasPendingInvites: candidates.some(other => other.status === "invited"),
      at: new Date().toISOString(),
    };
  }

  // Imported commercial intent is immutable. Physical handling, supplier logistics and cost adjustments remain available.
  async function hasConvertedReservation(sql: Sql, reservationId: string) {
    return !!await one(sql, "SELECT 1 FROM projects.requested_equipment WHERE converted_reservation_id=$1", [reservationId]);
  }
  async function hasConvertedProject(sql: Sql, projectId: string) {
    return !!await one(sql, "SELECT 1 FROM projects.requested_equipment WHERE project_id=$1 AND review_status='converted' LIMIT 1", [projectId]);
  }
  const siteAmendmentRequired = () => Conflict("Состав или даты принятой заявки с сайта нельзя изменить без отдельного пересогласования. Исходный расчёт сохранён.");
  async function insertContractorOrderRows(client: Sql, input: Projects.CreateContractorOrderInput, catalogItems: { id: string; note: string | null }[]) {
        const row=await one<ContractorOrderRow>(client,`INSERT INTO projects.contractor_orders (project_id,contractor_id,warehouse_id,name,fulfillment_mode,supplier_price_eur,client_price_eur,delivery_at,pickup_at,booked) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,[input.projectId,input.contractorId,input.warehouseId??null,input.name.trim(),input.fulfillmentMode,input.supplierPriceEUR,input.clientPriceEUR,input.deliveryAt??null,input.pickupAt??null,input.booked??false]);
        let deliveryTimingId:string|null=null,pickupTimingId:string|null=null;
        if (input.fulfillmentMode === "contractor_delivery") {
          const deliveryEnd=new Date(Date.parse(input.deliveryAt!)+30*60_000).toISOString();
          const pickupEnd=new Date(Date.parse(input.pickupAt!)+30*60_000).toISOString();
          deliveryTimingId=(await one<{id:string}>(client,`INSERT INTO projects.timings (project_id,title,starts_at,ends_at) VALUES ($1,$2,$3,$4) RETURNING id`,[input.projectId,`Доставка подрядчика: ${input.name.trim()}`,input.deliveryAt,deliveryEnd]))!.id;
          pickupTimingId=(await one<{id:string}>(client,`INSERT INTO projects.timings (project_id,title,starts_at,ends_at) VALUES ($1,$2,$3,$4) RETURNING id`,[input.projectId,`Забор подрядчиком: ${input.name.trim()}`,input.pickupAt,pickupEnd]))!.id;
          await query(client,`UPDATE projects.contractor_orders SET delivery_timing_id=$2,pickup_timing_id=$3 WHERE id=$1`,[row!.id,deliveryTimingId,pickupTimingId]);
        }
        const totalQty=input.lines.reduce((sum,line)=>sum+line.qty,0);
        await query(client,`INSERT INTO projects.contractor_items (project_id,contractor_id,kind,pricing_mode,name,qty,price_eur,cost_eur,note,booked,order_id,paid_at) VALUES ($1,$2,'equipment','flat_total',$3,$4,$5,$6,$7,$8,$9,CASE WHEN $6::numeric=0 THEN now() ELSE NULL END)`,[input.projectId,input.contractorId,input.name.trim(),totalQty,input.clientPriceEUR/totalQty,input.supplierPriceEUR/totalQty,null,input.booked??false,row!.id]);
        for (const line of input.lines) {
          const catalogItem=catalogItems.find(item=>item.id===line.catalogItemId)!;
          await query(client,`INSERT INTO projects.contractor_order_lines (order_id,catalog_item_id,name,note,qty) VALUES ($1,$2,$3,$4,$5)`,[row!.id,line.catalogItemId,line.name.trim(),catalogItem.note,line.qty]);
        }
        return one<ContractorOrderRow>(client,`SELECT * FROM projects.contractor_orders WHERE id=$1`,[row!.id]);
  }

  const service: Projects.ProjectsService = {
    async refreshProjectNames() {
      const rows = await query<ProjectRow>(db, `SELECT * FROM projects.projects`);
      for (const row of rows) {
        const client = await one<ClientRow>(db, `SELECT * FROM projects.clients WHERE id=$1`, [row.client_id]);
        const name = await renderedProjectName(row.base_name ?? row.name, titleClientName(client, !!row.source_import_id), row.venue_id, row.starts_at?.toISOString() ?? null, row.ends_at?.toISOString() ?? null);
        await query(db, `UPDATE projects.projects SET name=$2 WHERE id=$1`, [row.id, name]);
      }
    },
    // ── Clients ──
    ...createSiteAccess(db),
    async createClient(input) {
      const row = await one<ClientRow>(
        db,
        `INSERT INTO projects.clients (name, contacts) VALUES ($1,$2) RETURNING *`,
        [input.name, input.contacts ?? null]
      );
      return clientDTO(row!);
    },

    // ── Projects ──
    async listProjects(filter) {
      await activateDueProjects();
      const recurring = await query<{ id: string }>(db, `SELECT id FROM projects.project_series WHERE active=true`);
      for (const item of recurring) await this.generateProjectSeries(item.id);
      const rows = filter?.status
        ? await query<ProjectRow>(db, `SELECT * FROM projects.projects WHERE status=$1 ORDER BY starts_at`, [filter.status])
        : await query<ProjectRow>(db, `SELECT * FROM projects.projects ORDER BY starts_at`);
      return rows.map(projectDTO);
    },
    async listProjectsReadOnly(userId) {
      const rows = userId
        ? await query<ProjectRow>(db, `SELECT p.* FROM projects.projects p WHERE EXISTS (SELECT 1 FROM projects.assignments a WHERE a.project_id=p.id AND a.user_id=$1 AND a.status IN ('added','accepted')) ORDER BY p.starts_at`, [userId])
        : await query<ProjectRow>(db, `SELECT * FROM projects.projects ORDER BY starts_at`);
      return rows.map(projectDTO);
    },
    async listProjectsPageReadOnly(filter) {
      const params: unknown[] = [];
      const conditions: string[] = [];
      const add = (sql: (n: number) => string, value: unknown) => { params.push(value); conditions.push(sql(params.length)); };
      if (filter.userId) add(n => `EXISTS (SELECT 1 FROM projects.assignments a WHERE a.project_id=p.id AND a.user_id=$${n} AND a.status IN ('added','accepted'))`, filter.userId);
      if (filter.viewer && visibleSiteProjectSql(filter.viewer, "")) add(n => visibleSiteProjectSql(filter.viewer!, `$${n}`)!, filter.viewer.userId);
      if (filter.status) add(n => `p.status=$${n}`, filter.status);
      if (filter.statuses?.length) add(n => `p.status=ANY($${n}::text[])`, filter.statuses);
      if (filter.from) add(n => `p.ends_at >= $${n}::timestamptz`, filter.from);
      if (filter.to) add(n => `p.starts_at < $${n}::timestamptz`, filter.to);
      if (filter.q) {
        params.push(filter.q);
        const searchIndex = params.length;
        params.push(filter.venueIds ?? []);
        conditions.push(`(p.name ILIKE '%' || $${searchIndex} || '%' OR EXISTS (SELECT 1 FROM projects.clients c WHERE c.id=p.client_id AND (${filter.viewer?.siteOrders ? "TRUE" : "NOT c.site_origin"}) AND c.name ILIKE '%' || $${searchIndex} || '%') OR p.venue_id=ANY($${params.length}::uuid[]) OR to_char(p.starts_at AT TIME ZONE 'Europe/Belgrade', 'DD.MM.YYYY') ILIKE '%' || $${searchIndex} || '%' OR to_char(p.ends_at AT TIME ZONE 'Europe/Belgrade', 'DD.MM.YYYY') ILIKE '%' || $${searchIndex} || '%' OR to_char(p.starts_at AT TIME ZONE 'Europe/Belgrade', 'YYYY-MM-DD') ILIKE '%' || $${searchIndex} || '%' OR to_char(p.ends_at AT TIME ZONE 'Europe/Belgrade', 'YYYY-MM-DD') ILIKE '%' || $${searchIndex} || '%')`);
      }
      const base = conditions.length ? conditions.join(" AND ") : "TRUE";
      const total = await one<{ count: string }>(db, `SELECT count(*)::text AS count FROM projects.projects p WHERE ${base}`, params);
      // Keep creation order for callers outside the project list.
      const asc = filter.sort === "dateAsc" || filter.sort === "nameAsc";
      const direction = asc ? "ASC" : "DESC";
      const key = !filter.sort ? "created_at"
        : filter.sort.startsWith("name") ? 'lower(name COLLATE "ru-x-icu")'
        : `coalesce(starts_at, '${asc ? "infinity" : "-infinity"}'::timestamptz)`;
      if (filter.cursor) {
        const cursor = await one<{ id: string }>(db, `SELECT p.id FROM projects.projects p WHERE p.id=$${params.length + 1} AND ${base}`, [...params, filter.cursor]);
        if (!cursor) throw BadRequest("неверный курсор");
        add(n => `(${key},p.id) ${asc ? ">" : "<"} (SELECT ${key},id FROM projects.projects WHERE id=$${n})`, filter.cursor);
      }
      params.push(filter.limit + 1);
      const rows = await query<ProjectRow>(db, `SELECT p.* FROM projects.projects p WHERE ${conditions.length ? conditions.join(" AND ") : "TRUE"} ORDER BY ${key} ${direction},p.id ${direction} LIMIT $${params.length}`, params);
      const items = rows.slice(0, filter.limit).map(projectDTO);
      return { items, nextCursor: rows.length > filter.limit ? items.at(-1)?.id ?? null : null, total: Number(total?.count ?? 0) };
    },
    async getAvailabilityProjectContext(id, userId) {
      return one<{ status: Projects.ProjectStatus; assigned: boolean; name: string }>(db,
        `SELECT p.status, p.name, EXISTS (SELECT 1 FROM projects.assignments a WHERE a.project_id=p.id AND a.user_id=$2 AND a.status IN ('added','accepted')) AS assigned FROM projects.projects p WHERE p.id=$1`,
        [id, userId]);
    },
    async getProjectReadOnly(id, userId) {
      const row = userId
        ? await one<ProjectRow>(db, `SELECT p.* FROM projects.projects p WHERE p.id=$1 AND EXISTS (SELECT 1 FROM projects.assignments a WHERE a.project_id=p.id AND a.user_id=$2 AND a.status IN ('added','accepted'))`, [id, userId])
        : await one<ProjectRow>(db, `SELECT * FROM projects.projects WHERE id=$1`, [id]);
      return row ? projectDTO(row) : null;
    },
    async getProject(id) {
      await activateDueProjects();
      const row = await one<ProjectRow>(db, `SELECT * FROM projects.projects WHERE id=$1`, [id]);
      return row ? projectDTO(row) : null;
    },
    async createProject(input) {
      const startsAt = input.startsAt ?? null;
      const endsAt = input.endsAt ?? null;
      assertRange(startsAt, endsAt);
      const client = await one<ClientRow>(db, `SELECT * FROM projects.clients WHERE id=$1`, [input.clientId]);
      if (!client) throw NotFound("client", input.clientId);
      const baseName = input.name.trim();
      const name = await renderedProjectName(baseName, titleClientName(client), input.venueId ?? null, startsAt, endsAt);
      const row = await one<ProjectRow>(
        db,
        `INSERT INTO projects.projects (name, base_name, client_id, venue_id, starts_at, ends_at, rental_days, dress_code_option_id, dress_code_label, dress_code_uniform, finance_tracked, service_mode, dry_rental, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
        [name, baseName, input.clientId, input.venueId ?? null, startsAt, endsAt, input.rentalDays ?? projectRentalDays(startsAt, endsAt), input.dressCodeOptionId ?? null, input.dressCodeLabel ?? null, input.dressCodeUniform ?? false, input.financeTracked ?? true, input.serviceMode ?? (input.dryRental ? "dry_rental_pickup" : "full_service"), (input.serviceMode ?? (input.dryRental ? "dry_rental_pickup" : "full_service")) !== "full_service", input.note?.trim() || null]
      );
      return projectDTO(row!);
    },
    async importSiteDraft(input) {
      assertRange(input.startsAt, input.endsAt);
      return importSiteDraft(input, await renderedProjectName(siteDraftName(input.sourceImportId), titleClientName(null, true), null, input.startsAt, input.endsAt));
    },
    async duplicateProject(id, input) {
      assertRange(input.startsAt, input.endsAt);
      const source = await one<ProjectRow>(db, `SELECT * FROM projects.projects WHERE id=$1`, [id]);
      if (!source) throw NotFound("project", id);
      const sourceClient = await one<ClientRow>(db, `SELECT * FROM projects.clients WHERE id=$1`, [source.client_id]);
      const baseName = input.name.trim();
      const name = await renderedProjectName(baseName, titleClientName(sourceClient, !!source.source_import_id), source.venue_id, input.startsAt, input.endsAt);
      let created: ProjectRow | null = null;
      const sourceRefMap: Record<string, string> = {};
      await tx(async (client) => {
        created = await one<ProjectRow>(client,
          `INSERT INTO projects.projects (name, base_name, client_id, venue_id, starts_at, ends_at, rental_days, dress_code_option_id, dress_code_label, dress_code_uniform, finance_tracked, service_mode, dry_rental, note)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,true,$10,$11,$12,$13) RETURNING *`,
          [name, baseName, source.client_id, source.venue_id, input.startsAt, input.endsAt, source.rental_days ?? projectRentalDays(input.startsAt, input.endsAt), source.dress_code_option_id, source.dress_code_label, source.dress_code_uniform, source.service_mode ?? (source.dry_rental ? "dry_rental_pickup" : "full_service"), source.dry_rental, source.note]
        );
        const newId = created!.id;
        const sourceRoles = await query<ProjectRoleRow>(client, `SELECT * FROM projects.project_roles WHERE project_id=$1 ORDER BY created_at`, [id]);
        const shiftRoleDate = (value: Date | null) => {
          if (!value || !source.starts_at) return value;
          return new Date(new Date(input.startsAt).getTime() + value.getTime() - source.starts_at.getTime());
        };
        for (const role of sourceRoles) {
          const inserted = await one<{ id: string }>(client,
            `INSERT INTO projects.project_roles (project_id, title, comment, required_count, rate_eur, starts_at, ends_at, dress_code_enabled)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
            [newId, role.title, role.comment, role.required_count, role.rate_eur, shiftRoleDate(role.starts_at), shiftRoleDate(role.ends_at), role.dress_code_enabled]
          );
          sourceRefMap[role.id] = inserted!.id;
        }
        const kitRefMap: Record<string,string>={};
        const sourceKits=await query<KitReservationRow>(client,`SELECT * FROM projects.kit_reservations WHERE project_id=$1 ORDER BY created_at`,[id]);
        for(const kit of sourceKits){
          const inserted=await one<{id:string}>(client,`INSERT INTO projects.kit_reservations (project_id,kit_id,kit_name,kit_description,pricing_mode,daily_price_eur,qty,is_reserve,starts_at,ends_at,components) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,[newId,kit.kit_id,kit.kit_name,kit.kit_description,kit.pricing_mode,kit.daily_price_eur,kit.qty,kit.is_reserve,input.startsAt,input.endsAt,JSON.stringify(kit.components)]);
          kitRefMap[kit.id]=inserted!.id; sourceRefMap[kit.id]=inserted!.id;
        }
        const sourceReservations = await query<ReservationRow>(client, `SELECT * FROM projects.reservations WHERE project_id=$1 ORDER BY created_at`, [id]);
        for (const reservation of sourceReservations) {
          const inserted = await one<{ id: string }>(client,
            `INSERT INTO projects.reservations (project_id, model_id, qty, is_reserve, starts_at, ends_at, resolved_unit_ids,kit_reservation_id)
             VALUES ($1,$2,$3,$4,$5,$6,'{}',$7) RETURNING id`,
            [newId, reservation.model_id, reservation.qty, reservation.is_reserve, input.startsAt, input.endsAt,reservation.kit_reservation_id?kitRefMap[reservation.kit_reservation_id]:null]
          );
          sourceRefMap[reservation.id] = inserted!.id;
        }
        const timingMap = new Map<string, string>();
        const sourceTimings = await query<TimingRow>(client, `SELECT * FROM projects.timings WHERE project_id=$1 ORDER BY starts_at`, [id]);
        const shiftMs = source.starts_at ? Date.parse(input.startsAt) - source.starts_at.getTime() : 0;
        for (const timing of sourceTimings) {
          const inserted = await one<{ id: string }>(client,
            `INSERT INTO projects.timings (project_id, title, starts_at, ends_at) VALUES ($1,$2,$3,$4) RETURNING id`,
            [newId, timing.title, new Date(timing.starts_at.getTime() + shiftMs).toISOString(), new Date(timing.ends_at.getTime() + shiftMs).toISOString()]
          );
          timingMap.set(timing.id, inserted!.id);
        }
        const sourceTimingRoles = await query<{ timing_id: string; role_id: string }>(client,
          `SELECT tr.timing_id, tr.role_id
           FROM projects.timing_roles tr
           JOIN projects.timings t ON t.id=tr.timing_id
           WHERE t.project_id=$1`, [id]);
        for (const link of sourceTimingRoles) {
          const timingId = timingMap.get(link.timing_id);
          const roleId = sourceRefMap[link.role_id];
          if (timingId && roleId) await query(client,
            `INSERT INTO projects.timing_roles (timing_id, role_id) VALUES ($1,$2)`, [timingId, roleId]);
        }
        const sourceTasks = await query<ProjectTaskRow>(client, `SELECT * FROM projects.project_tasks WHERE project_id=$1 ORDER BY created_at`, [id]);
        for (const task of sourceTasks) {
          await query(client,
            `INSERT INTO projects.project_tasks (project_id, title, status, assignee_id, timing_id)
             VALUES ($1,$2,'todo',NULL,$3)`,
            [newId, task.title, task.timing_id ? timingMap.get(task.timing_id) ?? null : null]
          );
        }
        const sourceReminders = await query<ProjectReminderRow>(client, `SELECT * FROM projects.project_reminders WHERE project_id=$1 ORDER BY created_at`, [id]);
        for (const reminder of sourceReminders) {
          await query(client,
            `INSERT INTO projects.project_reminders
               (project_id, timing_id, offset_minutes, recipient_mode, user_ids, title, note, sent_at, created_by_user_id)
             VALUES ($1,$2,$3,$4,'{}',$5,$6,NULL,NULL)`,
            [newId, reminder.timing_id ? timingMap.get(reminder.timing_id) ?? null : null, reminder.offset_minutes, reminder.recipient_mode, reminder.title, reminder.note]
          );
        }
        await query(client,
          `INSERT INTO projects.project_checklist (project_id, group_key, title)
           SELECT $2, group_key, title FROM projects.project_checklist WHERE project_id=$1`, [id, newId]);
        const sourceContractors = await query<ContractorItemRow>(client, `SELECT * FROM projects.contractor_items WHERE project_id=$1 ORDER BY created_at`, [id]);
        for (const item of sourceContractors) {
          const inserted = await one<{ id: string }>(client,
            `INSERT INTO projects.contractor_items
               (project_id, contractor_id, kind, pricing_mode, name, qty, price_eur, cost_eur, note, booked, returned_at, paid_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,false,NULL,NULL) RETURNING id`,
            [newId, item.contractor_id, item.kind, item.pricing_mode, item.name, item.qty, item.price_eur, item.cost_eur, item.note]
          );
          sourceRefMap[item.id] = inserted!.id;
        }
      });
      await bus.publish({ type: "project.duplicated", sourceProjectId: id, projectId: created!.id, sourceRefMap, at: new Date().toISOString() });
      return projectDTO(created!);
    },
    async createProjectSeries(projectId, input) {
      assertSeriesSchedule(input.schedule);
      const project = await this.getProject(projectId);
      if (!project) throw NotFound("project", projectId);
      if (!project.startsAt || !project.endsAt) throw BadRequest("для регулярного проекта укажите начало и окончание");
      if (project.seriesId) throw Conflict("проект уже входит в серию");
      const create = async (sql: Sql) => {
        if (project.sourceImportId) {
          const locked = await one<{ series_id: string | null }>(sql, "SELECT series_id FROM projects.projects WHERE id=$1 FOR UPDATE", [projectId]);
          if (!locked || locked.series_id || await hasConvertedProject(sql, projectId)) throw siteAmendmentRequired();
        }
      const row = await one<ProjectSeriesRow>(sql,
        `INSERT INTO projects.project_series
           (name, template_project_id, frequency, interval_count, weekdays, end_mode, until_at, occurrence_count, time_zone)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [input.name?.trim() || project.name, projectId, input.schedule.frequency, input.schedule.interval,
          input.schedule.weekdays, input.schedule.endMode, input.schedule.until, input.schedule.occurrenceCount, input.schedule.timeZone]
      );
      await query(sql,
        `UPDATE projects.projects SET series_id=$2, series_occurrence_key=$3, series_template_version=1, series_baseline=$4 WHERE id=$1`,
        [projectId, row!.id, occurrenceKey(new Date(project.startsAt!)), JSON.stringify(projectBaseline({ ...project, seriesId: row!.id }))]
      );
        return row;
      };
      const row = project.sourceImportId ? await tx(create) : await create(db);
      await this.generateProjectSeries(row!.id, input.generateThrough);
      return projectSeriesDTO(row!);
    },
    async getProjectSeries(id) {
      const row = await one<ProjectSeriesRow>(db, `SELECT * FROM projects.project_series WHERE id=$1`, [id]);
      return row ? projectSeriesDTO(row) : null;
    },
    async updateProjectSeries(id, input) {
      const current = await one<ProjectSeriesRow>(db, `SELECT * FROM projects.project_series WHERE id=$1`, [id]);
      if (!current) throw NotFound("project series", id);
      const schedule = input.schedule ?? projectSeriesDTO(current).schedule;
      assertSeriesSchedule(schedule);
      const row = await one<ProjectSeriesRow>(db,
        `UPDATE projects.project_series SET
           name=COALESCE($2,name), frequency=$3, interval_count=$4, weekdays=$5, end_mode=$6,
           until_at=$7, occurrence_count=$8, time_zone=$9, active=COALESCE($10,active),
           template_version=template_version+1, updated_at=now()
         WHERE id=$1 RETURNING *`,
        [id, input.name?.trim() || null, schedule.frequency, schedule.interval, schedule.weekdays,
          schedule.endMode, schedule.until, schedule.occurrenceCount, schedule.timeZone, input.active ?? null]
      );
      return projectSeriesDTO(row!);
    },
    async listProjectSeriesOccurrences(id) {
      const rows = await query<ProjectRow>(db, `SELECT * FROM projects.projects WHERE series_id=$1 ORDER BY starts_at, created_at`, [id]);
      return rows.map(projectDTO);
    },
    async generateProjectSeries(id, through) {
      const series = await one<ProjectSeriesRow>(db, `SELECT * FROM projects.project_series WHERE id=$1`, [id]);
      if (!series) throw NotFound("project series", id);
      if (!series.active) return this.listProjectSeriesOccurrences(id);
      const template = await this.getProject(series.template_project_id);
      if (!template?.startsAt || !template.endsAt) throw BadRequest("у шаблона серии нет периода");
      const horizon = new Date(through ?? Date.now() + 12 * 7 * 86_400_000);
      const duration = Date.parse(template.endsAt) - Date.parse(template.startsAt);
      const existing = await this.listProjectSeriesOccurrences(id);
      const keys = new Set(existing.map((project) => project.seriesOccurrenceKey).filter(Boolean));
      let cursor = new Date(template.startsAt);
      let ordinal = 1;
      while (cursor <= horizon && ordinal <= 500) {
        if (series.end_mode === "until" && series.until_at && cursor > series.until_at) break;
        if (series.end_mode === "count" && series.occurrence_count && ordinal > series.occurrence_count) break;
        const key = occurrenceKey(cursor);
        if (!keys.has(key)) {
          const copy = await this.duplicateProject(series.template_project_id, {
            name: `${series.name} · ${new Intl.DateTimeFormat("ru-RU", { timeZone: series.time_zone, day: "numeric", month: "long" }).format(cursor)}`,
            startsAt: cursor.toISOString(),
            endsAt: new Date(cursor.getTime() + duration).toISOString(),
          });
          const attached = await one<ProjectRow>(db,
            `UPDATE projects.projects SET series_id=$2, series_occurrence_key=$3,
               series_template_version=$4, series_baseline=$5 WHERE id=$1 RETURNING *`,
            [copy.id, id, key, series.template_version, JSON.stringify(projectBaseline({ ...copy, seriesId: id, seriesOccurrenceKey: key }))]
          );
          existing.push(projectDTO(attached!));
          keys.add(key);
        }
        cursor = nextSeriesStart(cursor, series);
        ordinal += 1;
      }
      return existing.sort((a, b) => (a.startsAt ?? "").localeCompare(b.startsAt ?? ""));
    },
    async previewProjectSeriesChange(id, input) {
      const series = await this.getProjectSeries(id);
      if (!series) throw NotFound("project series", id);
      const source = await this.getProject(input.sourceProjectId);
      if (!source || source.seriesId !== id) throw BadRequest("исходный проект не входит в эту серию");
      const rows = await query<ProjectRow>(db,
        input.scope === "all"
          ? `SELECT * FROM projects.projects WHERE series_id=$1 ORDER BY starts_at`
          : `SELECT * FROM projects.projects WHERE series_id=$1 AND starts_at >= $2 ORDER BY starts_at`,
        [id, source.startsAt]
      );
      const sourceRow = rows.find((row) => row.id === source.id) ?? await one<ProjectRow>(db, `SELECT * FROM projects.projects WHERE id=$1`, [source.id]);
      const sourceBaseline = sourceRow?.series_baseline ?? projectBaseline(source);
      const dateDelta = input.projectPatch.startsAt && source.startsAt ? Date.parse(input.projectPatch.startsAt) - Date.parse(source.startsAt) : null;
      const endDelta = input.projectPatch.endsAt && source.endsAt ? Date.parse(input.projectPatch.endsAt) - Date.parse(source.endsAt) : dateDelta;
      const projects: Projects.ProjectSeriesProjectChangeDTO[] = rows.map((row) => {
        const project = projectDTO(row);
        const baseline = row.series_baseline ?? projectBaseline(project);
        const automaticFields: (keyof Projects.UpdateProjectInput)[] = [];
        const conflicts: Projects.ProjectSeriesFieldConflictDTO[] = [];
        for (const field of seriesProjectFields) {
          if (!(field in input.projectPatch)) continue;
          const seriesValue = field === "startsAt" && dateDelta !== null && baseline.startsAt
            ? new Date(Date.parse(String(baseline.startsAt)) + dateDelta).toISOString()
            : field === "endsAt" && endDelta !== null && baseline.endsAt
              ? new Date(Date.parse(String(baseline.endsAt)) + endDelta).toISOString()
              : input.projectPatch[field];
          const baselineValue = baseline[field];
          const localValue = project[field];
          if (Object.is(localValue, baselineValue) || Object.is(localValue, seriesValue)) automaticFields.push(field);
          else conflicts.push({ field, baselineValue, localValue, seriesValue });
        }
        const protectedReasons = project.status === "in_progress" || project.status === "completed"
          ? ["Проект уже начат или завершён; операционные и финансовые факты не изменяются"] : [];
        return { projectId: project.id, projectName: project.name, startsAt: project.startsAt, automaticFields, conflicts, protectedReasons, expectedValues: projectBaseline(project) };
      });
      const preview: Omit<Projects.ProjectSeriesChangePreviewDTO, "changeSetId" | "createdAt"> = {
        seriesId: id, sourceProjectId: source.id, scope: input.scope, projects,
      };
      const saved = await one<{ id: string; created_at: Date }>(db,
        `INSERT INTO projects.series_change_sets (series_id, source_project_id, scope, project_patch, preview)
         VALUES ($1,$2,$3,$4,$5) RETURNING id, created_at`,
        [id, source.id, input.scope, JSON.stringify(input.projectPatch), JSON.stringify(preview)]
      );
      return { ...preview, changeSetId: saved!.id, createdAt: saved!.created_at.toISOString() };
    },
    async applyProjectSeriesChange(id, input) {
      const change = await one<{ id: string; series_id: string; project_patch: Projects.UpdateProjectInput; preview: Projects.ProjectSeriesChangePreviewDTO; status: string }>(db,
        `SELECT * FROM projects.series_change_sets WHERE id=$1 AND series_id=$2`, [input.changeSetId, id]);
      if (!change) throw NotFound("series change set", input.changeSetId);
      if (change.status === "applied") return this.listProjectSeriesOccurrences(id);
      const source = await this.getProject(change.preview.sourceProjectId);
      if (!source) throw NotFound("project", change.preview.sourceProjectId);
      const dateDelta = change.project_patch.startsAt && source.startsAt ? Date.parse(change.project_patch.startsAt) - Date.parse(source.startsAt) : null;
      const endDelta = change.project_patch.endsAt && source.endsAt ? Date.parse(change.project_patch.endsAt) - Date.parse(source.endsAt) : dateDelta;
      for (const planned of change.preview.projects) {
        const row = await one<ProjectRow>(db, `SELECT * FROM projects.projects WHERE id=$1 AND series_id=$2`, [planned.projectId, id]);
        if (!row) continue;
        const project = projectDTO(row);
        for (const [field, expected] of Object.entries(planned.expectedValues)) {
          if (!Object.is(project[field as keyof Projects.ProjectDTO], expected)) {
            await query(db, `UPDATE projects.series_change_sets SET status='stale' WHERE id=$1`, [change.id]);
            throw Conflict("один из проектов изменился после предпросмотра; обновите предпросмотр", { projectId: project.id, field });
          }
        }
        const patch: Projects.UpdateProjectInput = {};
        const nextBaseline = { ...(row.series_baseline ?? projectBaseline(project)) };
        for (const field of seriesProjectFields) {
          if (!(field in change.project_patch)) continue;
          const value = field === "startsAt" && dateDelta !== null && nextBaseline.startsAt
            ? new Date(Date.parse(String(nextBaseline.startsAt)) + dateDelta).toISOString()
            : field === "endsAt" && endDelta !== null && nextBaseline.endsAt
              ? new Date(Date.parse(String(nextBaseline.endsAt)) + endDelta).toISOString()
              : change.project_patch[field];
          nextBaseline[field] = value;
          const isConflict = planned.conflicts.some((conflict) => conflict.field === field);
          const resolution = input.resolutions?.[`${project.id}:${field}`] ?? "keep_local";
          if (!isConflict || resolution === "use_series") (patch as Record<string, unknown>)[field] = value;
        }
        if (Object.keys(patch).length) await this.updateProject(project.id, patch);
        await query(db, `UPDATE projects.projects SET series_baseline=$2, series_template_version=series_template_version+1 WHERE id=$1`, [project.id, JSON.stringify(nextBaseline)]);
      }
      await query(db, `UPDATE projects.series_change_sets SET status='applied', applied_at=now() WHERE id=$1`, [change.id]);
      await query(db, `UPDATE projects.project_series SET template_version=template_version+1, updated_at=now() WHERE id=$1`, [id]);
      return this.listProjectSeriesOccurrences(id);
    },
    async detachProjectFromSeries(projectId) {
      const row = await one<ProjectRow>(db,
        `UPDATE projects.projects SET series_id=NULL, series_occurrence_key=NULL,
           series_template_version=NULL, series_baseline=NULL WHERE id=$1 RETURNING *`, [projectId]);
      if (!row) throw NotFound("project", projectId);
      return projectDTO(row);
    },
    async updateProject(id, input) {
      const existing = await this.getProject(id);
      if (!existing) throw NotFound("project", id);
      const startsAt = input.startsAt === undefined ? existing.startsAt : input.startsAt;
      const endsAt = input.endsAt === undefined ? existing.endsAt : input.endsAt;
      assertRange(startsAt, endsAt);
      if (input.clientId) {
        const client = await one<ClientRow>(db, `SELECT id FROM projects.clients WHERE id=$1`, [input.clientId]);
        if (!client) throw NotFound("client", input.clientId);
      }
      const clientId = input.clientId ?? existing.clientId;
      if (existing.sourceImportId && clientId !== existing.clientId) throw siteAmendmentRequired();
      const venueId = input.venueId === undefined ? existing.venueId : input.venueId;
      const client = await one<ClientRow>(db, `SELECT * FROM projects.clients WHERE id=$1`, [clientId]);
      const baseName = (input.name ?? existing.baseName).trim();
      const name = await renderedProjectName(baseName, titleClientName(client, !!existing.sourceImportId), venueId, startsAt, endsAt);
      const serviceMode = input.serviceMode ?? (input.dryRental === undefined ? existing.serviceMode : input.dryRental ? "dry_rental_pickup" : "full_service");
      const rentalDays = input.rentalDays ?? existing.rentalDays ?? 1;
      if (!Number.isInteger(rentalDays) || rentalDays < 1) throw BadRequest("период аренды должен быть положительным числом дней");
      const row = await tx(async (client) => {
        if (existing.sourceImportId) await query(client, "SELECT id FROM projects.projects WHERE id=$1 FOR UPDATE", [id]);
        if (existing.sourceImportId && await hasConvertedProject(client, id) && (startsAt !== existing.startsAt || endsAt !== existing.endsAt || rentalDays !== existing.rentalDays || clientId !== existing.clientId || serviceMode !== existing.serviceMode)) throw siteAmendmentRequired();
        const updated = await one<ProjectRow>(
          client,
          `UPDATE projects.projects SET
             name=$2, base_name=$3, client_id=$4, venue_id=$5,
             starts_at=$6, ends_at=$7, rental_days=$8, dress_code_option_id=$9,
             dress_code_label=$10, dress_code_uniform=$11,
             finance_tracked=$12, service_mode=$13, dry_rental=($13 <> 'full_service'), note=$14,
             operation_stage=CASE
               WHEN $13='dry_rental_pickup' AND operation_stage IN ('delivery','mount') THEN 'show'
               WHEN $13 IN ('dry_rental_pickup','dry_rental_delivery') AND operation_stage='mount' THEN 'show'
               WHEN $13 IN ('dry_rental_pickup','dry_rental_delivery') AND operation_stage='dismantle' THEN 'return'
               ELSE operation_stage
             END
           WHERE id=$1 RETURNING *`,
          [id, name, baseName, clientId, venueId, startsAt, endsAt, rentalDays,
            input.dressCodeOptionId === undefined ? existing.dressCodeOptionId : input.dressCodeOptionId,
            input.dressCodeLabel === undefined ? existing.dressCodeLabel : input.dressCodeLabel,
            input.dressCodeUniform === undefined ? existing.dressCodeUniform : input.dressCodeUniform,
            input.financeTracked === undefined ? existing.financeTracked : input.financeTracked,
            serviceMode,
            input.note === undefined ? existing.note : input.note?.trim() || null]
        );
        if (startsAt !== existing.startsAt || endsAt !== existing.endsAt) {
          await query(client,
            `UPDATE projects.reservations SET starts_at=$2, ends_at=$3 WHERE project_id=$1`,
            [id, startsAt, endsAt]
          );
        }
        const previousDays = existing.rentalDays;
        if (rentalDays !== previousDays) {
          const items = await query<ContractorItemRow>(client,
            `SELECT * FROM projects.contractor_items WHERE project_id=$1 AND pricing_mode='per_day' FOR UPDATE`, [id]);
          for (const item of items) await syncItem(client, item, item, previousDays);
        }
        return updated;
      });
      const updated = projectDTO(row!);
      if (startsAt !== existing.startsAt || endsAt !== existing.endsAt) {
        const affected = await query<Pick<ReservationRow, "model_id">>(db, `SELECT DISTINCT model_id FROM projects.reservations WHERE project_id=$1`, [id]);
        for (const { model_id } of affected) {
          if (existing.startsAt && existing.endsAt) await syncReservationAvailabilityProblems(model_id, existing.startsAt, existing.endsAt);
          if (startsAt && endsAt) await syncReservationAvailabilityProblems(model_id, startsAt, endsAt);
        }
        if (!startsAt || !endsAt) {
          await query(db,
            `UPDATE projects.problems SET resolved=true, resolved_at=now()
             WHERE kind='reservation_conflict' AND resolved=false
               AND refs->>'reservationId' IN (SELECT id::text FROM projects.reservations WHERE project_id=$1)`,
            [id]
          );
        }
        await bus.publish({ type: "project.schedule.updated", projectId: id, at: new Date().toISOString() });
      }
      // Only an explicit commercial-period edit invalidates generated
      // estimate snapshots. Operational schedule edits preserve the agreed
      // price, discounts, debt and approved estimate. This also handles a
      // rentalDays-only edit with no logistical date change.
      if (rentalDays !== existing.rentalDays) {
        const sources = await query<{ id: string }>(db, `
          SELECT id FROM projects.reservations WHERE project_id=$1
          UNION
          SELECT id FROM projects.kit_reservations WHERE project_id=$1
        `, [id]);
        for (const source of sources) await bus.publish({ type: "reservation.updated", reservationId: source.id, projectId: id, at: new Date().toISOString() });
      }
      if (existing.dressCodeLabel !== updated.dressCodeLabel || existing.dressCodeUniform !== updated.dressCodeUniform) {
        await bus.publish({ type: "project.dress_code.changed", projectId: id, roleId: null, at: new Date().toISOString() });
      }
      if (existing.operationStage !== updated.operationStage) {
        await bus.publish({
          type: "project.operation_stage.changed",
          projectId: id,
          fromStage: existing.operationStage,
          toStage: updated.operationStage,
          actorId: null,
          at: new Date().toISOString(),
        });
      }
      if (rentalDays !== existing.rentalDays || existing.financeTracked !== updated.financeTracked) {
        await bus.publish({ type: "project.settlement_terms.changed", projectId: id, at: new Date().toISOString() });
        return (await this.getProject(id)) ?? updated;
      }
      return updated;
    },
    async setStatus(id, status, actorId) {
      const existing = await one<ProjectRow>(db, `SELECT * FROM projects.projects WHERE id=$1`, [id]);
      if (!existing) throw NotFound("project", id);
      let row: ProjectRow | null = null;
      let cancelled: AssignmentRow[] = [];
      await tx(async (client) => {
        if (existing.status === "cancelled" && status !== "cancelled" && existing.source_import_id && await hasConvertedProject(client, id)) throw siteAmendmentRequired();
        row = await one<ProjectRow>(client, `UPDATE projects.projects SET status=$2 WHERE id=$1 RETURNING *`, [id, status]);
        if (status === "cancelled") {
          cancelled = await query<AssignmentRow>(client, `UPDATE projects.assignments SET status_before_project_cancel=status, responded_at_before_project_cancel=responded_at, status='cancelled', cancellation_reason='project_cancelled', responded_at=now() WHERE project_id=$1 AND status IN ('invited','accepted','added') RETURNING *`, [id]);
        } else if (existing.status === "cancelled") {
          await query(client, `UPDATE projects.assignments
            SET status=status_before_project_cancel,
                responded_at=responded_at_before_project_cancel,
                cancellation_reason=NULL,
                status_before_project_cancel=NULL,
                responded_at_before_project_cancel=NULL
            WHERE project_id=$1 AND status='cancelled' AND cancellation_reason='project_cancelled'
              AND status_before_project_cancel IN ('invited','accepted','added')`, [id]);
        }
      });
      if (!row) throw NotFound("project", id);
      await publishCancelled(cancelled, "project_cancelled");
      if (existing.status === status) return projectDTO(row);
      if (status === "cancelled" || existing.status === "cancelled") {
        const affected = await query<Pick<ReservationRow, "model_id" | "starts_at" | "ends_at">>(
          db, `SELECT DISTINCT model_id, starts_at, ends_at FROM projects.reservations WHERE project_id=$1`, [id]
        );
        for (const reservation of affected) {
          if (reservation.starts_at && reservation.ends_at) {
            await syncReservationAvailabilityProblems(reservation.model_id, reservation.starts_at.toISOString(), reservation.ends_at.toISOString());
          }
        }
      }
      if (status === "confirmed") {
        await bus.publish({ type: "project.confirmed", projectId: id, at: new Date().toISOString() });
      }
      await bus.publish({ type: "project.status.changed", projectId: id, fromStatus: existing.status, toStatus: status, actorId: actorId ?? null, at: new Date().toISOString() });
      return projectDTO(row);
    },
    // Recheck the expected status and stock closure; never revive a concurrently cancelled project.
    async setSettlementStatus(id, expected, status, actorId, silent = false) {
      if (status === expected || !["awaiting_payment", "awaiting_payouts", "completed"].includes(expected)) return false;
      const row = await one<ProjectRow>(db, `UPDATE projects.projects SET status=$3
        WHERE id=$1 AND status=$2 AND warehouse_turnover_completed_at IS NOT NULL RETURNING *`, [id, expected, status]);
      if (!row) return false;
      if (!silent) await bus.publish({ type: "project.status.changed", projectId: id, fromStatus: expected, toStatus: status, actorId: actorId ?? null, at: new Date().toISOString() });
      return true;
    },
    async announceStatusToPersonnel(id, actorId) {
      const project = await this.getProject(id);
      if (!project) throw NotFound("project", id);
      await bus.publish({ type: "project.status.personnel_announcement", projectId: id, status: project.status, actorId: actorId ?? null, at: new Date().toISOString() });
      return project;
    },
    async setOperationStage(id, stage, actorId) {
      const result=await tx(async client=>{
      await query(client,"SELECT pg_advisory_xact_lock(hashtextextended($1, 2))",[id]);
      const existing = await one<ProjectRow>(client, `SELECT * FROM projects.projects WHERE id=$1 FOR UPDATE`, [id]);
      if (!existing) throw NotFound("project", id);
      const serviceMode = existing.service_mode ?? (existing.dry_rental ? "dry_rental_pickup" : "full_service");
      if (projectServiceSkipsStage(serviceMode, stage)) {
        throw BadRequest(serviceMode === "dry_rental_delivery" ? "в сухой аренде с доставкой нет этапов «Монтаж» и «Демонтаж»" : "в сухой аренде с самовывозом нет этапов «Доставка», «Монтаж» и «Демонтаж»");
      }
      if (existing.operation_stage === stage) return {row:existing,fromStage:existing.operation_stage,changed:false};
      const isForward = PROJECT_CHECKLIST_GROUPS.indexOf(stage) > PROJECT_CHECKLIST_GROUPS.indexOf(existing.operation_stage);
      if (isForward) {
        const requiredGroups = stageRequiredMarks[existing.operation_stage] ?? [];
        const reservations = await query<ReservationRow>(
          client,
          `SELECT * FROM projects.reservations WHERE project_id=$1`,
          [id]
        );
        const unitIds = [...new Set(reservations.flatMap((r) => r.resolved_unit_ids))];
        const reserveUnitIds = new Set(reservations.filter((r) => r.is_reserve).flatMap((r) => r.resolved_unit_ids));
        if (requiredGroups.length > 0 && unitIds.length > 0) {
          const marks = await query<OperationUnitMarkRow>(
            client,
            `SELECT * FROM projects.operation_unit_marks WHERE project_id=$1 AND stage=$2 AND unit_id = ANY($3::uuid[])`,
            [id, existing.operation_stage, unitIds]
          );
          const markKey = new Set(marks.map((mark) => `${mark.unit_id}:${mark.status}`));
          const physical = existing.operation_stage==="pickup" ? await query<{id:string;valid:boolean}>(client,"SELECT id,((status='on_project' AND current_project_id=$2) OR (status='installed' AND current_project_id IS NULL AND installed_venue_id=$3)) IS TRUE AS valid FROM equipment.units WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE",[unitIds,id,existing.venue_id]) : [];
          if (physical.some(unit=>!unit.valid&&markKey.has(unit.id+":picked"))) throw BadRequest("Есть приборы с отметкой «Забрано», которые не выданы на этот проект. Сначала проверьте выдачу.");
          const missing = unitIds.some((unitId) => {
            if (existing.operation_stage === "mount" && reserveUnitIds.has(unitId)) {
              return !markKey.has(`${unitId}:held_in_reserve`) && !markKey.has(`${unitId}:mounted`);
            }
            return requiredGroups.some((allowedStatuses) => !allowedStatuses.some((status) => markKey.has(`${unitId}:${status}`)));
          });
          if (missing) {
            throw BadRequest("сначала отметьте приборы текущего этапа");
          }
        }
        const modelIds = [...new Set(reservations.map((reservation) => reservation.model_id))];
        const reservationModels = await query<{id:string;tracking_mode:string;assignment_mode:string}>(client,"SELECT m.id,t.tracking_mode,COALESCE(t.reservation_assignment_mode,m.reservation_assignment_mode,'planning') AS assignment_mode FROM equipment.models m JOIN equipment.types t ON t.id=m.type_id WHERE m.id=ANY($1::uuid[])",[modelIds]);
        const modelById = new Map(reservationModels.map(model=>[model.id,model]));
        const unresolved = reservations.some((r) => {
          const model = modelById.get(r.model_id);
          return model?.tracking_mode === "serial" && model.assignment_mode === "planning" && r.resolved_unit_ids.length < r.qty;
        });
        if (existing.operation_stage !== "return" && unresolved) {
          throw BadRequest("сначала распределите оборудование проекта");
        }
      }
        const row = await one<ProjectRow>(
          client,
          `UPDATE projects.projects
           SET operation_stage=$2,
               warehouse_turnover_completed_at=CASE
                 WHEN warehouse_turnover_completed_at IS NOT NULL THEN NULL
                 ELSE warehouse_turnover_completed_at
               END,
               status=CASE
                 WHEN warehouse_turnover_completed_at IS NOT NULL THEN 'in_progress'
                 ELSE status
               END
           WHERE id=$1 RETURNING *`,
          [id, stage]
        );
        await query(
          client,
          `INSERT INTO projects.operation_events (project_id, from_stage, to_stage, actor_id)
           VALUES ($1,$2,$3,$4)`,
          [id, existing.operation_stage, stage, actorId ?? null]
        );
        return {row:row!,fromStage:existing.operation_stage,changed:true};
      });
      if(result.changed) await bus.publish({
        type: "project.operation_stage.changed",
        projectId: id,
        fromStage: result.fromStage,
        toStage: stage,
        actorId: actorId ?? null,
        at: new Date().toISOString(),
      });
      return projectDTO(result.row);
    },
    async completeWarehouseTurnover(id, actorId) {
      const existing = await one<ProjectRow>(db, `SELECT * FROM projects.projects WHERE id=$1`, [id]);
      if (!existing) throw NotFound("project", id);
      if (existing.operation_stage !== "return") throw BadRequest("сначала перейдите к этапу «Возврат»");
      const reservations = await query<ReservationRow>(db, `SELECT * FROM projects.reservations WHERE project_id=$1`, [id]);
      const unitIds = [...new Set(reservations.flatMap((reservation) => reservation.resolved_unit_ids))];
      if (unitIds.length) {
        const marks = await query<OperationUnitMarkRow>(
          db,
          `SELECT * FROM projects.operation_unit_marks WHERE project_id=$1 AND unit_id=ANY($2::uuid[])`,
          [id, unitIds]
        );
        const terminal = new Set(
          marks
            .filter((mark) =>
              (mark.stage === "return" && mark.status === "returned") ||
              (mark.stage === "pickup" && ["missing", "left"].includes(mark.status)) ||
              (mark.stage === "dismantle" && ["missing", "broken", "lost"].includes(mark.status))
            )
            .map((mark) => mark.unit_id)
        );
        if (unitIds.some((unitId) => !terminal.has(unitId))) {
          throw BadRequest("сначала отметьте возврат или проблему по каждому прибору");
        }
      }
      const row = await one<ProjectRow>(
        db,
        `UPDATE projects.projects
         SET warehouse_turnover_completed_at=COALESCE(warehouse_turnover_completed_at, now()),
             status='awaiting_payment'
         WHERE id=$1 RETURNING *`,
        [id]
      );
      await bus.publish({ type: "project.warehouse_turnover.completed", projectId: id, actorId: actorId ?? null, at: new Date().toISOString() });
      return (await this.getProject(id)) ?? projectDTO(row!);
    },
    async listOperationEvents(projectId) {
      const rows = await query<OperationEventRow>(
        db,
        `SELECT * FROM projects.operation_events WHERE project_id=$1 ORDER BY created_at DESC LIMIT 50`,
        [projectId]
      );
      return rows.map(operationEventDTO);
    },
    async listOperationBulkMarkEvents(projectId) {
      const project = await this.getProject(projectId);
      if (!project) throw NotFound("project", projectId);
      const rows = await query<OperationBulkMarkEventRow>(
        db,
        `SELECT * FROM projects.operation_bulk_mark_events WHERE project_id=$1 ORDER BY created_at DESC LIMIT 50`,
        [projectId]
      );
      return rows.map(operationBulkMarkEventDTO);
    },
    async listOperationUnitMarks(projectId) {
      const project = await this.getProject(projectId);
      if (!project) throw NotFound("project", projectId);
      const rows = await query<OperationUnitMarkRow>(
        db,
        `SELECT * FROM projects.operation_unit_marks WHERE project_id=$1
         ORDER BY
           CASE stage
             WHEN 'prep' THEN 0
             WHEN 'pickup' THEN 1
             WHEN 'delivery' THEN 2
             WHEN 'mount' THEN 3
             WHEN 'show' THEN 4
             WHEN 'dismantle' THEN 5
             ELSE 6
           END,
           updated_at DESC`,
        [projectId]
      );
      return rows.map(operationUnitMarkDTO);
    },
    async replaceIssuedRepair(input) {
      const movement=equipmentMovement();
      const outcome=await tx(client=>replaceIssuedRepairSerial(client,input,movement,unitId=>recordPickupDocument(client,input.projectId,unitId,input.actorId,"issue",undefined,"Замена прибора: "+input.reason)));
      if(outcome.window) await syncReservationAvailabilityProblems(outcome.window.modelId,outcome.window.from,outcome.window.to);
      if(outcome.newlyIssued.length) await movement.publishIssuedUnits({projectId:input.projectId,unitIds:[input.newUnitId],actorId:input.actorId,note:input.reason},outcome.newlyIssued);
      return outcome.result;
    },
    async reconcileAndIssueQuantity(input) {
      if(input.confirmedPhysicalQuantity!==input.qty) throw BadRequest("Подтвердите всё фактически выдаваемое количество");
      if(!input.reason.trim()) throw BadRequest("Укажите причину сверки");
      return tx(async client=>{
        await query(client,"SELECT pg_advisory_xact_lock(hashtextextended($1, 14))",[input.requestId]);
        await query(client,"SELECT pg_advisory_xact_lock(hashtextextended($1, 2))",[input.projectId]);
        const project=await one<ProjectRow>(client,"SELECT * FROM projects.projects WHERE id=$1 FOR UPDATE",[input.projectId]);
        if (!project) throw NotFound("project",input.projectId);
        await assertOperationsProjectScope(client,input.projectId,input.actorId,input.seesAll);
        const payload={kind:"issue",projectId:input.projectId,unitIds:[],quantityLines:[{modelId:input.modelId,warehouseId:input.warehouseId,qty:input.qty}],note:"Сверка: "+input.reason.trim()+"; всего до "+input.expectedTotal+", доступно до "+input.expectedAvailable};
        const existing=await one<{same:boolean;status:string}>(client,"SELECT payload=$2::jsonb AND created_by=$3 AS same,status FROM operations.documents WHERE id=$1",[input.requestId,JSON.stringify(payload),input.actorId]);
        if (existing) {if (!existing.same||existing.status!=="posted") throw BadRequest("Этот запрос уже использован");return equipmentMovement().quantityStockInTransaction(client,input.modelId,input.warehouseId);}
        if (project.operation_stage!=="pickup") throw BadRequest("Сверка и выдача доступна только на этапе «Забор»");
        if (!await one(client,"SELECT id FROM equipment.warehouses WHERE id=$1",[input.warehouseId])) throw BadRequest("Выберите действующий склад");
        const requested=await one<{qty:string}>(client,"SELECT COALESCE(SUM(qty),0)::text qty FROM projects.reservations WHERE project_id=$1 AND model_id=$2",[input.projectId,input.modelId]);
        const issued=await one<{qty:string}>(client,"SELECT COALESCE(SUM(CASE WHEN action='issued' THEN qty WHEN action IN ('returned','return_incomplete') THEN -qty ELSE 0 END),0)::text qty FROM equipment.journal WHERE project_id=$1 AND model_id=$2",[input.projectId,input.modelId]);
        if(input.qty>Number(requested?.qty??0)-Math.max(0,Number(issued?.qty??0))) throw BadRequest("Количество превышает оставшуюся бронь проекта");
        const result=await equipmentMovement().reconcileAndIssueQuantityInTransaction(client,input,input.warehouseId);
        const at=new Date(); const number="ISS-"+at.toISOString().slice(0,10).replaceAll("-","")+"-"+input.requestId.slice(0,8).toUpperCase();
        await query(client,`INSERT INTO operations.documents(id,number,kind,status,payload,document_at,created_by,updated_by,posted_at,version) VALUES($1,$2,'issue','posted',$3,$4,$5,$5,now(),2)`,[input.requestId,number,JSON.stringify(payload),at,input.actorId]);
        await query(client,`INSERT INTO operations.document_revisions(document_id,version,action,payload,document_at,actor_id) VALUES($1,1,'created',$2,$3,$4),($1,2,'posted',$2,$3,$4)`,[input.requestId,JSON.stringify(payload),at,input.actorId]);
        return result;
      });
    },
    async setOperationUnitMark(input,scope) {
      const pickup = input.stage==="pickup" && input.status==="picked";
      if(!pickup) {
      const project = await this.getProject(input.projectId);
      if (!project) throw NotFound("project", input.projectId);
      if (projectServiceSkipsStage(project.serviceMode, input.stage)) {
        throw BadRequest(project.serviceMode === "dry_rental_delivery" ? "в сухой аренде с доставкой нет этапов «Монтаж» и «Демонтаж»" : "в сухой аренде с самовывозом нет этапов «Доставка», «Монтаж» и «Демонтаж»");
      }
      }
      const issueInput = { projectId: input.projectId, unitIds:[input.unitId], actorId:input.actorId ?? "", note:input.note ?? undefined };
      let newlyIssued: Equipment.EquipmentUnitDTO[] = [];
      const result = await tx(async client => {
        // Bulk and single marks share the project lock. This prevents a
        // single conflicting mark from racing between preview and insert.
        await query(client, `SELECT pg_advisory_xact_lock(hashtextextended($1, 2))`, [input.projectId]);
        if (input.stage === "pickup" && input.status === "picked") {
          if (!input.actorId) throw BadRequest("Не указан сотрудник");
          const current = await one<ProjectRow>(client,"SELECT * FROM projects.projects WHERE id=$1 FOR UPDATE",[input.projectId]);
          if (!current) throw NotFound("project",input.projectId);
          if(scope) await assertOperationsProjectScope(client,input.projectId,input.actorId,scope.seesAll);
          const reservation = await one<ReservationRow>(client,"SELECT * FROM projects.reservations WHERE project_id=$1 AND $2=ANY(resolved_unit_ids) LIMIT 1",[input.projectId,input.unitId]);
          const physical = await one<{current_project_id:string|null;status:string;installed_venue_id:string|null}>(client,"SELECT current_project_id,status,installed_venue_id FROM equipment.units WHERE id=$1 FOR UPDATE",[input.unitId]);
          if (!reservation && physical?.current_project_id !== input.projectId) throw BadRequest("Прибор не распределён на этот проект");
          // Existing physical issues may receive historical marks without a second issue.
          if(current.operation_stage!=="pickup" && !(physical?.status==="on_project" && physical.current_project_id===input.projectId)) throw BadRequest("Выдача доступна только на этапе «Забор»");
          if (physical?.status === "installed" && !physical.current_project_id) {
            if (!current.venue_id || physical.installed_venue_id !== current.venue_id) throw BadRequest("Прибор установлен на другой площадке");
          } else {
            const issued = await equipmentMovement().issueUnitsInTransaction(client,issueInput);
            newlyIssued = issued.newlyIssued;
            if(newlyIssued.length) await recordPickupDocument(client,input.projectId,input.unitId,input.actorId,"issue");
          }
          const existing = await one<OperationUnitMarkRow>(client,"SELECT * FROM projects.operation_unit_marks WHERE project_id=$1 AND stage=$2 AND unit_id=$3 AND status=$4",[input.projectId,input.stage,input.unitId,input.status]);
          if (existing) return operationUnitMarkDTO(existing);
        }

        if (input.status === "held_in_reserve") {
          if (input.stage !== "mount") throw BadRequest("эксплуатационный запас отмечается на этапе «Монтаж»");
          const reserve = await one<ReservationRow>(
            client,
            `SELECT * FROM projects.reservations WHERE project_id=$1 AND is_reserve=true AND $2=ANY(resolved_unit_ids) LIMIT 1`,
            [input.projectId, input.unitId]
          );
          if (!reserve) throw BadRequest("прибор не относится к эксплуатационному запасу проекта");
        }
        if (input.stage === "mount" && (input.status === "mounted" || input.status === "held_in_reserve")) {
          await query(
            client,
            `DELETE FROM projects.operation_unit_marks
             WHERE project_id=$1 AND stage='mount' AND unit_id=$2 AND status=$3`,
            [input.projectId, input.unitId, input.status === "mounted" ? "held_in_reserve" : "mounted"]
          );
        }
        const row = await one<OperationUnitMarkRow>(
          client,
          `INSERT INTO projects.operation_unit_marks (project_id, stage, unit_id, status, actor_id, note)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (project_id, stage, unit_id, status)
           DO UPDATE SET
             actor_id=EXCLUDED.actor_id,
             note=EXCLUDED.note,
             updated_at=now()
           RETURNING *`,
          [input.projectId, input.stage, input.unitId, input.status, input.actorId ?? null, input.note ?? null]
        );
        return operationUnitMarkDTO(row!);
      });
      if(newlyIssued.length) await equipmentMovement().publishIssuedUnits(issueInput,newlyIssued);
      return result;
    },
    async clearOperationUnitMark(input,scope) {
      if(input.stage!=="pickup" || input.status!=="picked") { const project=await this.getProject(input.projectId);if(!project)throw NotFound("project",input.projectId); }
      await tx(async client => {
        // Reservation deletion uses the same lock. If the operator removes the
        // last mark and immediately deletes the reservation, the delete must
        // observe the completed clear instead of racing the request.
        await query(client, `SELECT pg_advisory_xact_lock(hashtextextended($1, 2))`, [input.projectId]);
        if (input.stage === "pickup" && input.status === "picked") {
          if (!input.actorId) throw BadRequest("Не указан сотрудник");
          const current = await one<ProjectRow>(client,"SELECT * FROM projects.projects WHERE id=$1 FOR UPDATE",[input.projectId]);
          if (!current) throw NotFound("project",input.projectId);
          if(scope) await assertOperationsProjectScope(client,input.projectId,input.actorId,scope.seesAll);
          if (current.operation_stage !== "pickup") throw BadRequest("Отмена выдачи доступна только на этапе «Забор»");
          const existing = await one<OperationUnitMarkRow>(client,"SELECT * FROM projects.operation_unit_marks WHERE project_id=$1 AND stage=$2 AND unit_id=$3 AND status=$4",[input.projectId,input.stage,input.unitId,input.status]);
          if (existing) {
            const later = await one<OperationUnitMarkRow>(client,"SELECT * FROM projects.operation_unit_marks WHERE project_id=$1 AND unit_id=$2 AND stage NOT IN ('prep','pickup') LIMIT 1",[input.projectId,input.unitId]);
            if (later) throw BadRequest("Сначала отмените отметки следующих этапов");
            const reversed=await equipmentMovement().reversePickupInTransaction(client,{projectId:input.projectId,unitId:input.unitId,actorId:input.actorId});
            if(reversed) await recordPickupDocument(client,input.projectId,input.unitId,input.actorId,"return",reversed.warehouseId);
          }
        }

        await query(
          client,
          `DELETE FROM projects.operation_unit_marks WHERE project_id=$1 AND stage=$2 AND unit_id=$3 AND status=$4`,
          [input.projectId, input.stage, input.unitId, input.status]
        );
      });
    },
    async bulkOperationUnitMark(input) {
      const allowed: Record<"delivery" | "mount" | "dismantle", Projects.OperationUnitMarkStatus> = {
        delivery: "delivered",
        mount: "mounted",
        dismantle: "collected",
      };
      if (allowed[input.stage] !== input.status) throw BadRequest("массово разрешены только штатные статусы: доставлено, смонтировано, собрано обратно");
      if (input.confirm && (!input.expectedCandidateUnitIds || !input.previewCandidateUnitIds)) {
        throw BadRequest("для подтверждения нужен полный снимок предпросмотра и выбранные приборы");
      }
      const unitIds = [...new Set(input.unitIds)];
      if (unitIds.length !== input.unitIds.length) throw BadRequest("один прибор указан более одного раза");
      const result = await tx(async client => {
        await query(client, `SELECT pg_advisory_xact_lock(hashtextextended($1, 2))`, [input.projectId]);
        const project = await one<ProjectRow>(client, `SELECT * FROM projects.projects WHERE id=$1 FOR UPDATE`, [input.projectId]);
        if (!project) throw NotFound("project", input.projectId);
        if (project.operation_stage !== input.stage) throw BadRequest("массовая отметка разрешена только на текущем этапе проекта");
        if (projectServiceSkipsStage(project.service_mode, input.stage)) throw BadRequest("этот этап отключён режимом проекта");
        const reservations = await query<Pick<ReservationRow, "resolved_unit_ids" | "is_reserve">>(client, `SELECT resolved_unit_ids,is_reserve FROM projects.reservations WHERE project_id=$1`, [input.projectId]);
        const assigned = new Set(reservations.flatMap(row => row.resolved_unit_ids));
        const reserve = new Set(reservations.filter(row => row.is_reserve).flatMap(row => row.resolved_unit_ids));
        const units = await query<{ id: string; model_id: string; asset_tag: string; model_name: string; status: Equipment.UnitStatus; current_project_id: string | null }>(client,
          `SELECT u.id,u.model_id,u.asset_tag,m.name AS model_name,u.status,u.current_project_id
             FROM equipment.units u JOIN equipment.models m ON m.id=u.model_id
            WHERE u.id=ANY($1::uuid[]) FOR UPDATE`, [unitIds]);
        const unitById = new Map(units.map(unit => [unit.id, unit]));
        const existing = await query<{ unit_id: string; status: Projects.OperationUnitMarkStatus }>(client,
          `SELECT unit_id,status FROM projects.operation_unit_marks WHERE project_id=$1 AND stage=$2 AND unit_id=ANY($3::uuid[])`, [input.projectId, input.stage, unitIds]);
        const priorStage: Record<"delivery" | "mount" | "dismantle", Projects.ProjectChecklistGroup> = { delivery: "pickup", mount: "delivery", dismantle: "mount" };
        const priorMarks = await query<{ unit_id: string; stage: Projects.ProjectChecklistGroup; status: Projects.OperationUnitMarkStatus }>(client,
          `SELECT unit_id,stage,status FROM projects.operation_unit_marks WHERE project_id=$1 AND unit_id=ANY($2::uuid[])`, [input.projectId, unitIds]);
        const priorByUnit = new Map<string, { stage: Projects.ProjectChecklistGroup; status: Projects.OperationUnitMarkStatus }[]>();
        for (const row of priorMarks) priorByUnit.set(row.unit_id, [...(priorByUnit.get(row.unit_id) ?? []), row]);
        const existingByUnit = new Map<string, Projects.OperationUnitMarkStatus[]>();
        for (const row of existing) existingByUnit.set(row.unit_id, [...(existingByUnit.get(row.unit_id) ?? []), row.status]);
        const skipped: { unitId: string; reason: string }[] = [];
        const candidates = unitIds.flatMap(unitId => {
          const unit = unitById.get(unitId);
          if (!unit) { skipped.push({ unitId, reason: "серийник не найден" }); return []; }
          if (!assigned.has(unitId)) { skipped.push({ unitId, reason: "прибор не закреплён за проектом" }); return []; }
          if (reserve.has(unitId)) { skipped.push({ unitId, reason: "эксплуатационный резерв отмечается отдельно" }); return []; }
          const physicallyEligible = unit.current_project_id === input.projectId && (unit.status === "on_project" || (input.stage === "dismantle" && unit.status === "installed"));
          if (!physicallyEligible) {
            const reason = unit.status === "in_repair" ? "прибор в ремонте" : unit.status === "installed" ? "прибор установлен вне текущего проекта" : unit.current_project_id ? "прибор числится на другом проекте" : "прибор ещё не выдан на этот проект";
            skipped.push({ unitId, reason });
            return [];
          }
          if ((priorByUnit.get(unitId) ?? []).some(mark => ["missing", "left", "broken", "lost"].includes(mark.status))) {
            skipped.push({ unitId, reason: "по прибору есть открытая отметка проблемы" });
            return [];
          }
          const relevant = (priorByUnit.get(unitId) ?? []).filter(mark => mark.stage === priorStage[input.stage]);
          if (input.stage === "mount" && !relevant.some(mark => mark.status === "delivered")) {
            skipped.push({ unitId, reason: "нет отметки «на площадке» на этапе «Доставка»" });
            return [];
          }
          if (input.stage === "delivery" && !relevant.some(mark => mark.status === "picked")) {
            skipped.push({ unitId, reason: "нет отметки «забрано» на этапе «Забор»" });
            return [];
          }
          if (input.stage === "dismantle" && !relevant.some(mark => mark.status === "mounted")) {
            skipped.push({ unitId, reason: "нет отметки «смонтировано» на этапе «Монтаж»" });
            return [];
          }
          if (existingByUnit.has(unitId)) { skipped.push({ unitId, reason: `уже отмечен: ${existingByUnit.get(unitId)!.join(", ")}` }); return []; }
          return [unit];
        });
        const candidateIds = candidates.map(unit => unit.id);
        const expected = input.expectedCandidateUnitIds ? [...new Set(input.expectedCandidateUnitIds)] : null;
        const previewCandidateIds = input.previewCandidateUnitIds ? [...new Set(input.previewCandidateUnitIds)] : null;
        if (input.confirm && expected) {
          const actual = new Set(candidateIds);
          if (expected.some(id => !actual.has(id))) throw Conflict("состав приборов изменился после предпросмотра; обновите предпросмотр");
        }
        if (input.confirm && previewCandidateIds) {
          const actual = [...candidateIds].sort();
          const snapshot = [...previewCandidateIds].sort();
          if (actual.length !== snapshot.length || actual.some((id, index) => id !== snapshot[index])) {
            throw Conflict("состав приборов изменился после предпросмотра; обновите предпросмотр");
          }
        }
        const selectedIds = input.confirm && expected ? expected : candidateIds;
        const selected = selectedIds.map(id => unitById.get(id)).filter((unit): unit is NonNullable<typeof unit> => Boolean(unit));
        const candidateDTO = candidates.map(unit => ({ unitId: unit.id, assetTag: unit.asset_tag, modelId: unit.model_id, modelName: unit.model_name }));
        let insertedIds: string[] = [];
        if (input.confirm && selected.length) {
          const inserted = await query<{ unit_id: string }>(client, `INSERT INTO projects.operation_unit_marks(project_id,stage,unit_id,status,actor_id,note)
            SELECT $1,$2,unit_id,$3,$4,'Массовая отметка' FROM unnest($5::uuid[]) AS unit_id
            ON CONFLICT (project_id,stage,unit_id,status) DO NOTHING RETURNING unit_id`,
          [input.projectId, input.stage, input.status, input.actorId ?? null, selectedIds]);
          insertedIds = inserted.map(row => row.unit_id);
          if (insertedIds.length) await query(client, `INSERT INTO projects.operation_bulk_mark_events(project_id,stage,status,unit_ids,actor_id) VALUES($1,$2,$3,$4,$5)`, [input.projectId, input.stage, input.status, insertedIds, input.actorId ?? null]);
        }
        return { projectId: input.projectId, stage: input.stage, status: input.status, requested: unitIds.length, marked: insertedIds.length || (!input.confirm ? selected.length : 0), skipped, candidates: candidateDTO, candidateUnitIds: candidateIds, preview: !input.confirm };
      });
      return result;
    },

    // ── Reservations ──
    async listKitReservations(projectId) {
      const rows=await query<KitReservationRow>(db,`SELECT * FROM projects.kit_reservations WHERE project_id=$1 ORDER BY created_at`,[projectId]);
      return Promise.all(rows.map(kitReservationDTO));
    },
    async createKitReservation(input) {
      if(!Number.isInteger(input.qty)||input.qty<1) throw BadRequest("количество комплектов должно быть положительным целым числом");
      const [project,kit]=await Promise.all([one<ProjectRow>(db,`SELECT * FROM projects.projects WHERE id=$1`,[input.projectId]),loadEquipmentKit(input.kitId)]);
      if(!project) throw NotFound("project",input.projectId);
      if(!kit||kit.archivedAt) throw BadRequest("комплект не найден или архивирован");
      const startsAt=input.startsAt===undefined?project.starts_at?.toISOString()??null:input.startsAt;
      const endsAt=input.endsAt===undefined?project.ends_at?.toISOString()??null:input.endsAt; assertRange(startsAt,endsAt);
      const modelRows=await loadEquipmentModels(kit.components.map(c=>c.modelId));
      if(modelRows.some(model=>!model)) throw BadRequest("в комплекте есть удалённая модель");
      let created:KitReservationRow|null=null;
      await tx(async client=>{
        const snapshot=kit.components.map((c,index)=>({modelId:c.modelId,qty:c.qty,sortOrder:c.sortOrder,modelName:modelRows[index]!.name}));
        const snapshotDailyPrice=kit.pricingMode==="fixed_daily"?kit.dailyPriceEUR:kit.components.reduce((sum,c,index)=>sum+modelRows[index]!.dailyPriceEUR*c.qty,0);
        created=await one<KitReservationRow>(client,`INSERT INTO projects.kit_reservations (project_id,kit_id,kit_name,kit_description,pricing_mode,daily_price_eur,qty,is_reserve,starts_at,ends_at,components) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,[input.projectId,kit.id,kit.name,kit.description,kit.pricingMode,snapshotDailyPrice,input.qty,input.isReserve??false,startsAt,endsAt,JSON.stringify(snapshot)]);
        for(const component of kit.components) await query(client,`INSERT INTO projects.reservations (project_id,model_id,qty,is_reserve,starts_at,ends_at,kit_reservation_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`,[input.projectId,component.modelId,component.qty*input.qty,input.isReserve??false,startsAt,endsAt,created!.id]);
      });
      if(startsAt&&endsAt) for(const component of kit.components) await syncReservationAvailabilityProblems(component.modelId,startsAt,endsAt);
      return kitReservationDTO(created!);
    },
    async updateKitReservation(id,input) {
      if(!Number.isInteger(input.qty)||input.qty<1) throw BadRequest("количество комплектов должно быть положительным целым числом");
      const group=await tx(async client=>{
        const locked=await one<KitReservationRow>(client,`SELECT * FROM projects.kit_reservations WHERE id=$1 FOR UPDATE`,[id]); if(!locked) throw NotFound("kit reservation",id);
        const children=await query<ReservationRow>(client,`SELECT * FROM projects.reservations WHERE kit_reservation_id=$1 FOR UPDATE`,[id]);
        for(const child of children){const component=locked.components.find(c=>c.modelId===child.model_id)!;const target=component.qty*input.qty;if(target<child.resolved_unit_ids.length) throw BadRequest(`нельзя уменьшить комплект: для модели «${component.modelName}» уже распределено ${child.resolved_unit_ids.length}`);}
        await query(client,`UPDATE projects.kit_reservations SET qty=$2 WHERE id=$1`,[id,input.qty]);for(const child of children){const component=locked.components.find(c=>c.modelId===child.model_id)!;await query(client,`UPDATE projects.reservations SET qty=$2, packed_qty=LEAST(packed_qty,$2) WHERE id=$1`,[child.id,component.qty*input.qty]);}
        return locked;
      });
      if(group.starts_at&&group.ends_at) for(const component of group.components) await syncReservationAvailabilityProblems(component.modelId,group.starts_at.toISOString(),group.ends_at.toISOString());
      await bus.publish({type:"reservation.updated",reservationId:id,projectId:group.project_id,at:new Date().toISOString()});
      return kitReservationDTO((await one<KitReservationRow>(db,`SELECT * FROM projects.kit_reservations WHERE id=$1`,[id]))!);
    },
    async deleteKitReservation(id) {
      const group=await tx(async client=>{
        const locked=await one<KitReservationRow>(client,`SELECT * FROM projects.kit_reservations WHERE id=$1 FOR UPDATE`,[id]);if(!locked) throw NotFound("kit reservation",id);
        const children=await query<ReservationRow>(client,`SELECT * FROM projects.reservations WHERE kit_reservation_id=$1 FOR UPDATE`,[id]);
        const blocked=children.find(c=>c.resolved_unit_ids.length>0); if(blocked){const c=locked.components.find(item=>item.modelId===blocked.model_id);throw BadRequest(`нельзя удалить комплект: уже распределена модель «${c?.modelName??blocked.model_id}»`);}
        await query(client,`DELETE FROM projects.reservations WHERE kit_reservation_id=$1`,[id]);await query(client,`DELETE FROM projects.kit_reservations WHERE id=$1`,[id]);return locked;
      });
      if(group.starts_at&&group.ends_at) for(const component of group.components) await syncReservationAvailabilityProblems(component.modelId,group.starts_at.toISOString(),group.ends_at.toISOString());
      await bus.publish({type:"reservation.deleted",reservationId:id,projectId:group.project_id,at:new Date().toISOString()});
    },
    async listReservations(projectId) {
      const rows = await query<ReservationRow>(
        db,
        `SELECT * FROM projects.reservations WHERE project_id=$1 ORDER BY starts_at`,
        [projectId]
      );
      return rows.map(reservationDTO);
    },
    async setReservationPackedQuantity(projectId, reservationId, qty) {
      if (!Number.isSafeInteger(qty) || qty < 0) throw BadRequest("укажите целое количество от нуля");
      return tx(async client => {
        const project = await one<Pick<ProjectRow, "operation_stage" | "warehouse_turnover_completed_at">>(
          client, "SELECT operation_stage, warehouse_turnover_completed_at FROM projects.projects WHERE id=$1 FOR UPDATE", [projectId]
        );
        if (!project) throw NotFound("project", projectId);
        if (project.operation_stage !== "prep" || project.warehouse_turnover_completed_at) {
          throw BadRequest("количество можно отметить только на этапе «Сбор»");
        }
        const reservation = await one<ReservationRow>(
          client, "SELECT * FROM projects.reservations WHERE id=$1 AND project_id=$2 FOR UPDATE", [reservationId, projectId]
        );
        if (!reservation) throw NotFound("reservation", reservationId);
        const [model] = await loadEquipmentModels([reservation.model_id]);
        if (!model || model.trackingMode === "serial" || model.effectiveReservationAssignmentMode !== "operations") {
          throw BadRequest("для этой модели количество при сборе не отмечается");
        }
        if (qty > reservation.qty) throw BadRequest("нельзя сложить больше запланированного количества");
        const saved = await one<ReservationRow>(client, "UPDATE projects.reservations SET packed_qty=$2 WHERE id=$1 RETURNING *", [reservationId, qty]);
        return reservationDTO(saved!);
      });
    },
    async findOverlapping(modelId, from, to) {
      const rows = await query<ReservationRow>(
        db,
        `SELECT r.* FROM projects.reservations r
         JOIN projects.projects p ON p.id=r.project_id
         WHERE r.model_id=$1 AND r.starts_at < $3 AND r.ends_at > $2
           AND p.status <> 'cancelled'
         ORDER BY r.starts_at`,
        [modelId, from, to]
      );
      return rows.map(reservationDTO);
    },
    catalogAvailability: (projectId,from,to,capacity,asOf) => catalogAvailability(db,projectId,from,to,capacity,asOf),
    async reservationAvailability(modelId, from, to) {
      return computeReservationAvailability(modelId, from, to);
    },
    async addPlanBooking(input) {
      const { projectId, modelId, startsAt, endsAt, reservationId, expectedTotal, expectedQty, add } = input;
      assertRange(startsAt, endsAt);
      if (!Number.isSafeInteger(add) || add <= 0) throw BadRequest("Нужно положительное количество");
      const saved = await tx(async client => {
        const project = await lockAllocation(client, modelId, projectId);
        if (!project || project.status === "cancelled") throw Conflict("Проект недоступен для бронирования");
        // Other reservation writers include kits and site imports. Serialize the short
        // read/check/write section with their INSERT/UPDATE statements too.
        await query(client, "LOCK TABLE projects.reservations IN SHARE ROW EXCLUSIVE MODE");
        const rows = await query<ReservationRow>(client,
          "SELECT * FROM projects.reservations WHERE project_id=$1 AND model_id=$2 AND NOT is_reserve",
          [projectId, modelId]);
        const same = (a: Date | null, b: string) => a?.getTime() === Date.parse(b);
        const period = rows.filter(r => same(r.starts_at, startsAt) && same(r.ends_at, endsAt));
        const selected = period.find(r => r.id === reservationId);
        const stale = reservationId
          ? !selected || selected.kit_reservation_id || selected.qty !== expectedQty
          : rows.length || expectedQty || !same(project.starts_at, startsAt) || !same(project.ends_at, endsAt);
        if (stale || period.reduce((n,r) => n+r.qty,0) !== expectedTotal)
          throw Conflict("Брони изменились. Проверьте обновлённый список");
        if (selected && await hasConvertedReservation(client, selected.id)) throw siteAmendmentRequired();
        const { free } = await computeReservationAvailability(modelId, startsAt, endsAt, client);
        if (free < add) throw Conflict("Свободно " + free + ", требуется ещё " + add);
        const row = selected
          ? await one<ReservationRow>(client, "UPDATE projects.reservations SET qty=qty+$2 WHERE id=$1 RETURNING *", [selected.id, add])
          : await insertReservation(client, { projectId, modelId, qty: add }, startsAt, endsAt);
        return reservationDTO(await allocateExact(client, row!, project));
      });
      await syncReservationAvailabilityProblems(modelId, startsAt, endsAt);
      if (reservationId) await bus.publish({ type: "reservation.updated", reservationId, projectId, at: new Date().toISOString() });
      return saved;
    },
    async createReservation(input) {
      const row = await tx(async client => {
        const project = await lockAllocation(client, input.modelId, input.projectId);
        if (!project) throw NotFound("project", input.projectId);
        const startsAt = input.startsAt === undefined ? project.starts_at?.toISOString() ?? null : input.startsAt;
        const endsAt = input.endsAt === undefined ? project.ends_at?.toISOString() ?? null : input.endsAt;
        assertRange(startsAt, endsAt);
        return allocateExact(client, (await insertReservation(client, input, startsAt, endsAt))!, project);
      });
      if (row.starts_at && row.ends_at) await syncReservationAvailabilityProblems(input.modelId, row.starts_at.toISOString(), row.ends_at.toISOString());
      return reservationDTO(row);
    },
    async updateReservation(id, input) {
      const result = await tx(async client => {
        const { row: existing, project } = await lockReservation(client, id);
        if (existing.kit_reservation_id) throw BadRequest("позиция комплекта изменяется только через количество комплекта");
        if (!Number.isInteger(input.qty) || input.qty < 1) throw BadRequest("количество брони должно быть положительным целым числом");
        if (await hasConvertedReservation(client, id)) {
          if (input.qty !== existing.qty) throw siteAmendmentRequired();
          return { row: existing, changed: false };
        }
        if (input.qty < existing.resolved_unit_ids.length) {
          throw BadRequest(`нельзя уменьшить бронь ниже уже распределённого количества (${existing.resolved_unit_ids.length})`);
        }
        const saved = await one<ReservationRow>(client, `UPDATE projects.reservations SET qty=$2, packed_qty=LEAST(packed_qty,$2) WHERE id=$1 RETURNING *`, [id, input.qty]);
        return { row: await allocateExact(client, saved!, project), changed: true };
      });
      const { row, changed } = result;
      if (!changed) return reservationDTO(row);
      if (row.starts_at && row.ends_at) {
        await syncReservationAvailabilityProblems(row.model_id, row.starts_at.toISOString(), row.ends_at.toISOString());
      }
      await bus.publish({ type: "reservation.updated", reservationId: id, projectId: row.project_id, at: new Date().toISOString() });
      return reservationDTO(row);
    },
    async resolveReservation(id, unitIds, expectedUnitIds) {
      // Read before the transaction, so it never needs a second connection. What decides is read again under the locks.
      const known = await loadEquipmentUnits(unitIds);
      const row = await tx(async client => {
        const { row: res, project } = await lockReservation(client, id);
        // The list was opened earlier: units assigned since then must not disappear unnoticed.
        if (expectedUnitIds && (new Set(expectedUnitIds).size !== res.resolved_unit_ids.length || res.resolved_unit_ids.some(unitId => !expectedUnitIds.includes(unitId)))) {
          throw Conflict("распределение брони уже изменилось, закройте список и откройте его заново");
        }
        const removed = res.resolved_unit_ids.some(unitId => !unitIds.includes(unitId));
        // An older client does not say what it saw, so it may not know about units that were assigned automatically.
        if (!expectedUnitIds && removed && res.auto_allocate) {
          throw Conflict("единицы этой брони могли быть распределены автоматически: чтобы их снять или заменить, обновите приложение и откройте список заново");
        }
        if (!res.starts_at || !res.ends_at) throw BadRequest("сначала укажите даты проекта и отдельно подтвердите наличие");
        // No duplicates within the selection.
        if (new Set(unitIds).size !== unitIds.length) throw BadRequest("одна и та же единица выбрана дважды");
        if (unitIds.length > res.qty) throw BadRequest("выбрано больше единиц, чем запланировано");
        if (known.some((unit) => !unit)) throw BadRequest("часть выбранных единиц не найдена");
        // Locked, so a repair or an issue at the same moment is either seen here or waits. One already in progress is refused.
        const { model, units: selectedUnits, complete } = await equipmentMovement().lockModelUnitsInTransaction(client, res.model_id, unitIds);
        if (!complete) throw Conflict("это оборудование прямо сейчас меняет другая операция, повторите сохранение");
        if (model?.effectiveReservationAssignmentMode === "operations") {
          throw BadRequest("эта модель отмечается по факту на этапе «Сбор» в Operations");
        }
        if (selectedUnits.some((unit) => unit.modelId !== res.model_id)) throw BadRequest("выбрана единица другой модели");
        const unavailable = selectedUnits.find((unit) => ["in_repair", "at_contractor", "lost"].includes(unit.status));
        if (unavailable) throw Conflict(`единица ${unavailable.assetTag} сейчас недоступна`);
        const installedElsewhere = selectedUnits.find((unit) => unit.status === "installed" && (!project.venue_id || unit.installedVenueId !== project.venue_id));
        if (installedElsewhere) throw Conflict(`инсталлированная единица ${installedElsewhere.assetTag} недоступна на площадке этого проекта`);
        for (const unit of selectedUnits) {
          if (unit.status !== "on_project" || !unit.currentProjectId || unit.currentProjectId === res.project_id) continue;
          const currentProject = await one<ProjectRow>(client, `SELECT * FROM projects.projects WHERE id=$1`, [unit.currentProjectId]);
          if (!currentProject || !currentProject.starts_at || !currentProject.ends_at || (currentProject.starts_at < res.ends_at && currentProject.ends_at > res.starts_at)) {
            throw Conflict(`единица ${unit.assetTag} уже забронирована на «${currentProject?.name ?? "другой проект"}»`);
          }
        }
        // A unit can't be assigned to another reservation whose time window overlaps.
        if (unitIds.length > 0) {
          const clash = await one<ReservationRow>(
            client,
            `SELECT r.* FROM projects.reservations r
             JOIN projects.projects p ON p.id=r.project_id
             WHERE r.id <> $1 AND r.starts_at < $3 AND r.ends_at > $2
               AND r.resolved_unit_ids && $4::uuid[] AND p.status <> 'cancelled'
             LIMIT 1`,
            [id, res.starts_at, res.ends_at, unitIds]
          );
          if (clash) {
            const clashProject = await one<ProjectRow>(client, `SELECT * FROM projects.projects WHERE id=$1`, [clash.project_id]);
            throw Conflict(`часть единиц уже забронирована на «${clashProject?.name ?? "другой проект"}»`);
          }
        }
        // A unit taken off by hand switches automatic assignment of this booking off for good.
        return (await one<ReservationRow>(
          client,
          `UPDATE projects.reservations SET resolved_unit_ids=$2, auto_allocate=auto_allocate AND NOT $3::boolean WHERE id=$1 RETURNING *`,
          [id, unitIds, removed]
        ))!;
      });
      await syncReservationAvailabilityProblems(row.model_id, row.starts_at!.toISOString(), row.ends_at!.toISOString());
      return reservationDTO(row);
    },
    async assignReservationUnits(id, unitIds) {
      const selectedUnits = await loadEquipmentUnits(unitIds);
      return tx(async client => {
        const { row: res } = await lockReservation(client, id);
        if (selectedUnits.some((unit) => !unit)) throw BadRequest("часть выбранных единиц не найдена");
        if (selectedUnits.some((unit) => unit?.modelId !== res.model_id)) throw BadRequest("выбрана единица другой модели");
        const merged = [...new Set([...res.resolved_unit_ids, ...unitIds])];
        if (merged.length > res.qty) throw BadRequest("выбрано больше единиц, чем запланировано");
        // No check for overlapping bookings: the units are already issued, a refusal would leave them without a booking.
        const row = await one<ReservationRow>(client, `UPDATE projects.reservations SET resolved_unit_ids=$2 WHERE id=$1 RETURNING *`, [id, merged]);
        return reservationDTO(row!);
      });
    },
    async unassignReservationUnits(id, unitIds) {
      return tx(async client => {
        const { row: res } = await lockReservation(client, id);
        const removed = new Set(unitIds);
        const remaining = res.resolved_unit_ids.filter((unitId) => !removed.has(unitId));
        // A unit that was taken off must not come back by itself.
        const row = await one<ReservationRow>(client, `UPDATE projects.reservations SET resolved_unit_ids=$2, auto_allocate=auto_allocate AND NOT $3::boolean WHERE id=$1 RETURNING *`, [id, remaining, remaining.length !== res.resolved_unit_ids.length]);
        return reservationDTO(row!);
      });
    },
    async deleteReservation(id) {
      const row = await tx(async (client) => {
        const reservationProject = await one<{ project_id: string }>(client, `SELECT project_id FROM projects.reservations WHERE id=$1`, [id]);
        if (!reservationProject) throw NotFound("reservation", id);
        // Coordinate with single and bulk operation marks. This makes a
        // just-cleared mark visible before deciding whether deletion is safe.
        await query(client, `SELECT pg_advisory_xact_lock(hashtextextended($1, 2))`, [reservationProject.project_id]);
        const linked = await one<ReservationRow>(client, `SELECT * FROM projects.reservations WHERE id=$1 FOR UPDATE`, [id]);
        if (!linked) throw NotFound("reservation", id);
        if (await hasConvertedReservation(client, id)) throw siteAmendmentRequired();
        if (linked.kit_reservation_id) throw BadRequest("позиция комплекта удаляется только целиком вместе с комплектом");
        if (linked.resolved_unit_ids.length > 0) {
          const marked = await one<{ unit_id: string }>(client, `SELECT unit_id FROM projects.operation_unit_marks WHERE project_id=$1 AND unit_id = ANY($2::uuid[]) LIMIT 1`, [linked.project_id, linked.resolved_unit_ids]);
          if (marked) throw BadRequest("нельзя удалить бронь: у оборудования есть отметки на этапах");
        }
        for (const unitId of linked.resolved_unit_ids) {
          const unit = await one<{ id: string; model_id: string; status: string; current_project_id: string | null; warehouse_id: string | null }>(client, `SELECT id, model_id, status, current_project_id, warehouse_id FROM equipment.units WHERE id=$1 FOR UPDATE`, [unitId]);
          if (!unit || unit.status !== "on_project" || unit.current_project_id !== linked.project_id) continue;
          await query(client, `UPDATE equipment.units SET status='in_stock', current_project_id=NULL WHERE id=$1`, [unitId]);
          await query(client, `INSERT INTO equipment.journal (unit_id, model_id, qty, action, from_status, to_status, project_id, warehouse_id, from_warehouse_id, to_warehouse_id, note) VALUES ($1,$2,1,'returned',$3,'in_stock',$4,$5,$5,$5,'Бронь удалена до начала работ')`, [unit.id, unit.model_id, unit.status, linked.project_id, unit.warehouse_id]);
        }
        return one<ReservationRow>(client, `DELETE FROM projects.reservations WHERE id=$1 RETURNING *`, [id]);
      });
      if (!row) throw NotFound("reservation", id);
      await query(
        db,
        `UPDATE projects.problems SET resolved=true, resolved_at=now()
         WHERE kind='reservation_conflict' AND refs->>'reservationId'=$1 AND resolved=false`,
        [id]
      );
      if (row.starts_at && row.ends_at) await syncReservationAvailabilityProblems(row.model_id, row.starts_at.toISOString(), row.ends_at.toISOString());
      await bus.publish({
        type: "reservation.deleted",
        reservationId: row.id,
        projectId: row.project_id,
        at: new Date().toISOString(),
      });
    },

    // ── Timings + assignments ──
    async listTimings(projectId, opts) {
      // Aggregate each block's responsible people in one round trip. When
      // forUserId is set (caller can't see the whole timing), keep only blocks
      // that person is on.
      const params: unknown[] = [projectId];
      let mineClause = "";
      if (opts?.forUserId) {
        params.push(opts.forUserId);
        mineClause = `AND (
          EXISTS (SELECT 1 FROM projects.timing_assignees x WHERE x.timing_id=t.id AND x.user_id=$2)
          OR EXISTS (
            SELECT 1 FROM projects.timing_roles tr
            JOIN projects.assignments a ON a.role_id=tr.role_id
            WHERE tr.timing_id=t.id AND a.user_id=$2 AND a.status IN ('added','accepted')
          )
        )`;
      }
      const rows = await query<TimingRow>(
        db,
        `SELECT t.*,
                ARRAY(SELECT ta.user_id FROM projects.timing_assignees ta WHERE ta.timing_id=t.id ORDER BY ta.user_id) AS assignee_ids,
                ARRAY(SELECT tr.role_id FROM projects.timing_roles tr WHERE tr.timing_id=t.id ORDER BY tr.role_id) AS role_ids
         FROM projects.timings t
         WHERE t.project_id = $1 ${mineClause}
         ORDER BY t.starts_at`,
        params
      );
      return rows.map(timingDTO);
    },
    async addTiming(input) {
      assertRange(input.startsAt, input.endsAt);
      const roleIds = [...new Set(input.roleIds ?? [])];
      if (roleIds.length) {
        const valid = await query<{ id: string }>(db,
          `SELECT id FROM projects.project_roles WHERE project_id=$1 AND id=ANY($2::uuid[])`,
          [input.projectId, roleIds]);
        if (valid.length !== roleIds.length) throw BadRequest("все роли события должны принадлежать его проекту");
      }
      const row = await one<TimingRow>(
        db,
        `INSERT INTO projects.timings (project_id, title, starts_at, ends_at)
         VALUES ($1,$2,$3,$4) RETURNING *`,
        [input.projectId, input.title, input.startsAt, input.endsAt]
      );
      const assignees = input.assigneeIds ?? [];
      for (const uid of assignees) {
        await query(db, `INSERT INTO projects.timing_assignees (timing_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [row!.id, uid]);
      }
      for (const roleId of roleIds) {
        await query(db, `INSERT INTO projects.timing_roles (timing_id, role_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [row!.id, roleId]);
      }
      return timingDTO({ ...row!, assignee_ids: assignees, role_ids: roleIds });
    },
    async updateTiming(id, input) {
      const existing = await one<TimingRow>(db, `SELECT * FROM projects.timings WHERE id=$1`, [id]);
      if (!existing) throw NotFound("timing", id);
      const startsAt = input.startsAt ?? existing.starts_at.toISOString();
      const endsAt = input.endsAt ?? existing.ends_at.toISOString();
      assertRange(startsAt, endsAt);
      const row = await one<TimingRow>(
        db,
        `UPDATE projects.timings SET title=$2, starts_at=$3, ends_at=$4 WHERE id=$1 RETURNING *`,
        [id, input.title ?? existing.title, startsAt, endsAt]
      );
      return timingDTO((await loadTiming(row!.id))!);
    },
    async setTimingAssignees(timingId, userIds) {
      const timing = await one<TimingRow>(db, `SELECT * FROM projects.timings WHERE id=$1`, [timingId]);
      if (!timing) throw NotFound("timing", timingId);
      const unique = [...new Set(userIds)];
      await tx(async (client) => {
        await query(client, `DELETE FROM projects.timing_assignees WHERE timing_id=$1`, [timingId]);
        for (const uid of unique) {
          await query(client, `INSERT INTO projects.timing_assignees (timing_id, user_id) VALUES ($1,$2)`, [timingId, uid]);
        }
      });
      return timingDTO((await loadTiming(timingId))!);
    },
    async setTimingRoles(timingId, roleIds) {
      const timing = await one<TimingRow>(db, `SELECT * FROM projects.timings WHERE id=$1`, [timingId]);
      if (!timing) throw NotFound("timing", timingId);
      const unique = [...new Set(roleIds)];
      if (unique.length) {
        const valid = await query<{ id: string }>(db,
          `SELECT id FROM projects.project_roles WHERE project_id=$1 AND id=ANY($2::uuid[])`,
          [timing.project_id, unique]);
        if (valid.length !== unique.length) throw BadRequest("все роли события должны принадлежать его проекту");
      }
      await tx(async (client) => {
        await query(client, `DELETE FROM projects.timing_roles WHERE timing_id=$1`, [timingId]);
        for (const roleId of unique) {
          await query(client, `INSERT INTO projects.timing_roles (timing_id, role_id) VALUES ($1,$2)`, [timingId, roleId]);
        }
      });
      return timingDTO((await loadTiming(timingId))!);
    },
    async deleteTiming(id) {
      await query(db, `DELETE FROM projects.timings WHERE id=$1`, [id]);
    },
    async listTasks(projectId, opts) {
      const params: unknown[] = [projectId];
      let mineClause = "";
      if (opts?.forUserId) {
        params.push(opts.forUserId);
        mineClause = `AND (assignee_id IS NULL OR assignee_id = $2)`;
      }
      const rows = await query<ProjectTaskRow>(
        db,
        `SELECT * FROM projects.project_tasks
         WHERE project_id=$1 ${mineClause}
         ORDER BY
           CASE status WHEN 'in_progress' THEN 0 WHEN 'todo' THEN 1 ELSE 2 END,
           created_at`,
        params
      );
      return rows.map(taskDTO);
    },
    async createTask(input) {
      const project = await this.getProject(input.projectId);
      if (!project) throw NotFound("project", input.projectId);
      if (input.timingId) {
        const timing = await one<TimingRow>(db, `SELECT * FROM projects.timings WHERE id=$1 AND project_id=$2`, [input.timingId, input.projectId]);
        if (!timing) throw NotFound("timing", input.timingId);
      }
      const row = await one<ProjectTaskRow>(
        db,
        `INSERT INTO projects.project_tasks (project_id, title, assignee_id, timing_id)
         VALUES ($1,$2,$3,$4) RETURNING *`,
        [input.projectId, input.title, input.assigneeId ?? null, input.timingId ?? null]
      );
      return taskDTO(row!);
    },
    async updateTask(id, input) {
      const existing = await one<ProjectTaskRow>(db, `SELECT * FROM projects.project_tasks WHERE id=$1`, [id]);
      if (!existing) throw NotFound("project task", id);
      const nextStatus = input.status ?? existing.status;
      if (input.timingId) {
        const timing = await one<TimingRow>(db, `SELECT * FROM projects.timings WHERE id=$1 AND project_id=$2`, [input.timingId, existing.project_id]);
        if (!timing) throw NotFound("timing", input.timingId);
      }
      const completedAt =
        nextStatus === "done"
          ? existing.completed_at ?? new Date()
          : null;
      const row = await one<ProjectTaskRow>(
        db,
        `UPDATE projects.project_tasks SET
           title=$2,
           status=$3,
           assignee_id=$4,
           timing_id=$5,
           updated_at=now(),
           completed_at=$6
         WHERE id=$1 RETURNING *`,
        [
          id,
          input.title ?? existing.title,
          nextStatus,
          input.assigneeId === undefined ? existing.assignee_id : input.assigneeId,
          input.timingId === undefined ? existing.timing_id : input.timingId,
          completedAt,
        ]
      );
      return taskDTO(row!);
    },
    async deleteTask(id) {
      const row = await one<{ id: string }>(db, `DELETE FROM projects.project_tasks WHERE id=$1 RETURNING id`, [id]);
      if (!row) throw NotFound("project task", id);
    },
    async listChecklist(projectId) {
      const project = await this.getProject(projectId);
      if (!project) throw NotFound("project", projectId);
      let rows = await loadChecklist(projectId);
      const hasDefault = (item: { group: Projects.ProjectChecklistGroup; title: string }) =>
        rows.some((row) => row.group_key === item.group && row.title === item.title);
      const applicableDefaults = defaultChecklist.filter((item) => !projectServiceSkipsStage(project.serviceMode, item.group));
      const missingDefaults = applicableDefaults.filter((item) => !hasDefault(item));
      if (missingDefaults.length > 0) {
        await tx(async (client) => {
          for (const item of missingDefaults) {
            await query(
              client,
              `INSERT INTO projects.project_checklist (project_id, group_key, title) VALUES ($1,$2,$3)`,
              [projectId, item.group, item.title]
            );
          }
        });
        rows = await loadChecklist(projectId);
      }
      return rows
        .filter((row) => !projectServiceSkipsStage(project.serviceMode, row.group_key))
        .map(checklistDTO);
    },
    async createChecklistItem(input) {
      const project = await this.getProject(input.projectId);
      if (!project) throw NotFound("project", input.projectId);
      const row = await one<ProjectChecklistRow>(
        db,
        `INSERT INTO projects.project_checklist (project_id, group_key, title)
         VALUES ($1,$2,$3) RETURNING *`,
        [input.projectId, input.group, input.title]
      );
      return checklistDTO(row!);
    },
    async updateChecklistItem(id, input) {
      const existing = await one<ProjectChecklistRow>(db, `SELECT * FROM projects.project_checklist WHERE id=$1`, [id]);
      if (!existing) throw NotFound("project checklist item", id);
      const done = input.done ?? existing.done;
      const row = await one<ProjectChecklistRow>(
        db,
        `UPDATE projects.project_checklist SET
           group_key=$2,
           title=$3,
           done=$4,
           done_by_user_id=$5,
           done_at=$6
         WHERE id=$1 RETURNING *`,
        [
          id,
          input.group ?? existing.group_key,
          input.title ?? existing.title,
          done,
          done ? (input.actorId ?? existing.done_by_user_id) : null,
          done ? (existing.done_at ?? new Date()) : null,
        ]
      );
      return checklistDTO(row!);
    },
    async deleteChecklistItem(id) {
      const row = await one<{ id: string }>(db, `DELETE FROM projects.project_checklist WHERE id=$1 RETURNING id`, [id]);
      if (!row) throw NotFound("project checklist item", id);
    },
    async listProjectRoles(projectId) {
      const project = await this.getProject(projectId);
      if (!project) throw NotFound("project", projectId);
      const rows = await query<ProjectRoleRow>(
        db,
        `SELECT r.*,
                bounds.event_starts_at, bounds.event_ends_at,
                p.starts_at AS project_starts_at, p.ends_at AS project_ends_at
         FROM projects.project_roles r
         JOIN projects.projects p ON p.id=r.project_id
         LEFT JOIN LATERAL (
           SELECT MIN(t.starts_at) AS event_starts_at, MAX(t.ends_at) AS event_ends_at
           FROM projects.timing_roles tr
           JOIN projects.timings t ON t.id=tr.timing_id
           WHERE tr.role_id=r.id
         ) bounds ON true
         WHERE r.project_id=$1 ORDER BY r.created_at`,
        [projectId]
      );
      return rows.map(projectRoleDTO);
    },
    async createProjectRole(input) {
      const project = await this.getProject(input.projectId);
      if (!project) throw NotFound("project", input.projectId);
      const startsAt = input.startsAt ?? null;
      const endsAt = input.endsAt ?? null;
      assertRange(startsAt, endsAt);
      const row = await one<ProjectRoleRow>(
        db,
        `INSERT INTO projects.project_roles (project_id, title, comment, required_count, rate_eur, starts_at, ends_at, dress_code_enabled)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [input.projectId, input.title.trim(), input.comment?.trim() || null, input.requiredCount, input.rateEUR ?? null, startsAt, endsAt, input.dressCodeEnabled ?? false]
      );
      const dto = projectRoleDTO((await loadProjectRole(row!.id))!);
      await bus.publish({ type: "project.role.updated", projectId: input.projectId, roleId: dto.id, at: new Date().toISOString() });
      return dto;
    },
    async updateProjectRole(id, input) {
      const existing = await one<ProjectRoleRow>(db, `SELECT * FROM projects.project_roles WHERE id=$1`, [id]);
      if (!existing) throw NotFound("project role", id);
      const nextTitle = input.title === undefined ? existing.title : input.title.trim();
      const nextComment = input.comment === undefined ? existing.comment : input.comment?.trim() || null;
      const nextRequiredCount = input.requiredCount ?? existing.required_count;
      const nextRateEUR = input.rateEUR === undefined ? existing.rate_eur : input.rateEUR;
      const nextStartsAt = input.startsAt === undefined ? existing.starts_at?.toISOString() ?? null : input.startsAt;
      const nextEndsAt = input.endsAt === undefined ? existing.ends_at?.toISOString() ?? null : input.endsAt;
      assertRange(nextStartsAt, nextEndsAt);
      let row: ProjectRoleRow | null = null;
      await tx(async (client) => {
        row = await one<ProjectRoleRow>(
          client,
          `UPDATE projects.project_roles SET
             title=$2,
             comment=$3,
             required_count=$4,
             rate_eur=$5,
             starts_at=$6,
             ends_at=$7,
             dress_code_enabled=$8
           WHERE id=$1 RETURNING *`,
          [id, nextTitle, nextComment, nextRequiredCount, nextRateEUR, nextStartsAt, nextEndsAt, input.dressCodeEnabled ?? existing.dress_code_enabled]
        );
        await query(
          client,
          `UPDATE projects.assignments SET role_note=$2, rate_eur=$3, dress_code_enabled=$4 WHERE role_id=$1`,
          [id, nextTitle, nextRateEUR, input.dressCodeEnabled ?? existing.dress_code_enabled]
        );
        const cancelled = await cancelOverflowInvites(client, id);
        await publishCancelled(cancelled, "role_filled");
      });
      if (input.dressCodeEnabled !== undefined && input.dressCodeEnabled !== existing.dress_code_enabled) {
        await bus.publish({ type: "project.dress_code.changed", projectId: existing.project_id, roleId: id, at: new Date().toISOString() });
      }
      if (input.title !== undefined || input.comment !== undefined || input.rateEUR !== undefined || input.startsAt !== undefined || input.endsAt !== undefined) {
        await bus.publish({ type: "project.role.updated", projectId: existing.project_id, roleId: id, at: new Date().toISOString() });
      }
      return projectRoleDTO((await loadProjectRole(row!.id))!);
    },
    async deleteProjectRole(id) {
      const existing = await one<ProjectRoleRow>(db, `SELECT * FROM projects.project_roles WHERE id=$1`, [id]);
      if (!existing) throw NotFound("project role", id);
      const { removedAssignments, unassignments } = await tx(async (client) => {
        await one<ProjectRow>(client, "SELECT * FROM projects.projects WHERE id=$1 FOR UPDATE", [existing.project_id]);
        const current = await one<ProjectRoleRow>(client, "SELECT * FROM projects.project_roles WHERE id=$1 FOR UPDATE", [id]);
        if (!current) throw NotFound("project role", id);
        const removedAssignments = await query<AssignmentRow>(client, "DELETE FROM projects.assignments WHERE role_id=$1 RETURNING *", [id]);
        await query(client, `DELETE FROM projects.project_roles WHERE id=$1`, [id]);
        const activeByUser = new Map(
          removedAssignments.filter(a => a.status === "added" || a.status === "accepted").map(a => [a.user_id, a])
        );
        const unassignments: Projects.ProjectUnassignedEvent[] = [];
        for (const assignment of activeByUser.values()) {
          unassignments.push(await classifyUnassignment(client, { ...assignment, role_note: current.title }));
        }
        return { removedAssignments, unassignments };
      });
      await publishCancelled(removedAssignments.filter((a) => a.status === "invited"), "role_removed");
      for (const event of unassignments) await bus.publish(event);
      await bus.publish({ type: "project.role.updated", projectId: existing.project_id, roleId: id, at: new Date().toISOString() });
    },
    async listAssignments(projectId) {
      const rows = await query<AssignmentRow>(
        db,
        `SELECT * FROM projects.assignments WHERE project_id=$1 ORDER BY created_at`,
        [projectId]
      );
      return rows.map(assignmentDTO);
    },
    async getAssignment(id) {
      const row = await one<AssignmentRow>(db, `SELECT * FROM projects.assignments WHERE id=$1`, [id]);
      return row ? assignmentDTO(row) : null;
    },
    async updateAssignment(id, input) {
      if (input.dressCodeEnabled !== undefined) throw BadRequest("дресс-код настраивается для роли");
      const row = await one<AssignmentRow>(db, `UPDATE projects.assignments SET paid_eur=COALESCE($2,paid_eur) WHERE id=$1 RETURNING *`, [id,input.paidEUR??null]);
      if (!row) throw NotFound("assignment", id);
      if (input.paidEUR !== undefined) await bus.publish({ type: "project.assignment.payment.updated", projectId: row.project_id, assignmentId: id, at: new Date().toISOString() });
      return assignmentDTO(row);
    },
    async addAssignment(input) {
      const project = await this.getProject(input.projectId);
      if (!project) throw NotFound("project", input.projectId);
      if (project.status === "cancelled") throw BadRequest("мероприятие отменено");
      let role: ProjectRoleRow | null = null;
      if (input.roleId) {
        role = await one<ProjectRoleRow>(db, `SELECT * FROM projects.project_roles WHERE id=$1 AND project_id=$2`, [input.roleId, input.projectId]);
        if (!role) throw NotFound("project role", input.roleId);
        if (await roleFilled(db, role.id)) throw Conflict("роль уже закрыта");
      }
      const duplicateAssignment = await one<AssignmentRow>(
        db,
        `SELECT * FROM projects.assignments
         WHERE project_id=$1 AND user_id=$2
           AND role_id IS NOT DISTINCT FROM $3::uuid
           AND status IN ('added','accepted','invited')
         LIMIT 1`,
        [input.projectId, input.userId, input.roleId ?? null]
      );
      if (duplicateAssignment) throw Conflict("человек уже добавлен или приглашён на эту роль");
      const status: Projects.AssignmentStatus = input.invite ? "invited" : "added";
      const roleNote = role?.title ?? input.roleNote ?? null;
      const rateEUR = role?.rate_eur === undefined ? (input.rateEUR ?? null) : role.rate_eur;
      const row = await tx(async (client) => {
        const currentProject = await one<ProjectRow>(client, `SELECT * FROM projects.projects WHERE id=$1 FOR UPDATE`, [input.projectId]);
        if (currentProject?.status === "cancelled") throw BadRequest("мероприятие отменено");
        return one<AssignmentRow>(
        client,
        `INSERT INTO projects.assignments (project_id, role_id, user_id, role_note, status, rate_eur, invited_by, dress_code_enabled)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [input.projectId, input.roleId ?? null, input.userId, roleNote, status, rateEUR, input.invitedByUserId ?? null, role?.dress_code_enabled ?? false]
      );
      });
      if (row?.role_id && status === "added") {
        let cancelled: AssignmentRow[] = [];
        await tx(async (client) => {
          cancelled = await cancelOverflowInvites(client, row!.role_id!, row!.id);
        });
        await publishCancelled(cancelled, "role_filled");
      }
      const at = new Date().toISOString();
      if (input.invite) {
        // Invited: a Telegram invite goes out; no "assigned" notice yet.
        await bus.publish({ type: "project.invited", projectId: input.projectId, userId: input.userId, assignmentId: row!.id, at });
      } else {
        await bus.publish({ type: "project.assigned", projectId: input.projectId, userId: input.userId, at });
      }
      return assignmentDTO(row!);
    },
    async recordAssignmentTelegramMessage(id, chatId, messageId) {
      await query(
        db,
        `UPDATE projects.assignments SET telegram_chat_id=$2, telegram_message_id=$3 WHERE id=$1`,
        [id, chatId, messageId]
      );
    },
    async removeAssignment(id) {
      const existing = await one<AssignmentRow>(db, `SELECT * FROM projects.assignments WHERE id=$1`, [id]);
      if (!existing) throw NotFound("assignment", id);
      const { row, event } = await tx(async (client) => {
        await one<ProjectRow>(client, "SELECT * FROM projects.projects WHERE id=$1 FOR UPDATE", [existing.project_id]);
        // Read the actual status at deletion, not the possibly stale status
        // before acquiring the lock (the invite may just have been answered).
        const row = await one<AssignmentRow>(client, "DELETE FROM projects.assignments WHERE id=$1 RETURNING *", [id]);
        if (!row) throw NotFound("assignment", id);
        const role = row.role_id ? await one<ProjectRoleRow>(client, "SELECT * FROM projects.project_roles WHERE id=$1", [row.role_id]) : null;
        const snapshot = { ...row, role_note: role?.title ?? row.role_note };
        const event = row.status === "added" || row.status === "accepted"
          ? await classifyUnassignment(client, snapshot)
          : null;
        return { row: snapshot, event };
      });
      if (event) await bus.publish(event);
      else if (row.status === "invited") await publishCancelled([row], "assignment_removed");
      // Declined/cancelled entries are only historical candidates. Removing
      // one is not removing an employee from a role or a project.
    },
    async respondToInvite(assignmentId, accept, byUserId) {
      const row = await one<AssignmentRow>(db, `SELECT * FROM projects.assignments WHERE id=$1`, [assignmentId]);
      if (!row) throw NotFound("assignment", assignmentId);
      if (row.user_id !== byUserId) throw BadRequest("это приглашение адресовано не вам");
      let updated: AssignmentRow | undefined;
      let cancelledRoleRows: AssignmentRow[] = [];
      let ownCancelReason: Projects.InviteCancelledEvent["reason"] = "role_filled";
      await tx(async (client) => {
        const project = await one<ProjectRow>(client, `SELECT * FROM projects.projects WHERE id=$1 FOR UPDATE`, [row.project_id]);
        if (project?.status === "cancelled") throw BadRequest("мероприятие отменено");
        const current = await one<AssignmentRow>(client, `SELECT * FROM projects.assignments WHERE id=$1 FOR UPDATE`, [assignmentId]);
        if (current?.status !== "invited") throw BadRequest("приглашение уже закрыто");
        if (accept) {
          if (row.role_id && await roleFilled(client, row.role_id, assignmentId)) {
            updated = (await one<AssignmentRow>(
              client,
              `UPDATE projects.assignments SET status='cancelled', responded_at=now() WHERE id=$1 RETURNING *`,
              [assignmentId]
            )) ?? undefined;
            return;
          }
        }
        const status: Projects.AssignmentStatus = accept ? "accepted" : "declined";
        updated = (await one<AssignmentRow>(
          client,
          `UPDATE projects.assignments SET status=$2, responded_at=now() WHERE id=$1 RETURNING *`,
          [assignmentId, status]
        )) ?? undefined;
        if (accept) {
          if (row.role_id) {
            cancelledRoleRows = await cancelOverflowInvites(client, row.role_id, assignmentId);
          } else {
            await query(
              client,
              `UPDATE projects.assignments
               SET status='declined', responded_at=now()
               WHERE project_id=$1
                 AND id <> $2
                 AND status='invited'
                 AND COALESCE(role_note, '') = COALESCE($3, '')`,
              [row.project_id, assignmentId, row.role_note]
            );
          }
        }
      });
      if (!updated) throw NotFound("assignment", assignmentId);
      const finalAssignment = updated;
      if (finalAssignment.status === "cancelled") {
        await publishCancelled([finalAssignment], ownCancelReason);
      } else {
        await bus.publish({
          type: "project.invite.responded",
          projectId: row.project_id,
          userId: row.user_id,
          assignmentId,
          accepted: accept,
          at: new Date().toISOString(),
        });
      }
      await publishCancelled(cancelledRoleRows, "role_filled");
      return assignmentDTO(finalAssignment);
    },
    async listProjectsForUser(userId) {
      await activateDueProjects();
      // "My projects" = directly added or accepted invites (not pending/declined).
      const rows = await query<ProjectRow>(
        db,
        `SELECT p.* FROM projects.projects p
         WHERE EXISTS (
           SELECT 1 FROM projects.assignments a
           WHERE a.project_id = p.id AND a.user_id = $1
             AND a.status IN ('added','accepted')
         )
         ORDER BY p.starts_at`,
        [userId]
      );
      return rows.map(projectDTO);
    },
    async listPings(projectId) {
      const rows = await query<ProjectPingRow>(
        db,
        `SELECT * FROM projects.project_pings WHERE project_id=$1 ORDER BY created_at DESC`,
        [projectId]
      );
      return rows.map(pingDTO);
    },
    async createPing(input) {
      const project = await this.getProject(input.projectId);
      if (!project) throw NotFound("project", input.projectId);
      const row = await one<ProjectPingRow>(
        db,
        `INSERT INTO projects.project_pings (project_id, user_id, reminder_id, title, message, created_by_user_id)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [input.projectId, input.userId, input.reminderId ?? null, input.title?.trim() || "Пинг по проекту", input.message?.trim() ?? "", input.createdByUserId ?? null]
      );
      const dto = pingDTO(row!);
      await bus.publish({ type: "project.ping.created", projectId: dto.projectId, pingId: dto.id, userId: dto.userId, at: new Date().toISOString() });
      return dto;
    },
    async respondToPing(id, status, byUserId) {
      const existing = await one<ProjectPingRow>(db, `SELECT * FROM projects.project_pings WHERE id=$1`, [id]);
      if (!existing) throw NotFound("project ping", id);
      if (existing.user_id !== byUserId) throw BadRequest("этот пинг адресован не вам");
      const row = await one<ProjectPingRow>(
        db,
        `UPDATE projects.project_pings
         SET status=$2, responded_at=now()
         WHERE id=$1 RETURNING *`,
        [id, status]
      );
      const dto = pingDTO(row!);
      if (existing.status !== status) {
        await bus.publish({
          type: status === "confirmed" ? "project.ping.confirmed" : "project.ping.declined",
          projectId: dto.projectId,
          pingId: dto.id,
          userId: dto.userId,
          previousStatus: existing.status,
          at: new Date().toISOString(),
        });
      }
      return dto;
    },
    async listReminders(projectId) {
      const rows = await query<ProjectReminderRow>(
        db,
        `SELECT * FROM projects.project_reminders WHERE project_id=$1 ORDER BY offset_minutes DESC, created_at`,
        [projectId]
      );
      return rows.map(reminderDTO);
    },
    async createReminder(input) {
      const project = await this.getProject(input.projectId);
      if (!project) throw NotFound("project", input.projectId);
      const row = await one<ProjectReminderRow>(
        db,
        `INSERT INTO projects.project_reminders
           (project_id, timing_id, offset_minutes, recipient_mode, user_ids, title, note, created_by_user_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [
          input.projectId,
          input.timingId ?? null,
          input.offsetMinutes,
          input.recipientMode ?? "project_team",
          input.userIds ?? [],
          input.title?.trim() || "Напоминание о мероприятии",
          input.note?.trim() || null,
          input.createdByUserId ?? null,
        ]
      );
      return reminderDTO(row!);
    },
    async deleteReminder(id) {
      const row = await one<{ id: string }>(db, `DELETE FROM projects.project_reminders WHERE id=$1 RETURNING id`, [id]);
      if (!row) throw NotFound("project reminder", id);
    },
    async listDueReminders(nowIso) {
      const rows = await query<ProjectReminderRow>(
        db,
        `SELECT r.*
         FROM projects.project_reminders r
         JOIN projects.projects p ON p.id = r.project_id
         LEFT JOIN projects.timings t ON t.id = r.timing_id
         WHERE r.sent_at IS NULL
           AND p.status <> 'cancelled'
           AND COALESCE(t.starts_at, p.starts_at) - (r.offset_minutes || ' minutes')::interval <= $1::timestamptz
         ORDER BY COALESCE(t.starts_at, p.starts_at), r.offset_minutes DESC`,
        [nowIso]
      );
      return rows.map(reminderDTO);
    },
    async markReminderSent(id) {
      await query(db, `UPDATE projects.project_reminders SET sent_at=now() WHERE id=$1`, [id]);
    },

    // ── Contractor equipment (subrent) ──
    async listContractorItems(projectId) {
      const rows = await query<ContractorItemRow>(
        db,
        `SELECT ci.*, co.client_price_eur, co.supplier_price_eur,
          (NOT COALESCE(co.booked,ci.booked) AND ci.received_at IS NULL AND ci.returned_at IS NULL AND co.receipt_completed_at IS NULL AND co.return_completed_at IS NULL AND EXISTS (SELECT 1 FROM projects.requested_equipment sr WHERE sr.converted_contractor_item_id=ci.id)) AS site_planning_only
         FROM projects.contractor_items ci LEFT JOIN projects.contractor_orders co ON co.id=ci.order_id WHERE ci.project_id=$1 ORDER BY ci.created_at`,
        [projectId]
      );
      return rows.map(contractorItemDTO);
    },
    async listContractorItemsByContractor(contractorId) {
      const rows = await query<ContractorItemRow>(
        db,
        `SELECT * FROM projects.contractor_items WHERE contractor_id=$1 ORDER BY created_at DESC LIMIT 50`,
        [contractorId]
      );
      return rows.map(contractorItemDTO);
    },
    async listOpenContractorItems() {
      const rows = await query<ContractorItemRow>(
        db,
        `SELECT ci.*
         FROM projects.contractor_items ci
         LEFT JOIN projects.contractor_orders co ON co.id=ci.order_id
         WHERE ci.kind='equipment'
           AND ci.returned_at IS NULL
           AND (
             (ci.order_id IS NULL AND ci.received_at IS NOT NULL)
             OR (ci.order_id IS NOT NULL AND co.receipt_completed_at IS NOT NULL)
           )
         ORDER BY ci.created_at DESC`
      );
      return rows.map(contractorItemDTO);
    },
    async addContractorItem(input) {
      const row = await one<ContractorItemRow>(
        db,
        `INSERT INTO projects.contractor_items (project_id, contractor_id, kind, pricing_mode, name, qty, price_eur, cost_eur, note, returned_at, paid_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,CASE WHEN $8::numeric=0 THEN now() ELSE NULL END) RETURNING *`,
        [
          input.projectId,
          input.contractorId,
          input.kind ?? "equipment",
          input.pricingMode ?? (input.kind === "delivery" || input.kind === "setup" ? "flat_total" : "per_day"),
          input.name,
          input.qty,
          input.priceEUR,
          input.costEUR,
          input.note ?? null,
          null,
        ]
      );
      const dto = contractorItemDTO(row!);
      await bus.publish({ type: "project.contractor_items.changed", projectId: dto.projectId, contractorId: dto.contractorId, at: new Date().toISOString() });
      return dto;
    },
    async updateContractorItem(id, input) {
      const row = await tx(async client => {
        const existing = await one<ContractorItemRow>(client, `SELECT * FROM projects.contractor_items WHERE id=$1 FOR UPDATE`, [id]);
        if (!existing) throw NotFound("contractor item", id);
        if (existing.order_id) throw BadRequest("пакетный заказ нельзя изменить как ручную позицию");
        const row = await one<ContractorItemRow>(
          client,
          `UPDATE projects.contractor_items SET contractor_id=$2, kind=$3, pricing_mode=$4, name=$5, qty=$6, price_eur=$7, cost_eur=$8, note=$9, booked=$10 WHERE id=$1 RETURNING *`,
          [id, input.contractorId ?? existing.contractor_id, input.kind ?? existing.kind, input.pricingMode ?? existing.pricing_mode, input.name ?? existing.name, input.qty ?? existing.qty, input.priceEUR ?? Number(existing.price_eur), input.costEUR ?? Number(existing.cost_eur), input.note === undefined ? existing.note : input.note, input.booked ?? existing.booked]
        );
        await syncItem(client, existing, row!);
        return row;
      });
      const dto = contractorItemDTO(row!);
      await bus.publish({ type: "project.contractor_items.changed", projectId: dto.projectId, contractorId: dto.contractorId, at: new Date().toISOString() });
      return dto;
    },
    async setContractorItemsBooked(projectId, contractorId, booked) {
      const rows = await query<ContractorItemRow>(
        db,
        `UPDATE projects.contractor_items ci SET booked=$3 WHERE project_id=$1 AND contractor_id=$2 AND NOT EXISTS (SELECT 1 FROM projects.requested_equipment r WHERE r.converted_contractor_item_id=ci.id) RETURNING *`,
        [projectId, contractorId, booked]
      );
      return rows.map(contractorItemDTO);
    },
    async setContractorItemReceived(id, received) {
      const existing = await one<ContractorItemRow & { project_status: Projects.ProjectStatus }>(
        db,
        `SELECT ci.*, p.status AS project_status
         FROM projects.contractor_items ci
         JOIN projects.projects p ON p.id=ci.project_id
         WHERE ci.id=$1`,
        [id]
      );
      if (!existing) throw NotFound("contractor item", id);
      if (existing.order_id) throw BadRequest("приёмка пакетного заказа проводится через оборот подрядчика в Operations");
      if (existing.kind !== "equipment") throw BadRequest("приёмка доступна только для оборудования");
      if (existing.project_status === "cancelled" && received) throw BadRequest("нельзя принять оборудование для отменённого проекта");
      if (existing.returned_at && !received) throw BadRequest("нельзя отменить приёмку после возврата");
      const row = await one<ContractorItemRow>(
        db,
        `UPDATE projects.contractor_items
         SET received_at=CASE WHEN $2 THEN COALESCE(received_at, now()) ELSE NULL END
         WHERE id=$1 RETURNING *`,
        [id, received]
      );
      if (!row) throw NotFound("contractor item", id);
      await bus.publish({ type: "project.contractor_items.changed", projectId: row.project_id, contractorId: row.contractor_id, at: new Date().toISOString() });
      return contractorItemDTO(row);
    },
    async returnContractorItems(projectId, contractorId) {
      const rows = await query<ContractorItemRow>(
        db,
        `UPDATE projects.contractor_items SET returned_at=COALESCE(returned_at, now()) WHERE project_id=$1 AND contractor_id=$2 AND kind='equipment' AND order_id IS NULL AND received_at IS NOT NULL RETURNING *`,
        [projectId, contractorId]
      );
      if (rows.length) {
        await bus.publish({ type: "project.contractor_items.changed", projectId, contractorId, at: new Date().toISOString() });
      }
      return rows.map(contractorItemDTO);
    },
    async setContractorItemsPaid(projectId, contractorId, paid) {
      const rows = await query<ContractorItemRow>(
        db,
        `UPDATE projects.contractor_items ci SET paid_at=CASE WHEN $3 THEN COALESCE(paid_at, now()) ELSE NULL END WHERE project_id=$1 AND contractor_id=$2
         AND NOT (ci.received_at IS NULL AND ci.returned_at IS NULL AND EXISTS (SELECT 1 FROM projects.requested_equipment sr WHERE sr.converted_contractor_item_id=ci.id)
           AND NOT EXISTS (SELECT 1 FROM projects.contractor_orders co WHERE co.id=ci.order_id AND (co.booked OR co.receipt_completed_at IS NOT NULL OR co.return_completed_at IS NOT NULL))) RETURNING *`,
        [projectId, contractorId, paid]
      );
      return rows.map(contractorItemDTO);
    },
    async returnContractorItem(id) {
      const existing=await one<ContractorItemRow>(db,`SELECT * FROM projects.contractor_items WHERE id=$1`,[id]);
      if (!existing) throw NotFound("contractor item", id);
      if(existing?.order_id)throw BadRequest("возврат пакетного заказа проводится через оборот подрядчика в Operations");
      if (!existing.received_at) throw BadRequest("сначала отметьте приёмку оборудования в Operations");
      const row = await one<ContractorItemRow>(
        db,
        `UPDATE projects.contractor_items SET returned_at=COALESCE(returned_at, now()) WHERE id=$1 RETURNING *`,
        [id]
      );
      if (!row) throw NotFound("contractor item", id);
      await bus.publish({ type: "project.contractor_items.changed", projectId: row.project_id, contractorId: row.contractor_id, at: new Date().toISOString() });
      return contractorItemDTO(row);
    },
    async removeContractorItem(id) {
      const existing = await tx(async client => {
        const existing=await one<ContractorItemRow>(client,`SELECT * FROM projects.contractor_items WHERE id=$1 FOR UPDATE`,[id]);
        if (!existing) throw NotFound("contractor item", id);
        if(existing?.order_id)throw BadRequest("пакетный заказ нельзя удалить как ручную позицию");
        await query(client, `DELETE FROM projects.contractor_items WHERE id=$1`, [id]);
        await syncItem(client, existing, null);
        return existing;
      });
      await bus.publish({ type: "project.contractor_items.changed", projectId: existing.project_id, contractorId: existing.contractor_id, at: new Date().toISOString() });
    },
    async contractorDebts() {
      const rows = await query<{ contractor_id: string; debt: string }>(
        db,
        `SELECT ci.contractor_id,
                COALESCE(SUM(COALESCE(co.supplier_price_eur, ci.cost_eur * ci.qty) * CASE
                  WHEN ci.pricing_mode='per_day' THEN COALESCE(GREATEST(1, CEIL(EXTRACT(EPOCH FROM (p.ends_at-p.starts_at))/86400)),1)
                  ELSE 1
                END),0)::text AS debt
         FROM projects.contractor_items ci
         LEFT JOIN projects.contractor_orders co ON co.id=ci.order_id
         JOIN projects.projects p ON p.id=ci.project_id
         WHERE ci.paid_at IS NULL AND p.finance_tracked=true
           AND NOT (NOT COALESCE(co.booked,ci.booked) AND ci.received_at IS NULL AND ci.returned_at IS NULL AND co.receipt_completed_at IS NULL AND co.return_completed_at IS NULL AND EXISTS (SELECT 1 FROM projects.requested_equipment sr WHERE sr.converted_contractor_item_id=ci.id))
         GROUP BY ci.contractor_id`
      );
      return rows
        .map((r) => ({ contractorId: r.contractor_id, debtEUR: Math.round(Number(r.debt) * 100) / 100 }))
        .filter((d) => d.debtEUR > 0);
    },
    async listContractorOrders(projectId) {
      const rows=await query<ContractorOrderRow>(db,`SELECT * FROM projects.contractor_orders WHERE project_id=$1 ORDER BY created_at`,[projectId]);
      return Promise.all(rows.map(row=>contractorOrderDTO(row)));
    },
    async isContractorCatalogItemUsed(catalogItemId) {
      return (await one<{ exists:boolean }>(db, `SELECT EXISTS(SELECT 1 FROM projects.contractor_order_lines WHERE catalog_item_id=$1) AS exists`, [catalogItemId]))?.exists ?? false;
    },
    async createContractorOrder(input) {
      const project = await one<Pick<ProjectRow, "status">>(db, `SELECT status FROM projects.projects WHERE id=$1`, [input.projectId]);
      if (!project) throw NotFound("project", input.projectId);
      if (project.status === "cancelled") throw BadRequest("нельзя создать заказ подрядчику для отменённого проекта");
      if (!input.lines.length) throw BadRequest("добавьте хотя бы одну позицию каталога");
      const catalogItems=await loadContractorCatalogItems(input.lines.map(line=>line.catalogItemId));
      for(const line of input.lines){const item=catalogItems.find(candidate=>candidate.id===line.catalogItemId);if(!item)throw BadRequest(`позиция каталога ${line.catalogItemId} не найдена`);if(item.maxQty!=null&&line.qty>item.maxQty)throw BadRequest(`количество ${line.name} превышает известный максимум ${item.maxQty}`);}
      if (input.fulfillmentMode === "contractor_delivery" && (!input.deliveryAt || !input.pickupAt)) throw BadRequest("для доставки подрядчиком укажите доставку и забор");
      if (input.deliveryAt && input.pickupAt && Date.parse(input.pickupAt) <= Date.parse(input.deliveryAt)) throw BadRequest("забор должен быть позже доставки");
      const created = await tx(client => insertContractorOrderRows(client, input, catalogItems));
      return contractorOrderDTO(created!);
    },
    async updateContractorOrder(id, input) {
      const order = await one<ContractorOrderRow & { project_status: Projects.ProjectStatus }>(db, `SELECT co.*, p.status AS project_status FROM projects.contractor_orders co JOIN projects.projects p ON p.id=co.project_id WHERE co.id=$1`, [id]);
      if (!order) throw NotFound("contractor order", id);
      if (order.project_status === "cancelled") throw BadRequest("нельзя изменить заказ подрядчику для отменённого проекта");
      if (!input.lines.length) throw BadRequest("добавьте хотя бы одну позицию каталога");
      const catalogItems = await loadContractorCatalogItems(input.lines.map(line => line.catalogItemId));
      for (const line of input.lines) {
        const item = catalogItems.find(candidate => candidate.id === line.catalogItemId);
        if (!item) throw BadRequest(`позиция каталога ${line.catalogItemId} не найдена`);
        if (item.maxQty != null && line.qty > item.maxQty) throw BadRequest(`количество ${line.name} превышает известный максимум ${item.maxQty}`);
      }
      if (input.fulfillmentMode === "contractor_delivery" && (!input.deliveryAt || !input.pickupAt)) throw BadRequest("для доставки подрядчиком укажите доставку и забор");
      if (input.deliveryAt && input.pickupAt && Date.parse(input.pickupAt) <= Date.parse(input.deliveryAt)) throw BadRequest("забор должен быть позже доставки");
      const existingLines=await query<ContractorOrderLineRow>(db,`SELECT * FROM projects.contractor_order_lines WHERE order_id=$1 ORDER BY id`,[id]);
      const converted = await one(db, `SELECT 1 FROM projects.requested_equipment r JOIN projects.contractor_items ci ON ci.id=r.converted_contractor_item_id WHERE ci.order_id=$1`, [id]);
      if (converted && (input.contractorId !== order.contractor_id || input.clientPriceEUR !== Number(order.client_price_eur) || input.name.trim() !== order.name || input.lines.length !== existingLines.length || !input.lines.every(line => existingLines.some(existing => existing.catalog_item_id === line.catalogItemId && existing.name === line.name.trim() && Number(existing.qty) === line.qty)))) throw siteAmendmentRequired();
      if (order.receipt_completed_at) {
        const sameOrder = input.contractorId===order.contractor_id && (input.warehouseId??null)===order.warehouse_id && input.name.trim()===order.name && input.fulfillmentMode===order.fulfillment_mode && (input.deliveryAt??null)===(order.delivery_at?.toISOString()??null) && (input.pickupAt??null)===(order.pickup_at?.toISOString()??null) && input.lines.length===existingLines.length && input.lines.every(line=>existingLines.some(existing=>existing.catalog_item_id===line.catalogItemId&&existing.name===line.name.trim()&&Number(existing.qty)===line.qty));
        if (!sameOrder) throw BadRequest("после приёмки можно изменить только цену подрядчика и цену клиенту");
      }
      const updated = await tx(async client => {
        if (converted) await query(client, "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [order.project_id]);
        const before = await one<ContractorItemRow>(client, `SELECT ci.*, co.client_price_eur, co.supplier_price_eur
          FROM projects.contractor_items ci JOIN projects.contractor_orders co ON co.id=ci.order_id WHERE ci.order_id=$1 FOR UPDATE`, [id]);
        if (!before) throw NotFound("contractor item", id);
        if (converted && before.booked && !input.booked && (before.paid_at || await hasSupplierPayment?.(client, order.project_id, order.contractor_id))) throw Conflict("Reconcile supplier payment before unbooking");
        let deliveryTimingId = order.delivery_timing_id;
        let pickupTimingId = order.pickup_timing_id;
        if (order.receipt_completed_at) {
          // A closed turnover permits only the two prices, even when an older
          // editor sends all fields (including a default booked=false).
          const row = await one<ContractorOrderRow>(client,
            `UPDATE projects.contractor_orders SET client_price_eur=$2, supplier_price_eur=$3 WHERE id=$1 RETURNING *`,
            [id, input.clientPriceEUR, input.supplierPriceEUR]);
          await query(client, `UPDATE projects.contractor_items SET price_eur=$2::numeric/qty, cost_eur=$3::numeric/qty WHERE id=$1`,
            [before.id, row!.client_price_eur, row!.supplier_price_eur]);
          await syncItem(client, before, { ...before, client_price_eur: row!.client_price_eur, supplier_price_eur: row!.supplier_price_eur });
          return row;
        } else if (input.fulfillmentMode === "contractor_delivery") {
          const deliveryEnd = new Date(Date.parse(input.deliveryAt!) + 30 * 60_000).toISOString();
          const pickupEnd = new Date(Date.parse(input.pickupAt!) + 30 * 60_000).toISOString();
          if (deliveryTimingId) await query(client, `UPDATE projects.timings SET title=$2, starts_at=$3, ends_at=$4 WHERE id=$1`, [deliveryTimingId, `Доставка подрядчика: ${input.name.trim()}`, input.deliveryAt, deliveryEnd]);
          else deliveryTimingId = (await one<{id:string}>(client, `INSERT INTO projects.timings (project_id,title,starts_at,ends_at) VALUES ($1,$2,$3,$4) RETURNING id`, [order.project_id, `Доставка подрядчика: ${input.name.trim()}`, input.deliveryAt, deliveryEnd]))!.id;
          if (pickupTimingId) await query(client, `UPDATE projects.timings SET title=$2, starts_at=$3, ends_at=$4 WHERE id=$1`, [pickupTimingId, `Забор подрядчика: ${input.name.trim()}`, input.pickupAt, pickupEnd]);
          else pickupTimingId = (await one<{id:string}>(client, `INSERT INTO projects.timings (project_id,title,starts_at,ends_at) VALUES ($1,$2,$3,$4) RETURNING id`, [order.project_id, `Забор подрядчика: ${input.name.trim()}`, input.pickupAt, pickupEnd]))!.id;
        } else {
          if (deliveryTimingId) await query(client, `DELETE FROM projects.timings WHERE id=$1`, [deliveryTimingId]);
          if (pickupTimingId) await query(client, `DELETE FROM projects.timings WHERE id=$1`, [pickupTimingId]);
          deliveryTimingId = null;
          pickupTimingId = null;
        }
        const row = await one<ContractorOrderRow>(client, `UPDATE projects.contractor_orders SET contractor_id=$2, warehouse_id=$3, name=$4, fulfillment_mode=$5, supplier_price_eur=$6, client_price_eur=$7, delivery_at=$8, pickup_at=$9, booked=$10, delivery_timing_id=$11, pickup_timing_id=$12 WHERE id=$1 RETURNING *`, [id, input.contractorId, input.warehouseId ?? null, input.name.trim(), input.fulfillmentMode, input.supplierPriceEUR, input.clientPriceEUR, input.deliveryAt ?? null, input.pickupAt ?? null, input.booked ?? false, deliveryTimingId, pickupTimingId]);
        const totalQty=input.lines.reduce((sum,line)=>sum+line.qty,0);
        const after = await one<ContractorItemRow>(client, `UPDATE projects.contractor_items SET contractor_id=$2, name=$3, qty=$4, price_eur=$5, cost_eur=$6, note=$7, booked=$8 WHERE order_id=$1 RETURNING *`, [id, input.contractorId, input.name.trim(), totalQty, input.clientPriceEUR/totalQty, input.supplierPriceEUR/totalQty, null, input.booked ?? false]);
        await syncItem(client, before, { ...after!, client_price_eur: row!.client_price_eur, supplier_price_eur: row!.supplier_price_eur });
        if (!order.receipt_completed_at && !converted) {
          await query(client, `DELETE FROM projects.contractor_order_lines WHERE order_id=$1`, [id]);
          for (const line of input.lines) {
            const catalogItem = catalogItems.find(item => item.id === line.catalogItemId)!;
            await query(client, `INSERT INTO projects.contractor_order_lines (order_id,catalog_item_id,name,note,qty) VALUES ($1,$2,$3,$4,$5)`, [id, line.catalogItemId, line.name.trim(), catalogItem.note, line.qty]);
          }
        }
        return row;
      });
      const item = await one<ContractorItemRow>(db, `SELECT * FROM projects.contractor_items WHERE order_id=$1`, [id]);
      if (item) await bus.publish({ type: "project.contractor_items.changed", projectId: item.project_id, contractorId: item.contractor_id, at: new Date().toISOString() });
      return contractorOrderDTO(updated!);
    },
    async setSiteContractorOrderBooked(id, booked) {
      const updated = await tx(async client => {
        const initial = await one<{ project_id: string }>(client, "SELECT project_id FROM projects.contractor_orders WHERE id=$1", [id]);
        if (!initial) throw NotFound("contractor order", id);
        // Same project finance lock as manual conversion and payments. Never changes either amount.
        await query(client, "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [initial.project_id]);
        const order = await one<ContractorOrderRow & { project_status: string }>(client, `SELECT co.*,p.status AS project_status FROM projects.contractor_orders co JOIN projects.projects p ON p.id=co.project_id WHERE co.id=$1 FOR UPDATE OF co`, [id]);
        if (!order || !await one(client, `SELECT 1 FROM projects.requested_equipment r JOIN projects.contractor_items ci ON ci.id=r.converted_contractor_item_id WHERE ci.order_id=$1`, [id])) throw NotFound("converted site contractor order", id);
        if (order.project_status === "cancelled" || order.receipt_completed_at || order.return_completed_at) throw Conflict("Заказ уже закрыт или отменён");
        const item = await one<ContractorItemRow>(client, "SELECT * FROM projects.contractor_items WHERE order_id=$1 FOR UPDATE", [id]);
        if (!item) throw NotFound("contractor item", id);
        if (!booked && order.booked && (item.paid_at && Number(order.supplier_price_eur) > 0 || await hasSupplierPayment?.(client, order.project_id, order.contractor_id))) throw Conflict("Подрядчику уже оплачено; сначала сверка оплаты");
        await query(client, "UPDATE projects.contractor_items SET booked=$2 WHERE order_id=$1", [id, booked]);
        return one<ContractorOrderRow>(client, "UPDATE projects.contractor_orders SET booked=$2 WHERE id=$1 RETURNING *", [id, booked]);
      });
      const item = await one<ContractorItemRow>(db, "SELECT * FROM projects.contractor_items WHERE order_id=$1", [id]);
      if (item) await bus.publish({ type: "project.contractor_items.changed", projectId: item.project_id, contractorId: item.contractor_id, at: new Date().toISOString() });
      return contractorOrderDTO(updated!);
    },
    async setContractorOrderLineReceived(orderId,lineId,received) {
      const order=await one<ContractorOrderRow & { project_status: Projects.ProjectStatus }>(db,`SELECT co.*, p.status AS project_status FROM projects.contractor_orders co JOIN projects.projects p ON p.id=co.project_id WHERE co.id=$1`,[orderId]);
      if (!order) throw NotFound("contractor order",orderId);
      if (order.project_status === "cancelled") throw BadRequest("нельзя проводить приёмку для отменённого проекта");
      if (order.receipt_completed_at) throw BadRequest("приёмка уже завершена");
      const line=await one<ContractorOrderLineRow>(db,`UPDATE projects.contractor_order_lines SET received_at=CASE WHEN $3 THEN COALESCE(received_at,now()) ELSE NULL END WHERE id=$1 AND order_id=$2 RETURNING *`,[lineId,orderId,received]);
      if (!line) throw NotFound("contractor order line",lineId);
      return contractorOrderDTO(order);
    },
    async completeContractorOrderReceipt(orderId) {
      const order=await one<Pick<ContractorOrderRow, "id"> & { project_status: Projects.ProjectStatus }>(db,`SELECT co.id, p.status AS project_status FROM projects.contractor_orders co JOIN projects.projects p ON p.id=co.project_id WHERE co.id=$1`,[orderId]);
      if (!order) throw NotFound("contractor order",orderId);
      if (order.project_status === "cancelled") throw BadRequest("нельзя проводить приёмку для отменённого проекта");
      const missing=await one<{count:string}>(db,`SELECT COUNT(*)::text AS count FROM projects.contractor_order_lines WHERE order_id=$1 AND received_at IS NULL`,[orderId]);
      if (Number(missing?.count??0)>0) throw BadRequest("сначала примите каждую позицию");
      const row=await one<ContractorOrderRow>(db,`UPDATE projects.contractor_orders SET receipt_completed_at=COALESCE(receipt_completed_at,now()) WHERE id=$1 RETURNING *`,[orderId]);
      if (!row) throw NotFound("contractor order",orderId);
      return contractorOrderDTO(row);
    },
    async setContractorOrderLineReturned(orderId,lineId,returned) {
      const order=await one<ContractorOrderRow>(db,`SELECT * FROM projects.contractor_orders WHERE id=$1`,[orderId]);
      if (!order) throw NotFound("contractor order",orderId);
      if (!order.receipt_completed_at) throw BadRequest("сначала завершите приёмку");
      if (order.return_completed_at) throw BadRequest("возврат уже завершён");
      const line=await one<ContractorOrderLineRow>(db,`UPDATE projects.contractor_order_lines SET returned_at=CASE WHEN $3 THEN COALESCE(returned_at,now()) ELSE NULL END WHERE id=$1 AND order_id=$2 RETURNING *`,[lineId,orderId,returned]);
      if (!line) throw NotFound("contractor order line",lineId);
      return contractorOrderDTO(order);
    },
    async completeContractorOrderReturn(orderId) {
      const missing=await one<{count:string}>(db,`SELECT COUNT(*)::text AS count FROM projects.contractor_order_lines WHERE order_id=$1 AND returned_at IS NULL`,[orderId]);
      if (Number(missing?.count??0)>0) throw BadRequest("сначала верните каждую позицию");
      const row=await one<ContractorOrderRow>(db,`UPDATE projects.contractor_orders SET return_completed_at=COALESCE(return_completed_at,now()) WHERE id=$1 RETURNING *`,[orderId]);
      if (!row) throw NotFound("contractor order",orderId);
      const item=await one<ContractorItemRow>(db,`UPDATE projects.contractor_items SET returned_at=COALESCE(returned_at,now()) WHERE order_id=$1 RETURNING *`,[orderId]);
      if (item) await bus.publish({type:"project.contractor_items.changed",projectId:item.project_id,contractorId:item.contractor_id,at:new Date().toISOString()});
      return contractorOrderDTO(row);
    },

    // ── Problems ──
    async listProblemsReadOnly() {
      const rows = await query<ProblemRow>(db, `SELECT * FROM projects.problems WHERE resolved=false ORDER BY created_at DESC`);
      return rows.map(problemDTO);
    },
    async listProblems(opts) {
      await syncAllReservationAvailabilityProblems();
      const rows = await query<ProblemRow>(
        db,
        opts?.includeResolved
          ? `SELECT * FROM projects.problems ORDER BY created_at DESC`
          : `SELECT * FROM projects.problems WHERE resolved=false ORDER BY created_at DESC`
      );
      return rows.map(problemDTO);
    },
    async resolveProblem(id) {
      await query(db, `UPDATE projects.problems SET resolved=true, resolved_at=now() WHERE id=$1`, [id]);
    },
  };
  return Object.assign(service, { siteConversion: createProjectSiteConversion({ lockModels: lockAllocationModels, availability: computeReservationAvailability, reserve: insertReservation, contractor: insertContractorOrderRows }) });
}

// Re-exported so the seed/tests can build ISO ranges consistently.
export type { ISODateTime };
