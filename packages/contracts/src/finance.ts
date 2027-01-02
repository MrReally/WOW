import type { Currency, ID, ISODateTime } from "./common.js";

// ── FX rates (entered manually in Settings) ──────────────────────────────────

export interface FxRateDTO {
  currency: Currency;
  rateToEUR: number; // 1 unit of `currency` = rateToEUR EUR
  updatedAt: ISODateTime;
}

// ── Accounts (multi-currency) ────────────────────────────────────────────────

export interface AccountDTO {
  id: ID;
  name: string;
  currency: Currency;
  /** Balance in the account's own currency. */
  balance: number;
  createdAt: ISODateTime;
}

export interface UpdateAccountInput {
  name: string;
}

// ── Transactions (FX snapshot frozen at creation) ────────────────────────────

export type TxKind = "income" | "expense";
export interface TransactionCategoryDTO { id: ID; name: string; kind: TxKind; semantic: TxCategory; active: boolean }
export interface CreateTransferInput { requestKey: ID; fromAccountId: ID; toAccountId: ID; amount: number; receivedAmount: number; note?: string | null; createdByUserId?: ID | null }
export type TxCategory =
  | "rental_revenue"
  | "prepayment"
  | "debt_settlement"
  | "purchase"
  | "repair"
  | "salary"
  | "adjustment"
  | "other";

export interface ProjectLinkInput {
  projectId: ID | null;
  expectedProjectId: ID | null;
  expectedUpdatedAt: string | null;
  includedInEstimate: boolean;
}

export interface TransactionDTO {
  id: ID;
  /** Cash expense already represented in the project estimate. */
  includedInEstimate?: boolean;
  /** Explicit linkage to the manual estimate row, never inferred. */
  estimateLineId?: ID | null;
  canRelinkProject?: boolean;
  /** Original operation replaced by this correction; null for ordinary entries. */
  replacesTransactionId?: ID | null;
  accountId: ID;
  projectId: ID | null;
  /** When attributing revenue to a unit's payback. */
  unitId: ID | null;
  /** Opaque project assignment id for a crew payout. */
  assignmentId: ID | null;
  /** Opaque contractor id for a vendor payout. */
  contractorId: ID | null;
  kind: TxKind;
  category: TxCategory;
  categoryId?: ID | null;
  categoryName?: string | null;
  transferId?: ID | null;
  amount: number; // in `currency`
  currency: Currency;
  fxRateToEUR: number; // snapshot taken at creation
  amountEUR: number; // frozen: amount * fxRateToEUR
  /** Account balance established by this adjustment; null for ordinary entries. */
  adjustmentBalanceAfter: number | null;
  note: string | null;
  /** Who recorded it (people id), null for legacy/system entries. */
  createdByUserId: ID | null;
  updatedByUserId: ID | null;
  updatedAt: ISODateTime | null;
  voidedByUserId: ID | null;
  voidedAt: ISODateTime | null;
  /** Economic accounting time; null preserves the original recording time. */
  effectiveAt?: ISODateTime | null;
  /** Stable chronology tie-breaker inherited from the original transaction on correction. */
  effectiveOrderId?: ID | null;
  /** Exact UTC ordering key from SQL, including microseconds. */
  effectiveOrderTime?: string;
  /** Explicit owner-permitted date override, inherited by corrections. */
  backdated?: boolean;
  createdAt: ISODateTime;
}

export const transactionEffectiveAt = (row: Pick<TransactionDTO,"createdAt"|"effectiveAt">): ISODateTime => row.effectiveAt ?? row.createdAt;
export function transactionEffectiveDate(row:Pick<TransactionDTO,"createdAt"|"effectiveAt">):string {
  const date=new Date(transactionEffectiveAt(row));if(!Number.isFinite(date.getTime()))return "";
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Belgrade",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(date);
  return ["year","month","day"].map(key=>(parts.find(part=>part.type===key)?.value??"").padStart(key==="year"?4:2,"0")).join("-");
}

export interface CreateTransactionInput {
  /** Stable UUID reused when retrying the same payment after a network failure. */
  requestKey?: ID;
  accountId: ID;
  projectId?: ID | null;
  unitId?: ID | null;
  assignmentId?: ID | null;
  contractorId?: ID | null;
  kind: TxKind;
  category: TxCategory;
  categoryId?: ID | null;
  amount: number;
  currency: Currency;
  note?: string | null;
  createdByUserId?: ID | null;
}

