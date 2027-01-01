export * from "./common.js";
export * as Equipment from "./equipment.js";
export * as Projects from "./projects.js";
export * as Finance from "./finance.js";
export * as People from "./people.js";
export * as Venues from "./venues.js";
export * as Plans from "./planExports.js";
export * as Notifications from "./notifications.js";
export * as Catalog from "./catalog.js";
export * as Operations from "./operations.js";
export * as Audit from "./audit.js";
export * as Transport from "./transport.js";
export * as AppSettings from "./appSettings.js";
export * as Contractors from "./contractors.js";
export * as Supplies from "./supplies.js";
export * as SiteIntegration from "./siteIntegration.js";

// Runtime constants surfaced at top level for convenience (route validation).
export { UNIT_STATUSES } from "./equipment.js";
export { SITE_CLIENT_LABEL, OPERATION_UNIT_MARK_STATUSES, PROJECT_CHECKLIST_GROUPS, PROJECT_STATUSES, PROJECT_WORKFLOW_STATUSES, PROJECT_TASK_STATUSES, projectRentalDays, projectServiceSkipsStage } from "./projects.js";
export { PLAN_LAYERS } from "./plans.js";
export { ADVANCED_NOTIFICATION_EVENTS, NOTIFICATION_KINDS } from "./notifications.js";
export { amountAfterDiscountEUR, belgradeDate, belgradeDayStart, buildProfitSeries, discountAmountEUR, clientInvoiceLineVisible, clientEstimateLineVisible } from "./finance.js";
export { DATE_FORMATS, DEFAULT_DATE_TIME_SETTINGS, DEFAULT_PROJECT_NAME_TEMPLATE, SEVER_TIME_ZONE, formatDateValue, formatTimeValue, formatDateTimeValue, formatDateRangeValue, formatProjectName } from "./appSettings.js";

// Apex is a read-only aggregator over other modules — its DTO lives here too.
import type { Problem, ID, ISODateTime } from "./common.js";
import type { ProjectDTO } from "./projects.js";
import type { ProjectFinanceDTO } from "./finance.js";
import type { Currency } from "./common.js";

export interface ApexRentalRow {
  project: ProjectDTO;
  clientName: string;
  unitsOnProject: number;
  finance: ProjectFinanceDTO | null;
}

export interface ApexDashboardDTO {
  generatedAt: ISODateTime;
  current: ApexRentalRow[];
  upcoming: ApexRentalRow[];
  problems: Problem[];
  debts: { projectId: ID; projectName: string; clientName: string; debtEUR: number }[];
  financeSummary: ApexFinanceSummaryDTO;
}

export interface ApexFinanceSummaryDTO {
  revenueEUR: number;
  paidEUR: number;
  clientDebtEUR: number;
  recordedCostEUR: number;
  contractorDebtEUR: number;
  profitAfterRecordedCostEUR: number;
  accountBalances: { currency: Currency; balance: number }[];
}

// ── "Сегодня" (design v2): B1 summary, B6 quick actions, B7 activity ──────────
export type TodayDirectionKey = "projects" | "warehouse" | "people" | "money";
/** Where a Today item leads. `kind` picks the section, `tab` the tab inside it, `filter` a list filter. */
export type TodayRefKind = "project" | "problem" | "warehouse" | "debt" | "people" | "venues" | "finance" | "projects";
export interface TodayRef { kind: TodayRefKind; id?: ID; tab?: string; filter?: string }
/** risk = needs a decision, none = no data to judge, ok = fine. */
export type TodaySeverity = "risk" | "ok" | "none";
export interface TodayItemDTO { title: string; detail: string; severity: TodaySeverity; ref: TodayRef }
export interface TodayDirectionDTO { state: "risk" | "ok" | "none"; count: number; items: TodayItemDTO[] }
export interface TodayProblemDTO extends Problem { /** Start of the linked upcoming project, otherwise null. */ dueAt: ISODateTime | null; /** True when the owner may close it from Today (losses only: the existing "hide" action). */ closable: boolean }
export interface TodayEventLineDTO { kind: "risk" | "none"; text: string }
/** A project starting within the next 10 days. `date` is the Europe/Belgrade day (YYYY-MM-DD), `time` is HH:MM. */
export interface TodayEventDTO { date: string; time: string; title: string; place: string; lines: TodayEventLineDTO[]; ref: TodayRef }
/** One readiness chip of the next project; `ok=false` is shown orange with the deadline in `value`. */
export interface TodayReadinessDTO { label: string; value: string; ok: boolean; tip: string }
export interface TodayNextProjectDTO { title: string; /** Human phrase, e.g. "завтра 07:00". */ when: string; projectId: ID; primaryAction: { label: string; ref: TodayRef } }
export interface TodayDTO {
  generatedAt?: ISODateTime;
  directions: Record<TodayDirectionKey, TodayDirectionDTO>;
  nextProject: TodayNextProjectDTO | null;
  readiness: TodayReadinessDTO[];
  /** Projects starting within the next 10 days. */
  events: TodayEventDTO[];
  /** Open problems with deadlines (used by Projects · Problems; not drawn on Today). */
  problems?: TodayProblemDTO[];
}
export interface TodayQuickActionDTO { title: string; subtitle: string; ref: TodayRef }
export interface ActivityActorDTO { name: string; initials: string }
export interface ActivityItemDTO { at: ISODateTime; actor: ActivityActorDTO | null; title: string; context: string; kind: "ok" | "risk" | "info" }
