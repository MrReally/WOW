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

export interface TransactionDTO {
  id: ID;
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
  createdAt: ISODateTime;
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
export interface ProjectEstimateLineDTO {
  id: ID;
  projectId: ID;
  source: ProjectEstimateLineSource;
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
  refId: ID;
  /** Grouping section for the document (equipment type, or "Команда"). */
  section: string;
  label: string;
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
  /** Bill to the client = rentalEUR. */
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

export interface FinanceService {
  /** B2: revenue (rental revenue) and profit (revenue − non-voided expenses, frozen EUR) per bucket in Europe/Belgrade. */
  profitSeries(input: { from: ISODateTime; to: ISODateTime; bucket: ProfitBucket }): Promise<ProfitSeriesDTO>;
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
  listTransactions(filter?: { projectId?: ID; unitId?: ID; includeVoided?: boolean }): Promise<TransactionDTO[]>;
  listTransactionsPage(filter: TransactionPageFilter): Promise<TransactionPageDTO>;
  createTransaction(input: CreateTransactionInput): Promise<TransactionDTO>;
  updateTransaction(id: ID, input: UpdateTransactionInput, actorId: ID): Promise<TransactionDTO>;
  voidTransaction(id: ID, actorId: ID): Promise<TransactionDTO>;

  // Aggregates (all in EUR via frozen snapshots)
  unitPayback(unitId: ID, unitCostEUR: number): Promise<UnitPaybackDTO>;
  projectFinance(projectId: ID): Promise<ProjectFinanceDTO>;
  /** Projects with outstanding client debt, for Apex. */
  outstandingDebts(): Promise<ProjectFinanceDTO[]>;

  // Editable project economics (€ tab is the only writer).
  listProjectEstimateLines(projectId: ID): Promise<ProjectEstimateLineDTO[]>;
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

export type FinanceEvent = TransactionCreatedEvent | TransactionChangedEvent;

export interface TransactionPageFilter {
  limit: number;
  cursor?: ID;
  accountId?: ID;
  from?: ISODateTime;
  to?: ISODateTime;
  includeVoided?: boolean;
  q?: string;
}
export interface TransactionPageDTO { items: TransactionDTO[]; nextCursor: ID | null; total: number; deletedCount: number }