export interface BackdatedTransactionInput extends CreateTransactionInput {
  /** Explicit past calendar date in Europe/Belgrade, not the time it was recorded. */
  effectiveDate: string;
  /** Explicit historical FX for non-EUR entries; never infer a past rate from current settings. */
  historicalFxRate?: number;
  requestKey: ID;
  note: string;
}

export interface BackdatedPayeesDTO { assignments:{id:ID;label:string;remainingEUR:number}[]; contractors:{id:ID;label:string;remainingEUR:number}[]; }

export interface UpdateTransactionInput {
  accountId: ID;
  amount: number;
  note?: string | null;
}

export interface AdjustAccountBalanceInput {
  /** Stable UUID reused when retrying the same adjustment. */
  requestKey?: ID;
  accountId: ID;
  /** Desired balance after the adjustment, in the account's currency. */
  targetBalance: number;
  note?: string | null;
  createdByUserId?: ID | null;
}

// ── Payback per unit ─────────────────────────────────────────────────────────

export type PaybackStage =
  | "not_paid_back" // не окупилось
  | "paid_back" // окупилось
  | "earned_extra"; // заработало ещё одну стоимость

export interface UnitPaybackDTO {
  unitId: ID;
  unitCostEUR: number;
  earnedEUR: number;
  stage: PaybackStage;
  /** earnedEUR / unitCostEUR, capped for display. */
  ratio: number;
}

// ── Project financial summary ────────────────────────────────────────────────

export interface ProjectFinanceDTO {
  projectId: ID;
  revenueEUR: number;
  prepaidEUR: number;
  costEUR: number;
  /** revenue - prepaid: positive => client still owes (debt). */
  debtEUR: number;
}

export type ProjectEstimateLineSource = "equipment" | "contractor" | "labor" | "manual";
export type DiscountType = "percent" | "fixed_rsd" | "fixed_eur";

export function discountAmountEUR(amountEUR: number, type: DiscountType, value: number, rsdRateToEUR: number): number {
  const base = Math.max(0, amountEUR);
  const safeValue = Math.max(0, value);
  const raw = type === "percent"
    ? base * Math.min(100, safeValue) / 100
    : type === "fixed_rsd"
      ? safeValue * Math.max(0, rsdRateToEUR)
      : safeValue;
  return Math.round(Math.min(base, raw) * 100) / 100;
}

export function amountAfterDiscountEUR(amountEUR: number, type: DiscountType, value: number, rsdRateToEUR: number): number {
  return Math.round((Math.max(0, amountEUR) - discountAmountEUR(amountEUR, type, value, rsdRateToEUR)) * 100) / 100;
}

/** Editable project economics. This is the source of truth for both the € tab
 * and client-facing estimate; invoice versions are read-only snapshots. */
export interface ManualCostDTO {
  /** planned: estimate-only costing, no actual obligation or cash is implied. */
  status: "planned" | "legacy" | "pending" | "partial" | "confirmed" | "no_cost" | "covered";
  actualEUR: number;
  actualCount: number;
  version: number;
  /** Plan-only cost, or conservatively max(plan, facts) until reconciled; never add linked cash twice. */
  effectiveEUR: number;
  canCover?: boolean;
  coverageCandidates?: {id:ID;name:string;costEUR:number}[];
  transportFacts?: TransportCostFactDTO[];
  /** Non-cash actuals only; paid facts are already represented by linked transactions. */
  transportNonCashEUR?: number;
  transportOwedEUR?: number;
  /** A legacy closed state conflicts with actual trips; reopen before correcting. */
  transportRequiresReopen?: boolean;
}
export const TRANSPORT_COST_KINDS = ["taxi", "external_carrier", "manual_courier", "team_courier", "own_car"] as const;
export type TransportCostKind = typeof TRANSPORT_COST_KINDS[number];
export const TRANSPORT_COST_DIRECTIONS = ["outbound", "return", "round_trip", "other"] as const;
export type TransportCostDirection = typeof TRANSPORT_COST_DIRECTIONS[number];
export interface TransportCostFactDTO {
  id: ID;
  kind: TransportCostKind;
  date: string;
  direction: TransportCostDirection;
  payee: string;
  amount: number;
  currency: Currency;
  amountEUR: number;
  settlement: "owed" | "internal" | "paid" | "covered";
  transactionId: ID | null;
  sourceLineId: ID | null;
  /** False if the linked role/payment has changed; do not close until reviewed. */
  linkedValid?: boolean;
  note: string;
}
export interface TransportDebtDTO extends TransportCostFactDTO {projectId:ID;lineId:ID;settlement:"owed"}
export const isTransportEstimateLine = (line: {section:string;name?:string;source:string;sourceRefId?:ID|null;hidden?:boolean}): boolean =>
  line.source === "manual" && !line.sourceRefId && !line.hidden && [line.section,line.name??""].some(s=>["доставка", "delivery", "transport", "prevoz", "dostava"].includes(s.trim().toLowerCase()));
