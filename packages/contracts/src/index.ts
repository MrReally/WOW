export * from "./common.js";
export * as Equipment from "./equipment.js";
export * as Projects from "./projects.js";
export * as Finance from "./finance.js";
export * as People from "./people.js";
export * as Venues from "./venues.js";
export * as Plans from "./plans.js";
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
export { OPERATION_UNIT_MARK_STATUSES, PROJECT_CHECKLIST_GROUPS, PROJECT_STATUSES, PROJECT_WORKFLOW_STATUSES, PROJECT_TASK_STATUSES, projectRentalDays, projectServiceSkipsStage } from "./projects.js";
export { PLAN_LAYERS } from "./plans.js";
export { ADVANCED_NOTIFICATION_EVENTS, NOTIFICATION_KINDS } from "./notifications.js";
export { amountAfterDiscountEUR, discountAmountEUR } from "./finance.js";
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
import type { ProblemSeverity } from "./common.js";

export type TodayDirectionKey = "projects" | "warehouse" | "people" | "money";
export type TodayRefKind = "project" | "problem" | "warehouse" | "debt" | "people";
export interface TodayRef { kind: TodayRefKind; id: ID; tab?: string }
export interface TodayItemDTO { title: string; detail: string; severity: ProblemSeverity; /** Deadline for fixing it; null when none can be derived. */ dueAt: ISODateTime | null; ref: TodayRef }
export interface TodayDirectionDTO { state: "risk" | "ok" | "none"; count: number; items: TodayItemDTO[] }
export interface TodayProblemDTO extends Problem { /** Start of the linked upcoming project, otherwise null. */ dueAt: ISODateTime | null; /** True when the owner may close it from Today (losses only: the existing "hide" action). */ closable: boolean }
export interface TodayEventDTO { projectId: ID; name: string; startsAt: ISODateTime; endsAt: ISODateTime | null; venueId: ID | null; /** One-line problem, or null. */ problem: string | null }
export interface TodayReadinessDTO { key: "equipment" | "crew"; done: number; total: number }
export interface TodayDTO {
  generatedAt: ISODateTime;
  directions: Record<TodayDirectionKey, TodayDirectionDTO>;
  nextProject: { id: ID; name: string; clientName: string; startsAt: ISODateTime } | null;
  readiness: TodayReadinessDTO[];
  /** Projects starting within the next 10 days. */
  events: TodayEventDTO[];
  problems: TodayProblemDTO[];
}
export interface TodayQuickActionDTO { title: string; subtitle: string; ref: TodayRef }
export interface ActivityItemDTO { at: ISODateTime; actor: string | null; title: string; context: string }