export type TransportCostFactInput = {
  kind:TransportCostKind; date:string; direction:TransportCostDirection; payee?:string; note?:string;
} & ({ settlement:"owed"|"internal"; amount:number; currency:Currency; separateConfirmed?:boolean } | {settlement:"covered"; sourceLineId:ID} | {settlement:"paid";transactionId:ID});
export type ManualCostAction =
  | { action: "post"; accountId: ID; currency: Currency; amount: number; final: boolean; note?: string }
  | { action: "link"; transactionId: ID; final: boolean }
  | { action: "unlink"; transactionId: ID; note: string }
  | { action: "finish" | "no_cost" | "reopen"; note?: string }
  | { action: "transport_add"; fact: TransportCostFactInput }
  | { action: "transport_pay"; factId: ID; payment: { transactionId: ID } | { accountId: ID; separateConfirmed?:boolean } }
  | { action: "transport_remove"; factId: ID; note: string }
  | { action: "covered"; sourceLineIds: ID[]; note: string };
export type ManualCostInput = ManualCostAction & { requestKey: ID; expectedVersion: number; expectedUpdatedAt: ISODateTime };

export interface ProjectEstimateLineDTO {
  id: ID;
  projectId: ID;
  source: ProjectEstimateLineSource;
  manualCost?: ManualCostDTO;
  sourceRefId: ID | null;
  section: string;
  zone?: string | null;
  dayKeys?: string[] | null;
  isShared?: boolean;
  name: string;
  qty: number;
  priceEUR: number;
  costEUR: number;
  discountType: DiscountType;
  /** Percentage points or a fixed amount in Serbian dinars/euros. */
  discountValue: number;
  comment: string;
  /** Retained source row that must not be rendered after combining positions. */
  hidden: boolean;
  /** Explicitly omitted from client documents only; internal cost remains. */
  clientExcluded?: boolean;
  sortOrder: number;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface ExpectedEstimateLine { id: ID; updatedAt: ISODateTime }

export interface SaveProjectEstimateLineInput {
  id?: ID;
  source?: ProjectEstimateLineSource;
  sourceRefId?: ID | null;
  section: string;
  zone?: string | null;
  dayKeys?: string[] | null;
  isShared?: boolean;
  name: string;
  qty: number;
  priceEUR: number;
  costEUR: number;
  discountType?: DiscountType;
  discountValue?: number;
  comment?: string;
  hidden?: boolean;
  clientExcluded?: boolean;
}

export interface ProjectEstimateSettingsDTO {
  projectId: ID;
  totalDiscountType: DiscountType;
  /** Percentage points or a fixed amount in Serbian dinars/euros. */
  totalDiscountValue: number;
}

export interface SaveProjectEstimateSettingsInput {
  totalDiscountType: DiscountType;
  totalDiscountValue: number;
}

// ── Project invoice / cost estimate ──────────────────────────────────────────
// Seeded from reservations/crew/contractors, then overridden by the stored
// project estimate lines maintained in the € tab.

export interface InvoiceLineDTO {
  source?: ProjectEstimateLineSource;
  /** Presentation-only exclusion, not the accounting `hidden` merge marker. */
  clientExcluded?: boolean;
  refId: ID;
  /** Grouping section for the document (equipment type, or "Команда"). */
  section: string;
  label: string;
  /** Set on `laborLines` only when `refId` is a structured project role: its
   * exact title. Absent for legacy free-text assignments, whose `label` must
   * never be printed as a role title in a client document. */
  quoteRoleTitle?: string;
  detail: string;
  /** Structured breakdown so the line can be edited before billing. */
  qty: number;
  /** Price per unit per period (e.g. €/day). */
  unitEUR: number;
  /** Number of periods (e.g. rental days; 1 for a flat line). */
  periods: number;
  amountEUR: number;
  /** Our internal cost for this line (себестоимость); 0 when unknown. */
  costEUR: number;
}

/** New client documents omit explicit exclusions and unpaid internal labor,
 * not zero-priced equipment or manual client services. Historical document
 * snapshots are never passed through this filter again. */
export const clientInvoiceLineVisible = (line: Pick<InvoiceLineDTO, "source" | "section" | "amountEUR" | "clientExcluded">) =>
  !line.clientExcluded && !((line.source === "labor" || (!line.source && line.section === "Crew")) && line.amountEUR === 0);

export const clientEstimateLineVisible = (line: ProjectEstimateLineDTO, rsdRate: number) =>
  !line.hidden && clientInvoiceLineVisible({ source: line.source, section: line.section, clientExcluded: line.clientExcluded, amountEUR: amountAfterDiscountEUR(line.priceEUR, line.discountType, line.discountValue, rsdRate) });

export interface ProjectInvoiceDTO {
  projectId: ID;
  /** Project window length in whole days (billed days, min 1). */
  days: number;
  /** Equipment rental — what the client is billed. */
  rentalLines: InvoiceLineDTO[];
  /** Sum after per-line discounts and before the project-wide discount. */
  subtotalEUR: number;
  discountEUR: number;
  rentalEUR: number;
  /** Crew engagement costs (assignment rates). */
  laborLines: InvoiceLineDTO[];
  laborEUR: number;
  /** What we owe contractors for subrented gear on this project. */
  contractorCostEUR: number;
  /** Expenses recorded in finance for this project (repairs/purchases/other). */
  recordedExpenseEUR: number;
  /** Income already recorded against the project. */
  recordedIncomeEUR: number;
  /** Client payments received (prepayment + settlement). */
  paidEUR: number;
  /** Client debt forgiven without a cash transaction. */
  writtenOffEUR: number;
  /** Bill to the client after any forgiven debt. */
  invoiceEUR: number;
  /** Project cost = labor + recorded expenses. */
  costEUR: number;
  /** invoiceEUR − costEUR. */
  profitEUR: number;
  /** invoiceEUR − paidEUR (still to collect). */
  dueEUR: number;
}

export type InvoiceLang = "EN" | "RU" | "RS";
export type EstimateTemplateId = "legacy" | "sever_a4";

export interface EstimatePdfLineDTO {
  id: string;
  section: string;
  name: string;
  count: string;
  /** Client-facing amount in EUR. */
  priceEUR: number;
  /** Price before a per-line discount. Omitted for legacy document versions. */
  originalPriceEUR?: number;
  /** Original per-line discount input. Omitted for document versions created before discounts were preserved in PDF snapshots. */
  discountType?: DiscountType;
  discountValue?: number;
  /** Internal cost, never printed to the client PDF. */
  costEUR: number;
  comment: string;
}

export interface EstimatePdfRequestDTO {
  number: string;
  /** Client-facing document heading, seeded from the project name. */
  documentTitle: string;
  date: string;
  place: string;
  clientName: string;
  company: {
    name: string;
    requisites: string;
    phone: string;
    email: string;
    telegram: string;
    website: string;
    logoDataUrl: string | null;
  };
  lang: InvoiceLang;
  currency: Currency;
  rateToEUR: number | null;
  note: string;
  lines: EstimatePdfLineDTO[];
  /** Project-wide discount; line prices already include their own discounts. */
  totalDiscountEUR: number;
  /** Billed rental days. The A4 document hides the period when this is 1. */
  rentalPeriodDays: number;
  templateId: EstimateTemplateId;
  templateVersion: number;
}

export interface InvoiceCompanySettingsDTO {
  name: string;
  requisites: string;
  phone: string;
  email: string;
  telegram: string;
  website: string;
  /** PNG or JPEG data URL used in commercial proposals. */
  logoDataUrl: string | null;
}

export interface InvoiceVersionDTO {
  id: ID;
  projectId: ID;
  number: string;
  documentTitle: string;
  date: string;
  place: string;
  clientName: string;
  totalEUR: number;
  rateToEUR?: number | null;
  company?: InvoiceCompanySettingsDTO | null;
  currency: Currency;
  lang: InvoiceLang;
  lines: EstimatePdfLineDTO[];
  totalDiscountType: DiscountType;
  totalDiscountValue: number;
  note: string;
  rentalPeriodDays: number;
  templateId: EstimateTemplateId;
  templateVersion: number;
  createdAt: ISODateTime;
}

export interface CreateInvoiceVersionInput {
  projectId: ID;
  number: string;
  documentTitle: string;
  date: string;
  place: string;
  clientName: string;
  totalEUR: number;
  rateToEUR?: number | null;
  company?: InvoiceCompanySettingsDTO | null;
  currency: Currency;
  lang: InvoiceLang;
  lines: EstimatePdfLineDTO[];
  totalDiscountType: DiscountType;
  totalDiscountValue: number;
  note?: string;
  rentalPeriodDays: number;
  templateId: EstimateTemplateId;
  templateVersion: number;
}

// ── Public service contract ──────────────────────────────────────────────────

export type ProfitBucket = "day" | "week" | "month";
export interface ProfitSeriesPointDTO { start: ISODateTime; end: ISODateTime; projects: number; revenueEUR: number; profitEUR: number; partial: boolean }
export interface ProfitSeriesDTO {
  from: ISODateTime;
  to: ISODateTime;
  bucket: ProfitBucket;
  points: ProfitSeriesPointDTO[];
  total: { projects: number; revenueEUR: number; costEUR: number; profitEUR: number };
  /** Same-length period right before rom; null when it has no transactions. */
  previousTotal: { projects: number; revenueEUR: number; costEUR: number; profitEUR: number } | null;
}

/** One Europe/Belgrade calendar day of already-aggregated, non-voided money (input of {@link buildProfitSeries}). */
export interface ProfitDayDTO { date: string; projects: number; revenueEUR: number; profitEUR: number }

const PROFIT_TZ = "Europe/Belgrade";
const PROFIT_DAY_MS = 86_400_000;
const profitLocalDate = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: PROFIT_TZ }).format(new Date(ms));
const profitDayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / PROFIT_DAY_MS);
const profitAddMonths = (day: number, count: number) => { const x = new Date(day * PROFIT_DAY_MS); return Math.round(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + count, x.getUTCDate()) / PROFIT_DAY_MS); };
/** Instant of local midnight (Europe/Belgrade) at the start of a day number. */
function profitMidnightOf(day: number): number {
  const wall = day * PROFIT_DAY_MS;
  let guess = wall;
  for (let i = 0; i < 3; i++) {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: PROFIT_TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(guess));
    const get = (type: string) => Number(parts.find(part => part.type === type)!.value);
    guess += wall - Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  }
  return guess;
}

/**
 * B2: buckets daily profit into a series. Shared by the server (daily rows from SQL) and by the `?fixture=demo` mode of the
 * web client (daily rows from a fixture), so both draw exactly the same chart.
 * Buckets start at the Belgrade day of `from`: 1 day, 7 days or 1 calendar month each; the last one is clipped to `to`.
 * `projects` is the sum of the daily project counts. `previousTotal` covers the same-length period right before `from`
 * and is null when that period had no money at all.
 */
export function buildProfitSeries(days: ProfitDayDTO[], input: { from: ISODateTime; to: ISODateTime; bucket: ProfitBucket; now?: number }): ProfitSeriesDTO {
  const now = input.now ?? Date.now();
  const fromDay = profitDayNumber(profitLocalDate(Date.parse(input.from)));
  const toDay = profitDayNumber(profitLocalDate(Date.parse(input.to) - 1));
  const byDay = new Map(days.map(day => [profitDayNumber(day.date), day]));
  const sum = (a: number, b: number) => {
    const out = { projects: 0, revenueEUR: 0, profitEUR: 0, active: false };
    for (let day = a; day <= b; day++) {
      const row = byDay.get(day);
      if (!row) continue;
      out.projects += row.projects; out.revenueEUR += row.revenueEUR; out.profitEUR += row.profitEUR;
      if (row.projects || row.revenueEUR || row.profitEUR) out.active = true;
    }
    return out;
  };
  const round = (n: number) => Math.round(n * 100) / 100;
  const asTotal = (value: ReturnType<typeof sum>) => ({ projects: value.projects, revenueEUR: round(value.revenueEUR), costEUR: round(value.revenueEUR - value.profitEUR), profitEUR: round(value.profitEUR) });
  const points: ProfitSeriesPointDTO[] = [];
  for (let start = fromDay; start <= toDay;) {
    const next = input.bucket === "day" ? start + 1 : input.bucket === "week" ? start + 7 : profitAddMonths(start, 1);
    const last = Math.min(next - 1, toDay);
    const value = sum(start, last);
    const end = profitMidnightOf(last + 1);
    points.push({ start: new Date(profitMidnightOf(start)).toISOString(), end: new Date(end).toISOString(), projects: value.projects, revenueEUR: round(value.revenueEUR), profitEUR: round(value.profitEUR), partial: end > now || next - 1 > toDay });
    start = next;
  }
  const length = toDay - fromDay + 1;
  const previous = sum(fromDay - length, fromDay - 1);
  return { from: input.from, to: input.to, bucket: input.bucket, points, total: asTotal(sum(fromDay, toDay)), previousTotal: previous.active ? asTotal(previous) : null };
}

/** Europe/Belgrade calendar date (YYYY-MM-DD) of an instant. */
export const belgradeDate = (ms: number): string => profitLocalDate(ms);
/** Instant of local midnight (Europe/Belgrade) at the start of a YYYY-MM-DD date. */
export const belgradeDayStart = (date: string): ISODateTime => new Date(profitMidnightOf(profitDayNumber(date))).toISOString();

export interface FinanceService {
  /** B2: revenue (rental revenue) and profit (revenue − non-voided expenses, frozen EUR) per bucket in Europe/Belgrade. */
  profitSeries(input: { from: ISODateTime; to: ISODateTime; bucket: ProfitBucket; excludedProjectIds?: ID[] }): Promise<ProfitSeriesDTO>;
  // FX
  listFxRates(): Promise<FxRateDTO[]>;
  setFxRate(currency: Currency, rateToEUR: number): Promise<FxRateDTO>;

  // Accounts
  listAccounts(): Promise<AccountDTO[]>;
  createAccount(input: { name: string; currency: Currency }): Promise<AccountDTO>;
  updateAccount(id: ID, input: UpdateAccountInput): Promise<AccountDTO>;
  adjustAccountBalance(input: AdjustAccountBalanceInput): Promise<TransactionDTO>;

  // Transactions
  listTransactionCategories(): Promise<TransactionCategoryDTO[]>;
  createTransactionCategory(input: { name: string; kind: TxKind }): Promise<TransactionCategoryDTO>;
  updateTransactionCategory(id: ID, input: { name: string; active: boolean }): Promise<TransactionCategoryDTO>;
  createTransfer(input: CreateTransferInput): Promise<TransactionDTO[]>;
  listTransactions(filter?: { projectId?: ID; unitId?: ID; includeVoided?: boolean; excludedProjectIds?: ID[] }): Promise<TransactionDTO[]>;
  listTransactionsPage(filter: TransactionPageFilter): Promise<TransactionPageDTO>;
  createTransaction(input: CreateTransactionInput): Promise<TransactionDTO>;
  createBackdatedTransaction(input: BackdatedTransactionInput): Promise<TransactionDTO>;
  linkTransactionProject(id: ID, input: ProjectLinkInput, actorId: ID): Promise<TransactionDTO>;
  updateTransaction(id: ID, input: UpdateTransactionInput, actorId: ID, allowReconciled?: boolean, allowBackdated?: boolean): Promise<TransactionDTO>;
  voidTransaction(id: ID, actorId: ID, allowReconciled?: boolean, allowBackdated?: boolean): Promise<TransactionDTO>;
  projectWriteoffEUR(projectId: ID): Promise<number>;
  writeoffProjectDebt(projectId: ID, amountEUR: number, actorId: ID): Promise<number>;

  // Aggregates (all in EUR via frozen snapshots)
  unitPayback(unitId: ID, unitCostEUR: number): Promise<UnitPaybackDTO>;
  projectFinance(projectId: ID): Promise<ProjectFinanceDTO>;
  /** Projects with outstanding client debt, for Apex. */
  outstandingDebts(): Promise<ProjectFinanceDTO[]>;
  listTransportDebts(): Promise<TransportDebtDTO[]>;

  // Editable project economics (€ tab is the only writer).
  listProjectEstimateLines(projectId: ID): Promise<ProjectEstimateLineDTO[]>;
  listProjectEstimateExclusions(projectId: ID): Promise<{ source: ProjectEstimateLineSource; refId: ID }[]>;
  reconcileManualCost(projectId: ID, lineId: ID, input: ManualCostInput, actorId: ID): Promise<ManualCostDTO>;
  /** `expectedLines` is the set of rows (id + updatedAt) the caller edited from; when given and the
   * stored set differs, the replacement is rejected with a conflict instead of overwriting others' edits. */
  replaceProjectEstimateLines(projectId: ID, lines: SaveProjectEstimateLineInput[], settings?: SaveProjectEstimateSettingsInput, expectedLines?: ExpectedEstimateLine[]): Promise<ProjectEstimateLineDTO[]>;
  updateProjectEstimateLineSchedule(projectId: ID, lineId: ID, input: { zone?: string | null; dayKeys?: string[] | null; isShared?: boolean }): Promise<ProjectEstimateLineDTO>;
  removeProjectEstimateLinesBySourceRef(sourceRefId: ID): Promise<void>;
  /** Drops visible generated snapshots for a changed project source. Hidden
   * source rows are retained because they may be part of a manual merge. */
  removeVisibleProjectEstimateLinesBySource(projectId: ID, source: Exclude<ProjectEstimateLineSource, "manual">): Promise<void>;
  copyProjectEstimateLines(sourceProjectId: ID, projectId: ID, sourceRefMap?: Record<ID, ID>): Promise<ProjectEstimateLineDTO[]>;
  getProjectEstimateSettings(projectId: ID): Promise<ProjectEstimateSettingsDTO>;
  setProjectEstimateSettings(projectId: ID, input: SaveProjectEstimateSettingsInput): Promise<ProjectEstimateSettingsDTO>;

  // Estimate document settings + versions
  getInvoiceCompanySettings(): Promise<InvoiceCompanySettingsDTO>;
  setInvoiceCompanySettings(input: InvoiceCompanySettingsDTO): Promise<InvoiceCompanySettingsDTO>;
  listInvoiceVersions(projectId: ID): Promise<InvoiceVersionDTO[]>;
  createInvoiceVersion(input: CreateInvoiceVersionInput): Promise<InvoiceVersionDTO>;
}

// ── Amortization config (configurable formula, by project count) ─────────────

export interface AmortizationConfigDTO {
  /** Number of projects after which a unit is considered amortized. */
  projectsToPayback: number;
}

// ── Domain events ────────────────────────────────────────────────────────────

export interface TransactionCreatedEvent {
  type: "finance.transaction.created";
  transactionId: ID;
  projectId: ID | null;
  unitId: ID | null;
  amountEUR: number;
  assignmentId: ID | null;
  contractorId: ID | null;
  at: ISODateTime;
}

export interface TransactionChangedEvent {
  type: "finance.transaction.changed";
  transactionId: ID;
  projectId: ID | null;
  assignmentId: ID | null;
  contractorId: ID | null;
  at: ISODateTime;
}

export interface ProjectEstimateChangedEvent { type: "finance.project_estimate.changed"; projectId: ID; at: ISODateTime; }
export interface ManualCostChangedEvent { type: "finance.manual_cost.changed"; projectId: ID; at: ISODateTime }
export type FinanceEvent = TransactionCreatedEvent | TransactionChangedEvent | ProjectEstimateChangedEvent | ManualCostChangedEvent;

export interface TransactionPageFilter {
  excludedProjectIds?: ID[];
  limit: number;
  cursor?: ID;
  accountId?: ID;
  from?: ISODateTime;
  to?: ISODateTime;
  includeVoided?: boolean;
  q?: string;
}
export interface TransactionPageDTO { items: TransactionDTO[]; nextCursor: ID | null; total: number; deletedCount: number }
