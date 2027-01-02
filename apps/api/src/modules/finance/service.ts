import type { Currency } from "@sever/contracts";
import { BASE_CURRENCY, buildProfitSeries, Finance } from "@sever/contracts";
import { one, query, tx, type Sql } from "../../core/db.js";
import { BadRequest, Conflict, Forbidden, NotFound } from "../../core/errors.js";
import type { EventBus } from "../../core/eventBus.js";
import { lockAndVerifyBalances, resolveEffectiveDate, updateReplayedBalances } from "./chronology.js";

// Categories that move real cash through an account. `rental_revenue` is the
// billed/earned value of a rental and is recorded for revenue + per-unit
// payback, but does NOT move account cash — only actual client payments
// (prepayment, debt_settlement) and expenses do. This gives a meaningful
// debt = revenue − payments.
const CASH_CATEGORIES = new Set<Finance.TxCategory>([
  "prepayment",
  "debt_settlement",
  "purchase",
  "repair",
  "salary",
  "adjustment",
  "other",
]);

interface CategoryRow { id: string; name: string; kind: Finance.TxKind; semantic: Finance.TxCategory; active: boolean }
const categoryDTO = (row: CategoryRow): Finance.TransactionCategoryDTO => ({ ...row });

interface FxRow {
  currency: Currency;
  rate_to_eur: string;
  updated_at: Date;
}
interface AccountRow {
  id: string;
  name: string;
  currency: Currency;
  balance: string;
  created_at: Date;
}
interface TxRow {
  included_in_estimate: boolean;
  estimate_line_id: string | null;
  estimate_original_included: boolean | null;
  id: string;
  replaces_transaction_id: string | null;
  account_id: string;
  project_id: string | null;
  unit_id: string | null;
  assignment_id: string | null;
  contractor_id: string | null;
  kind: Finance.TxKind;
  category: Finance.TxCategory;
  category_id: string | null;
  category_name?: string | null;
  transfer_id: string | null;
  amount: string;
  currency: Currency;
  fx_rate_to_eur: string;
  amount_eur: string;
  adjustment_balance_after: string | null;
  note: string | null;
  created_by: string | null;
  updated_by: string | null;
  updated_at: Date | null;
  voided_by: string | null;
  voided_at: Date | null;
  effective_at?: Date | null;
  effective_order_id?: string | null;
  effective_order_time?: string;
  date_override?: boolean;
  created_at: Date;
}
interface InvoiceCompanySettingsRow {
  name: string;
  requisites: string;
  phone: string;
  email: string;
  telegram: string;
  website: string;
  logo_data_url: string | null;
}
interface InvoiceVersionRow {
  id: string;
  project_id: string;
  number: string;
  document_title: string | null;
  date: string;
  place: string;
  client_name: string;
  total_eur: string;
  rate_to_eur: string | null;
  company: Finance.InvoiceCompanySettingsDTO | null;
  currency: Currency;
  lang: Finance.InvoiceLang;
  lines: Finance.EstimatePdfLineDTO[];
  total_discount_type: Finance.DiscountType;
  total_discount_value: string;
  note: string;
  rental_period_days: number;
  template_id: Finance.EstimateTemplateId;
  template_version: number;
  created_at: Date;
}
interface ProjectEstimateLineRow {
  id: string;
  project_id: string;
  source: Finance.ProjectEstimateLineSource;
  source_ref_id: string | null;
  section: string;
  zone: string | null;
  day_keys: string[] | null;
  is_shared: boolean;
  name: string;
  qty: string;
  price_eur: string;
  cost_eur: string;
  discount_type: Finance.DiscountType;
  discount_value: string;
  comment: string;
  is_hidden: boolean;
  client_excluded?: boolean;
  sort_order: number;
  created_at: Date;
  updated_at: Date;
}
interface ProjectEstimateSettingsRow {
  project_id: string;
  total_discount_type: Finance.DiscountType;
  total_discount_value: string;
}

const fxDTO = (r: FxRow): Finance.FxRateDTO => ({
  currency: r.currency,
  rateToEUR: Number(r.rate_to_eur),
  updatedAt: r.updated_at.toISOString(),
});
const accountDTO = (r: AccountRow): Finance.AccountDTO => ({
  id: r.id,
  name: r.name,
  currency: r.currency,
  balance: Number(r.balance),
  createdAt: r.created_at.toISOString(),
});
const canRelink = (r: TxRow) => !!r.created_by && !r.voided_at && !r.transfer_id &&
  !r.assignment_id && !r.contractor_id && !r.unit_id && !r.estimate_line_id &&
  (r.category === "other" || (r.kind === "expense" && ["purchase", "repair"].includes(r.category)));

const txDTO = (r: TxRow): Finance.TransactionDTO => ({
  id: r.id,
  replacesTransactionId: r.replaces_transaction_id ?? null,
  accountId: r.account_id,
  projectId: r.project_id,
  includedInEstimate: r.included_in_estimate,
  estimateLineId: r.estimate_line_id ?? null,
  canRelinkProject: canRelink(r),
  unitId: r.unit_id,
  assignmentId: r.assignment_id,
  contractorId: r.contractor_id,
  kind: r.kind,
  category: r.category,
  categoryId: r.category_id ?? null,
  categoryName: r.category_name ?? null,
  transferId: r.transfer_id ?? null,
  amount: Number(r.amount),
  currency: r.currency,
  fxRateToEUR: Number(r.fx_rate_to_eur),
  amountEUR: Number(r.amount_eur),
  adjustmentBalanceAfter: r.adjustment_balance_after == null ? null : Number(r.adjustment_balance_after),
  note: r.note,
  createdByUserId: r.created_by,
  updatedByUserId: r.updated_by,
  updatedAt: r.updated_at?.toISOString() ?? null,
  voidedByUserId: r.voided_by,
  voidedAt: r.voided_at?.toISOString() ?? null,
  ...(r.effective_order_time?{effectiveOrderTime:r.effective_order_time}:{}),
  ...(r.effective_at ? {effectiveAt:r.effective_at.toISOString(),effectiveOrderId:r.effective_order_id??null,backdated:!!r.date_override}:{}),
  createdAt: r.created_at.toISOString(),
});
const invoiceCompanyDTO = (r: InvoiceCompanySettingsRow): Finance.InvoiceCompanySettingsDTO => ({
  name: r.name,
  requisites: r.requisites,
  phone: r.phone,
  email: r.email,
  telegram: r.telegram,
  website: r.website,
  logoDataUrl: r.logo_data_url,
});
const invoiceVersionDTO = (r: InvoiceVersionRow): Finance.InvoiceVersionDTO => ({
  id: r.id,
  projectId: r.project_id,
  number: r.number,
  documentTitle: r.document_title ?? r.number,
  date: r.date,
  place: r.place,
  clientName: r.client_name,
  totalEUR: Number(r.total_eur),
  rateToEUR: r.rate_to_eur == null ? null : Number(r.rate_to_eur),
  company: r.company ? { ...r.company, website: r.company.website ?? "https://severbeo.rs" } : null,
  currency: r.currency,
  lang: r.lang,
  lines: r.lines,
  totalDiscountType: r.total_discount_type,
  totalDiscountValue: Number(r.total_discount_value),
  note: r.note,
  rentalPeriodDays: r.rental_period_days,
  templateId: r.template_id,
  templateVersion: r.template_version,
  createdAt: r.created_at.toISOString(),
});
interface ManualCostRow extends ProjectEstimateLineRow {
  resolution: "pending" | "final" | "covered" | null;
  legacy_exempt: boolean | null;
  version: number | null;
  actual_eur: string;
  actual_count: string;
  has_actual_history: boolean;
  coverage_candidates: {id:string;name:string;costEUR:number}[];
  transport_facts: Finance.TransportCostFactDTO[];
}
const transportEligible=(r:ProjectEstimateLineRow)=>Finance.isTransportEstimateLine({source:r.source,sourceRefId:r.source_ref_id,section:r.section,name:r.name,hidden:r.is_hidden});
const manualCostDTO = (r: ManualCostRow): Finance.ManualCostDTO => {
  const actualEUR = Number(r.actual_eur ?? 0), actualCount = Number(r.actual_count ?? 0);
  const facts=r.transport_facts??[];
  const nonCashEUR=facts.filter(f=>f.settlement==="internal"||f.settlement==="owed").reduce((s,f)=>s+f.amountEUR,0);
  const owedEUR=facts.filter(f=>f.settlement==="owed").reduce((s,f)=>s+f.amountEUR,0);
  const costEUR=Math.round((actualEUR+nonCashEUR)*100)/100;
  const unsettled=facts.some(f=>f.settlement==="owed"||f.linkedValid===false);
  // A stale legacy/covered state (e.g. an older binary after rollback) must
  // never hide a real transport payable or an invalid payment/source link.
  const inconsistent=facts.length>0&&(unsettled||!!r.legacy_exempt||r.resolution==="covered");
  const transportRequiresReopen=inconsistent&&(r.resolution==="covered"||r.resolution==="final");
  // A plan-only row has never entered factual reconciliation. The plan remains
  // its economical cost, not a payment, payable, or cash transaction. Once a
  // fact, ledger link or reconciliation event exists, even an empty remainder
  // (after void, unlink or removing a trip) still requires explicit closure.
  const pristine = r.version == null && !actualCount && !facts.length && !r.has_actual_history;
  const status: Finance.ManualCostDTO["status"] = inconsistent ? "partial"
    : r.legacy_exempt && !actualCount && !facts.length && !r.has_actual_history ? "legacy"
    : pristine ? "planned"
    : r.resolution === "covered" ? "covered"
    : r.resolution === "final" && !unsettled ? (actualCount || facts.length ? "confirmed" : "no_cost")
    : actualCount || facts.length ? "partial" : "pending";
  return { status, actualEUR, actualCount, version: r.version ?? 0,
    effectiveEUR: r.resolution === "final" && !unsettled && !inconsistent ? costEUR : Math.max(Number(r.cost_eur), costEUR),
    ...(transportEligible(r)||facts.length?{transportFacts:facts,transportNonCashEUR:Math.round(nonCashEUR*100)/100,transportOwedEUR:Math.round(owedEUR*100)/100,...(transportRequiresReopen?{transportRequiresReopen:true}:{})}:{}),
    canCover: r.coverage_candidates.length>0, coverageCandidates:r.coverage_candidates };
};
const manualCostSelect = `SELECT l.*,EXISTS(SELECT 1 FROM finance.project_estimate_exclusions e WHERE e.project_id=l.project_id AND (e.source='manual')=(l.source='manual') AND e.ref_id=COALESCE(l.source_ref_id,l.id)) AS client_excluded,s.resolution,s.legacy_exempt,s.version,
  COALESCE(t.actual_eur,0)::text AS actual_eur,COALESCE(t.actual_count,0)::text AS actual_count,
  (COALESCE(t.ever_count,0)>0 OR (s.version IS NULL AND EXISTS(SELECT 1 FROM finance.manual_cost_events e WHERE e.project_id=l.project_id AND e.line_id=l.id))) AS has_actual_history,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('id',h.id,'name',h.name,'costEUR',h.cost_eur) ORDER BY h.sort_order,h.id)
    FROM finance.project_estimate_lines h WHERE h.project_id=l.project_id AND h.is_hidden AND h.source IN ('labor','contractor')
    AND h.source_ref_id IS NOT NULL AND h.cost_eur>0 AND NOT EXISTS(SELECT 1 FROM finance.manual_cost_coverage c WHERE c.project_id=h.project_id AND c.source_ref_id=h.source_ref_id)), '[]'::jsonb) AS coverage_candidates,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('id',f.id,'kind',f.kind,'date',f.fact_date::text,'direction',f.direction,'payee',f.payee,'amount',f.amount,'currency',f.currency,'amountEUR',f.amount_eur,'settlement',f.settlement,'transactionId',f.transaction_id,'sourceLineId',f.source_line_id,'note',f.note,
    'linkedValid',CASE WHEN f.settlement='covered' THEN EXISTS(SELECT 1 FROM finance.project_estimate_lines x WHERE x.id=f.source_line_id AND x.project_id=f.project_id AND x.source='labor' AND x.source_ref_id IS NOT NULL AND x.is_hidden=false AND x.cost_eur=f.amount_eur) WHEN f.settlement='paid' THEN EXISTS(SELECT 1 FROM finance.transactions x WHERE x.id=f.transaction_id AND x.project_id=f.project_id AND x.estimate_line_id=f.line_id AND x.voided_at IS NULL AND x.amount=f.amount AND x.currency=f.currency) ELSE true END) ORDER BY f.fact_date,f.id) FROM finance.transport_cost_facts f WHERE f.project_id=l.project_id AND f.line_id=l.id),'[]'::jsonb) AS transport_facts
  FROM finance.project_estimate_lines l
  LEFT JOIN finance.manual_cost_states s ON s.line_id=l.id AND s.project_id=l.project_id
  LEFT JOIN LATERAL (SELECT SUM(amount_eur) FILTER(WHERE voided_at IS NULL) AS actual_eur,
    COUNT(*) FILTER(WHERE voided_at IS NULL) AS actual_count, COUNT(*) AS ever_count FROM finance.transactions
    WHERE estimate_line_id=l.id AND project_id=l.project_id) t ON true`;
const isManualCost = (r: ManualCostRow) => r.source === "manual" && r.source_ref_id == null && !r.is_hidden && (Number(r.cost_eur)>0 || r.version != null || Number(r.actual_count)>0 || r.has_actual_history || transportEligible(r) || !!r.transport_facts?.length);
const estimateLineDTO = (r: ProjectEstimateLineRow): Finance.ProjectEstimateLineDTO => ({

  id: r.id,
  projectId: r.project_id,
  source: r.source,
  ...("actual_eur" in r && isManualCost(r as ManualCostRow) ? { manualCost: manualCostDTO(r as ManualCostRow) } : {}),
  sourceRefId: r.source_ref_id,
  section: r.section,
  zone: r.zone,
  dayKeys: r.day_keys,
  isShared: r.is_shared,
  name: r.name,
  qty: Number(r.qty),
  priceEUR: Number(r.price_eur),
  costEUR: Number(r.cost_eur),
  discountType: r.discount_type,
  discountValue: Number(r.discount_value),
  comment: r.comment,
  hidden: r.is_hidden,
  clientExcluded: r.client_excluded ?? false,
  sortOrder: r.sort_order,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
});
const estimateSettingsDTO = (projectId: string, r?: ProjectEstimateSettingsRow | null): Finance.ProjectEstimateSettingsDTO => ({
  projectId,
  totalDiscountType: r?.total_discount_type ?? "percent",
  totalDiscountValue: Number(r?.total_discount_value ?? 0),
});

export function createFinanceService(db: Sql, bus: EventBus, validateReferences?: (input: Finance.CreateTransactionInput) => Promise<void>, validateCovered?: (projectId: string, transactions: Finance.TransactionDTO[], hiddenRefs: {source: string; source_ref_id: string | null}[]) => Promise<void>, validateLockedSupplier?: (input: Finance.CreateTransactionInput) => Promise<void>,validateHistoricalPayee?:(input:Finance.CreateTransactionInput,amountEUR:number,excludeTransactionId?:string)=>Promise<void>): Finance.FinanceService {
  async function currentRate(currency: Currency): Promise<number> {
    if (currency === BASE_CURRENCY) return 1;
    const row = await one<FxRow>(db, `SELECT * FROM finance.fx_rates WHERE currency=$1`, [currency]);
    if (!row) throw BadRequest(`no FX rate set for ${currency}`);
    const rate = Number(row.rate_to_eur);
    if (!Number.isFinite(rate) || rate <= 0) throw BadRequest(`invalid FX rate for ${currency}`);
    return rate;
  }

  async function createTransactionInternal(input:Finance.CreateTransactionInput, effectiveDate?:string,historicalFxRate?:number):Promise<Finance.TransactionDTO> {
      if (!Number.isFinite(input.amount) || input.amount <= 0 || input.amount >= 1_000_000_000_000 || Math.abs(input.amount * 100 - Math.round(input.amount * 100)) > 0.000001) throw BadRequest("сумма должна быть положительной, не более двух знаков после запятой");
      if (input.category === "adjustment") throw BadRequest("корректировка остатка проводится отдельной командой");
      if (input.categoryId) {
        const category = await one<CategoryRow>(db, `SELECT id,name,kind,semantic,active FROM finance.transaction_categories WHERE id=$1`, [input.categoryId]);
        if (!category || !category.active || category.kind !== input.kind || category.semantic !== input.category) throw BadRequest("категория недоступна или не соответствует операции");
      }
      if(effectiveDate && (!input.requestKey || !input.note?.trim() || !input.createdByUserId)) throw BadRequest("Historical accounting date requires an idempotency key, actor and note");
      if(effectiveDate && input.category==="salary" && (!input.projectId || !input.assignmentId)) throw BadRequest("Historical salary payment must identify the exact project assignment");
      const incomeCategories = ["rental_revenue", "prepayment", "debt_settlement"];
      if (input.category !== "other" && (incomeCategories.includes(input.category) ? input.kind !== "income" : input.kind !== "expense")) throw BadRequest("категория не соответствует направлению операции");
      if (input.assignmentId && (input.category !== "salary" || !input.projectId || input.contractorId)) throw BadRequest("выплата команде требует проекта и категории зарплата");
      if (input.contractorId && (input.kind !== "expense" || !input.projectId)) throw BadRequest("выплата подрядчику требует проекта и расходной операции");
      await validateReferences?.(input);
      const account = await one<AccountRow>(db, `SELECT * FROM finance.accounts WHERE id=$1`, [input.accountId]);
      if (!account) throw NotFound("account", input.accountId);
      if (account.currency !== input.currency) throw BadRequest("валюта операции должна совпадать с валютой счёта");
      if(effectiveDate && input.currency!==BASE_CURRENCY && (historicalFxRate===undefined||!Number.isFinite(historicalFxRate)||historicalFxRate<=0||historicalFxRate>1e6||Number(historicalFxRate.toFixed(8))!==historicalFxRate))throw BadRequest("A verified historical currency conversion rate is required");
      if(effectiveDate && input.currency===BASE_CURRENCY&&historicalFxRate!==undefined&&historicalFxRate!==1)throw BadRequest("EUR conversion rate must equal one");
      const rate = effectiveDate ? (input.currency===BASE_CURRENCY?1:historicalFxRate!) : await currentRate(input.currency);
      const amountEUR = Math.round(input.amount * rate * 100) / 100;
      if (amountEUR >= 1_000_000_000_000) throw BadRequest("сумма в EUR превышает допустимый размер");

      const created = await tx(async (client) => {
        if (input.requestKey) {
          await query(client, `SELECT pg_advisory_xact_lock(hashtextextended($1, 1))`, [input.requestKey]);
          if(await one(client,"SELECT 1 FROM finance.manual_cost_events WHERE request_key=$1",[input.requestKey])) throw Conflict("Ключ уже использован для расхода по смете");
          const existing = await one<TxRow>(client, `SELECT * FROM finance.transactions WHERE request_key=$1`, [input.requestKey]);
          if (existing) {
            if (existing.account_id !== input.accountId || existing.kind !== input.kind || existing.category !== input.category || Number(existing.amount) !== input.amount || existing.currency !== input.currency
              || existing.project_id !== (input.projectId ?? null) || existing.assignment_id !== (input.assignmentId ?? null) || existing.contractor_id !== (input.contractorId ?? null)
              || (effectiveDate&&Number(existing.fx_rate_to_eur)!==rate) || !!existing.date_override !== !!effectiveDate || (effectiveDate && Finance.transactionEffectiveDate(txDTO(existing)) !== effectiveDate)
              || existing.unit_id !== (input.unitId ?? null) || existing.category_id !== (input.categoryId ?? null) || existing.note !== (input.note ?? null) || existing.created_by !== (input.createdByUserId ?? null)) throw Conflict("ключ повторной операции уже использован с другими данными");
            return {row:existing,replayed:true};
          }
        }
        if (input.projectId) await query(client, "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [input.projectId]);
        if (input.contractorId) await validateLockedSupplier?.(input);
        if(effectiveDate&&(input.assignmentId||input.contractorId)){if(!validateHistoricalPayee)throw Conflict("Historical payee validation unavailable");const actual=await one<{eur:string}>(client,"SELECT ROUND($1::numeric*$2::numeric,2)::text AS eur",[input.amount,rate]);await validateHistoricalPayee(input,Number(actual!.eur));}
        if(effectiveDate) await lockAndVerifyBalances(client,[input.accountId]);
        else await query(client,"SELECT id FROM finance.accounts WHERE id=$1 FOR UPDATE",[input.accountId]);
        const effectiveAt=effectiveDate ? await resolveEffectiveDate(client,input.accountId,effectiveDate) : null;
        const row = await one<TxRow>(
          client,
          `INSERT INTO finance.transactions
             (account_id, project_id, unit_id, assignment_id, contractor_id, kind, category, amount, currency, fx_rate_to_eur, amount_eur, note, created_by, request_key,category_id,effective_at,date_override,created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,ROUND($8::numeric*$10::numeric,2),$11,$12,$13,$14,$15,$16,clock_timestamp())
           RETURNING *`,
          [
            input.accountId,
            input.projectId ?? null,
            input.unitId ?? null,
            input.assignmentId ?? null,
            input.contractorId ?? null,
            input.kind,
            input.category,
            input.amount,
            input.currency,
            rate,
            input.note ?? null,
            input.createdByUserId ?? null,
            input.requestKey ?? null,
            input.categoryId ?? null,
            effectiveAt, !!effectiveDate,
          ]
        );
        if(effectiveDate) await updateReplayedBalances(client,[input.accountId]);
        else if (CASH_CATEGORIES.has(input.category)) {
          const delta = input.kind === "income" ? input.amount : -input.amount;
          await query(client, `UPDATE finance.accounts SET balance = balance + $2 WHERE id=$1`, [
            input.accountId,
            delta,
          ]);
        }
        return {row:row!,replayed:false};
      });

      const dto = txDTO(created.row);
      if(!created.replayed) await bus.publish({
        type: "finance.transaction.created",
        transactionId: dto.id,
        projectId: dto.projectId,
        unitId: dto.unitId,
        amountEUR: dto.amountEUR,
        assignmentId: dto.assignmentId,
        contractorId: dto.contractorId,
        at: new Date().toISOString(),
      });
      return dto;
  }

  return {
    async projectWriteoffEUR(projectId) {
      const row = await one<{ total: string }>(db, `SELECT COALESCE(SUM(amount_eur),0)::text AS total FROM finance.project_debt_writeoffs WHERE project_id=$1`, [projectId]);
      return Number(row?.total ?? 0);
    },
    async writeoffProjectDebt(projectId, amountEUR, actorId) {
      if (!Number.isFinite(amountEUR) || amountEUR <= 0 || Math.abs(Math.round(amountEUR * 100) - amountEUR * 100) > 0.000001) throw BadRequest("неверная сумма списания");
      const rows = await tx(async client => {
        await query(client, "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [projectId]);
        return query<{ id: string }>(client, `INSERT INTO finance.project_debt_writeoffs(project_id,amount_eur,created_by) VALUES ($1,$2,$3) ON CONFLICT (project_id) DO NOTHING RETURNING id`, [projectId, amountEUR, actorId]);
      });
      if (!rows.length) throw Conflict("долг по проекту уже списан");
      return amountEUR;
    },
    async listTransactionCategories() {
      return (await query<CategoryRow>(db, `SELECT id,name,kind,semantic,active FROM finance.transaction_categories ORDER BY kind,name`)).map(categoryDTO);
    },
    async createTransactionCategory(input) {
      const name = input.name.trim();
      if (!name || name.length > 120) throw BadRequest("укажите название категории");
      const row = await one<CategoryRow>(db, `INSERT INTO finance.transaction_categories(name,kind,semantic) VALUES ($1,$2,$3) RETURNING id,name,kind,semantic,active`, [name, input.kind, input.kind === "income" ? "prepayment" : "other"]);
      return categoryDTO(row!);
    },
    async updateTransactionCategory(id, input) {
      const name = input.name.trim();
      if (!name || name.length > 120) throw BadRequest("укажите название категории");
      const row = await one<CategoryRow>(db, `UPDATE finance.transaction_categories SET name=$2,active=$3 WHERE id=$1 RETURNING id,name,kind,semantic,active`, [id,name,input.active]);
      if (!row) throw NotFound("category", id);
      return categoryDTO(row);
    },
    async createTransfer(input) {
      const validAmount = (amount: number) => Number.isFinite(amount) && amount > 0 && amount < 1_000_000_000_000 && Math.abs(amount * 100 - Math.round(amount * 100)) < 0.000001;
      if (!validAmount(input.amount) || !validAmount(input.receivedAmount)) throw BadRequest("суммы должны быть положительными и содержать не более двух знаков после запятой");
      if (input.fromAccountId === input.toAccountId) throw BadRequest("выберите разные счета");
      const rows = await tx(async client => {
        await query(client, `SELECT pg_advisory_xact_lock(hashtextextended($1, 3))`, [input.requestKey]);
        const existing = await query<TxRow>(client, `SELECT * FROM finance.transactions WHERE transfer_id=$1 ORDER BY kind`, [input.requestKey]);
        if (existing.length) {
          const source = existing.find(row => row.kind === "expense"), target = existing.find(row => row.kind === "income");
          if (existing.length !== 2 || !source || !target || source.account_id !== input.fromAccountId || target.account_id !== input.toAccountId || Number(source.amount) !== input.amount || Number(target.amount) !== input.receivedAmount || source.note !== (input.note ?? null) || source.created_by !== (input.createdByUserId ?? null)) throw Conflict("ключ перевода уже использован с другими данными");
          return existing;
        }
        const accounts = await query<AccountRow>(client, `SELECT * FROM finance.accounts WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [[input.fromAccountId,input.toAccountId]]);
        const from = accounts.find(a => a.id === input.fromAccountId), to = accounts.find(a => a.id === input.toAccountId);
        if (!from || !to) throw BadRequest("счёт не найден");
        if (from.currency === to.currency && input.amount !== input.receivedAmount) throw BadRequest("для одинаковых валют суммы должны совпадать");
        const fromRate = await currentRate(from.currency), toRate = await currentRate(to.currency);
        if (input.amount * fromRate >= 1_000_000_000_000 || input.receivedAmount * toRate >= 1_000_000_000_000) throw BadRequest("сумма в EUR превышает допустимый размер");
        const result: TxRow[] = [];
        for (const [account, kind, amount, rate] of [[from,"expense",input.amount,fromRate],[to,"income",input.receivedAmount,toRate]] as const) {
          const row = await one<TxRow>(client, `INSERT INTO finance.transactions(account_id,kind,category,amount,currency,fx_rate_to_eur,amount_eur,note,created_by,transfer_id,created_at) VALUES ($1,$2,'other',$3,$4,$5,ROUND($3::numeric*$5::numeric,2),$6,$7,$8,clock_timestamp()) RETURNING *`, [account.id,kind,amount,account.currency,rate,input.note ?? null,input.createdByUserId ?? null,input.requestKey]);
          result.push(row!);
          await query(client, `UPDATE finance.accounts SET balance=balance+$2 WHERE id=$1`, [account.id,kind === "income" ? amount : -amount]);
        }
        return result;
      });
      return rows.map(txDTO);
    },
    // ── FX ──
    async listFxRates() {
      const rows = await query<FxRow>(db, `SELECT * FROM finance.fx_rates ORDER BY currency`);
      return rows.map(fxDTO);
    },
    async setFxRate(currency, rateToEUR) {
      if (!Number.isFinite(rateToEUR) || rateToEUR < 0.00000001 || rateToEUR >= 10_000_000_000) throw BadRequest("курс должен быть положительным и помещаться в точность 18,8");
      if (currency === BASE_CURRENCY && rateToEUR !== 1) {
        throw BadRequest("EUR rate is always 1");
      }
      const row = await one<FxRow>(
        db,
        `INSERT INTO finance.fx_rates (currency, rate_to_eur, updated_at)
         VALUES ($1,$2,now())
         ON CONFLICT (currency) DO UPDATE SET rate_to_eur=$2, updated_at=now()
         RETURNING *`,
        [currency, rateToEUR]
      );
      return fxDTO(row!);
    },

    // ── Accounts ──
    async listAccounts() {
      const rows = await query<AccountRow>(db, `SELECT * FROM finance.accounts ORDER BY name`);
      return rows.map(accountDTO);
    },
    async createAccount(input) {
      if (!input.name.trim()) throw BadRequest("укажите название счёта");
      const row = await one<AccountRow>(
        db,
        `INSERT INTO finance.accounts (name, currency) VALUES ($1,$2) RETURNING *`,
        [input.name.trim(), input.currency]
      );
      return accountDTO(row!);
    },
    async updateAccount(id, input) {
      const row = await one<AccountRow>(db, `UPDATE finance.accounts SET name=$2 WHERE id=$1 RETURNING *`, [id, input.name.trim()]);
      if (!row) throw NotFound("account", id);
      return accountDTO(row);
    },
    async adjustAccountBalance(input) {
      if (!Number.isFinite(input.targetBalance) || Math.abs(input.targetBalance) >= 1_000_000_000_000 || Math.abs(input.targetBalance * 100 - Math.round(input.targetBalance * 100)) > 0.000001) {
        throw BadRequest("целевой остаток должен быть не более двух знаков после запятой");
      }
      const adjusted = await tx(async (client) => {
        if (input.requestKey) {
          await query(client, `SELECT pg_advisory_xact_lock(hashtextextended($1, 2))`, [input.requestKey]);
          if(await one(client,"SELECT 1 FROM finance.manual_cost_events WHERE request_key=$1",[input.requestKey])) throw Conflict("Ключ уже использован для расхода по смете");
          const existing = await one<TxRow>(client, `SELECT * FROM finance.transactions WHERE request_key=$1`, [input.requestKey]);
          if (existing) {
            if (existing.account_id !== input.accountId || existing.category !== "adjustment" || Number(existing.adjustment_balance_after) !== input.targetBalance || existing.note !== (input.note ?? null) || existing.created_by !== (input.createdByUserId ?? null)) {
              throw Conflict("ключ повторной корректировки уже использован с другими данными");
            }
            return existing;
          }
        }
        const account = await one<AccountRow>(client, `SELECT * FROM finance.accounts WHERE id=$1 FOR UPDATE`, [input.accountId]);
        if (!account) throw NotFound("account", input.accountId);
        const delta = Math.round((input.targetBalance - Number(account.balance)) * 100) / 100;
        if (delta === 0) throw BadRequest("целевой остаток уже установлен на счёте");
        const amount = Math.abs(delta);
        const rate = await currentRate(account.currency);
        const row = await one<TxRow>(client,
          `INSERT INTO finance.transactions
            (account_id, kind, category, amount, currency, fx_rate_to_eur, amount_eur, adjustment_balance_after, note, created_by, request_key,created_at)
           VALUES ($1,$2,'adjustment',$3,$4,$5,ROUND($3::numeric*$5::numeric,2),$6,$7,$8,$9,clock_timestamp())
           RETURNING *`,
          [input.accountId, delta > 0 ? "income" : "expense", amount, account.currency, rate, input.targetBalance, input.note ?? null, input.createdByUserId ?? null, input.requestKey ?? null]
        );
        await query(client, `UPDATE finance.accounts SET balance=$2 WHERE id=$1`, [input.accountId, input.targetBalance]);
        return row!;
      });
      const dto = txDTO(adjusted);
      await bus.publish({ type: "finance.transaction.created", transactionId: dto.id, projectId: null, unitId: null, amountEUR: dto.amountEUR, assignmentId: null, contractorId: null, at: new Date().toISOString() });
      return dto;
    },

    // ── Transactions ──
    async listTransactions(filter) {
      const conds: string[] = [];
      const params: unknown[] = [];
      if (filter?.projectId) {
        params.push(filter.projectId);
        conds.push(`project_id=$${params.length}`);
      }
      if (filter?.unitId) {
        params.push(filter.unitId);
        conds.push(`unit_id=$${params.length}`);
      }
      if (filter?.excludedProjectIds?.length) {
        params.push(filter.excludedProjectIds);
        conds.push(`(project_id IS NULL OR NOT(project_id=ANY($${params.length}::uuid[])))`);
      }
      if (!filter?.includeVoided) conds.push(`voided_at IS NULL`);
      const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
      const rows = await query<TxRow>(
        db,
        `SELECT t.*, to_char(COALESCE(t.effective_at,t.created_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS effective_order_time, (SELECT c.name FROM finance.transaction_categories c WHERE c.id=t.category_id) AS category_name FROM finance.transactions t ${where} ORDER BY COALESCE(effective_at,created_at) DESC,COALESCE(effective_order_id,id) DESC,created_at DESC,id DESC`,
        params
      );
      return rows.map(txDTO);
    },
    async listTransactionsPage(filter) {
      const params: unknown[] = [];
      const conditions: string[] = [];
      const add = (condition: (index: number) => string, value: unknown) => { params.push(value); conditions.push(condition(params.length)); };
      if (filter.excludedProjectIds?.length) add(n => `(t.project_id IS NULL OR NOT(t.project_id=ANY($${n}::uuid[])))`, filter.excludedProjectIds);
      if (filter.accountId) add(n => `t.account_id=$${n}`, filter.accountId);
      if (filter.from) add(n => `COALESCE(t.effective_at,t.created_at) >= $${n}::timestamptz`, filter.from);
      if (filter.to) add(n => `COALESCE(t.effective_at,t.created_at) < $${n}::timestamptz`, filter.to);
      if (filter.q) add(n => `(t.note ILIKE '%' || $${n} || '%' OR t.category ILIKE '%' || $${n} || '%')`, filter.q);
      const base = conditions.length ? conditions.join(" AND ") : "TRUE";
      const count = await one<{total:string;deleted:string}>(db, `SELECT COUNT(*) FILTER (WHERE $${params.length+1}::boolean OR t.voided_at IS NULL)::text AS total, COUNT(*) FILTER (WHERE t.voided_at IS NOT NULL)::text AS deleted FROM finance.transactions t WHERE ${base}`, [...params, !!filter.includeVoided]);
      if (!filter.includeVoided) conditions.push("t.voided_at IS NULL");
      if (filter.cursor) {
        const cursor = await one<{id:string}>(db, "SELECT id FROM finance.transactions WHERE id=$1 AND (project_id IS NULL OR NOT(project_id=ANY($2::uuid[])))", [filter.cursor, filter.excludedProjectIds ?? []]);
        if (!cursor) throw BadRequest("неверный курсор");
        add(n => `(COALESCE(t.effective_at,t.created_at),COALESCE(t.effective_order_id,t.id),t.created_at,t.id) < (SELECT COALESCE(effective_at,created_at),COALESCE(effective_order_id,id),created_at,id FROM finance.transactions WHERE id=$${n})`, filter.cursor);
      }
      const where = conditions.length ? conditions.join(" AND ") : "TRUE";
      params.push(filter.limit + 1);
      const rows = await query<TxRow>(db, `SELECT t.*, to_char(COALESCE(t.effective_at,t.created_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS effective_order_time, (SELECT c.name FROM finance.transaction_categories c WHERE c.id=t.category_id) AS category_name FROM finance.transactions t WHERE ${where} ORDER BY COALESCE(t.effective_at,t.created_at) DESC,COALESCE(t.effective_order_id,t.id) DESC,t.created_at DESC,t.id DESC LIMIT $${params.length}`, params);
      const hasMore = rows.length > filter.limit;
      const items = rows.slice(0, filter.limit).map(txDTO);
      return { items, nextCursor: hasMore ? items.at(-1)?.id ?? null : null, total: Number(count?.total ?? 0), deletedCount: Number(count?.deleted ?? 0) };
    },
    async createTransaction(input) { return createTransactionInternal(input); },
    async createBackdatedTransaction(input) { if(!input.effectiveDate) throw BadRequest("Accounting date is required"); return createTransactionInternal(input,input.effectiveDate,input.historicalFxRate); },
    async linkTransactionProject(id, input, actorId) {
      return tx(async client => {
        // Serialize both sides before locking the transaction; expectedProjectId is checked below.
        for (const projectId of [...new Set([input.expectedProjectId, input.projectId].filter((id): id is string => typeof id === "string"))].sort()) await query(client, "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [projectId]);
        const row = await one<TxRow>(client, `SELECT * FROM finance.transactions WHERE id=$1 FOR UPDATE`, [id]);
        if (!row) throw NotFound("transaction", id);
        if (!canRelink(row)) throw BadRequest("Операция связана с источником или недоступна для переноса");
        if (row.project_id !== input.expectedProjectId || txDTO(row).updatedAt !== input.expectedUpdatedAt)
          throw BadRequest("Операция изменилась. Обновите список");
        if (input.includedInEstimate && (!input.projectId || row.kind !== "expense"))
          throw BadRequest("Учёт в смете доступен только для расхода проекта");
        if (row.project_id === input.projectId && row.included_in_estimate === input.includedInEstimate) return txDTO(row);
        await query(client, `INSERT INTO finance.transaction_project_history
          (transaction_id,old_project_id,new_project_id,old_included,new_included,actor_id)
          VALUES ($1,$2,$3,$4,$5,$6)`, [id,row.project_id,input.projectId,row.included_in_estimate,input.includedInEstimate,actorId]);
        const result = await one<TxRow>(client, `UPDATE finance.transactions SET project_id=$2,
          included_in_estimate=$3, updated_by=$4, updated_at=clock_timestamp() WHERE id=$1 RETURNING *`,
          [id,input.projectId,input.includedInEstimate,actorId]);
        return txDTO(result!);
      });
    },
    async updateTransaction(id, input, actorId, allowReconciled=false,allowBackdated=false) {
      if (!Number.isFinite(input.amount) || input.amount <= 0 || input.amount >= 1_000_000_000_000 || Math.abs(input.amount * 100 - Math.round(input.amount * 100)) > 0.000001) throw BadRequest("сумма должна быть положительной, не более двух знаков после запятой");
      const updated = await tx(async (client) => {
        const initial = await one<TxRow>(client, "SELECT * FROM finance.transactions WHERE id=$1",[id]);
        if(initial?.project_id) await query(client,"SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",[initial.project_id]);
        const previous = await one<TxRow>(client, `SELECT * FROM finance.transactions WHERE id=$1 FOR UPDATE`, [id]);
        if (!previous) throw NotFound("transaction", id);
        if(previous.date_override&&!allowBackdated)throw Forbidden("Historical transaction requires backdate permission");
        if(previous.estimate_line_id && !allowReconciled) throw Forbidden("Нет права исправлять подтверждённый расход");
        if(await one(client,"SELECT 1 FROM finance.transport_cost_facts WHERE transaction_id=$1",[id])) throw BadRequest("Сначала удалите классификацию поездки из сверки доставки; деньги останутся в журнале до исправления");
        if(previous.estimate_line_id) await query(client,"UPDATE finance.manual_cost_states SET resolution='pending',version=version+1 WHERE line_id=$1",[previous.estimate_line_id]);
        if (previous.voided_at) throw BadRequest("отменённую транзакцию нельзя редактировать");
        if (previous.transfer_id) throw BadRequest("перевод нельзя исправить по частям; сторнируйте его и создайте новый");
        if (previous.category === "adjustment") throw BadRequest("корректировку остатка нельзя редактировать; сторнируйте её и создайте новую");
        const account = await one<AccountRow>(client, `SELECT * FROM finance.accounts WHERE id=$1`, [input.accountId]);
        if (!account) throw NotFound("account", input.accountId);
        if(previous.date_override&&account.currency!==previous.currency)throw Conflict("Historical correction cannot switch currency without a separately verified past FX rate");
        const rate = account.currency === previous.currency ? Number(previous.fx_rate_to_eur) : await currentRate(account.currency);
        if (input.amount * rate >= 1_000_000_000_000) throw BadRequest("сумма в EUR превышает допустимый размер");
        const affected=[previous.account_id,input.accountId];
        await lockAndVerifyBalances(client,affected);
        if(previous.date_override && previous.account_id!==input.accountId) await resolveEffectiveDate(client,input.accountId,Finance.transactionEffectiveDate(txDTO(previous)));
        if(previous.date_override&&(previous.assignment_id||previous.contractor_id)){
          if(!validateHistoricalPayee)throw Conflict("Historical payee validation unavailable");
          const actual=await one<{eur:string}>(client,"SELECT ROUND($1::numeric*$2::numeric,2)::text AS eur",[input.amount,rate]);
          await validateHistoricalPayee({accountId:input.accountId,projectId:previous.project_id,assignmentId:previous.assignment_id,contractorId:previous.contractor_id,kind:previous.kind,category:previous.category,amount:input.amount,currency:account.currency},Number(actual!.eur),previous.id);
        }
        // A same-currency correction keeps its original FX snapshot. Moving to
        // another currency creates a new snapshot for the replacement entry.
        await query(client, `UPDATE finance.transactions SET voided_by=$2, voided_at=now() WHERE id=$1`, [id, actorId]);
        const replacement=await one<TxRow>(client,
          `INSERT INTO finance.transactions
            (account_id, project_id, unit_id, assignment_id, contractor_id, kind, category, amount, currency,
             fx_rate_to_eur, amount_eur, note, created_by, updated_by, updated_at, replaces_transaction_id,category_id,included_in_estimate,estimate_line_id,estimate_original_included,effective_at,effective_order_id,date_override,created_at)
           SELECT $2, project_id, unit_id, assignment_id, contractor_id, kind, category, $3, $6,
             $7, ROUND($3::numeric*$7::numeric,2), $4, $5, $5, now(), id,category_id,included_in_estimate,estimate_line_id,estimate_original_included,COALESCE(effective_at,created_at),COALESCE(effective_order_id,id),date_override,clock_timestamp()
           FROM finance.transactions WHERE id=$1 RETURNING *`,
          [id, input.accountId, input.amount, input.note ?? null, actorId, account.currency, rate]
        );
        await updateReplayedBalances(client,affected);
        return replacement;
      });
      const dto = txDTO(updated!);
      await bus.publish({ type: "finance.transaction.changed", transactionId: dto.id, projectId: dto.projectId, assignmentId: dto.assignmentId, contractorId: dto.contractorId, at: new Date().toISOString() });
      return dto;
    },
    async voidTransaction(id, actorId, allowReconciled=false,allowBackdated=false) {
      const voided = await tx(async (client) => {
        const initial = await one<TxRow>(client, `SELECT * FROM finance.transactions WHERE id=$1`, [id]);
        if (!initial) throw NotFound("transaction", id);
        if(initial.project_id) await query(client,"SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",[initial.project_id]);
        if (initial.transfer_id) {
          await query(client, `SELECT pg_advisory_xact_lock(hashtextextended($1, 3))`, [initial.transfer_id]);
          const legs = await query<TxRow>(client, `SELECT * FROM finance.transactions WHERE transfer_id=$1 ORDER BY id FOR UPDATE`, [initial.transfer_id]);
          if (legs.length !== 2) throw Conflict("перевод повреждён: требуется проверка");
          const affected=legs.map(leg=>leg.account_id);
          await lockAndVerifyBalances(client,affected);
          for(const leg of legs) if(!leg.voided_at) await query(client,"UPDATE finance.transactions SET voided_by=$2,voided_at=clock_timestamp() WHERE id=$1",[leg.id,actorId]);
          await updateReplayedBalances(client,affected);
          return one<TxRow>(client, `SELECT * FROM finance.transactions WHERE id=$1`, [id]);
        }
        const previous = await one<TxRow>(client, `SELECT * FROM finance.transactions WHERE id=$1 FOR UPDATE`, [id]);
        if (!previous) throw NotFound("transaction", id);
        if (previous.voided_at) return previous;
        if(previous.date_override&&!allowBackdated)throw Forbidden("Historical transaction requires backdate permission");
        if(previous.estimate_line_id && !allowReconciled) throw Forbidden("Нет права исправлять подтверждённый расход");
        if(await one(client,"SELECT 1 FROM finance.transport_cost_facts WHERE transaction_id=$1",[id])) throw BadRequest("Сначала удалите классификацию поездки из сверки доставки; деньги останутся в журнале до сторнирования");
        if(previous.estimate_line_id) await query(client,"UPDATE finance.manual_cost_states SET resolution='pending',version=version+1 WHERE line_id=$1",[previous.estimate_line_id]);
        await lockAndVerifyBalances(client,[previous.account_id]);
        const row=await one<TxRow>(client,"UPDATE finance.transactions SET voided_by=$2,voided_at=clock_timestamp() WHERE id=$1 RETURNING *",[id,actorId]);
        await updateReplayedBalances(client,[previous.account_id]);
        return row;
      });
      const dto = txDTO(voided!);
      await bus.publish({ type: "finance.transaction.changed", transactionId: dto.id, projectId: dto.projectId, assignmentId: dto.assignmentId, contractorId: dto.contractorId, at: new Date().toISOString() });
      return dto;
    },

    // ── Aggregates (EUR via frozen snapshots) ──
    async unitPayback(unitId, unitCostEUR) {
      const row = await one<{ earned: string | null }>(
        db,
        `SELECT COALESCE(SUM(amount_eur),0)::text AS earned
         FROM finance.transactions
         WHERE unit_id=$1 AND kind='income' AND category='rental_revenue' AND voided_at IS NULL`,
        [unitId]
      );
      const earnedEUR = Number(row?.earned ?? 0);
      const ratio = unitCostEUR > 0 ? earnedEUR / unitCostEUR : 0;
      const stage: Finance.PaybackStage =
        ratio >= 2 ? "earned_extra" : ratio >= 1 ? "paid_back" : "not_paid_back";
      return { unitId, unitCostEUR, earnedEUR, stage, ratio: Math.round(ratio * 100) / 100 };
    },

    async projectFinance(projectId) {
      const row = await one<{ revenue: string; paid: string; cost: string }>(
        db,
        `SELECT
           COALESCE(SUM(amount_eur) FILTER (WHERE kind='income' AND category='rental_revenue'),0)::text AS revenue,
           COALESCE(SUM(amount_eur) FILTER (WHERE kind='income' AND category IN ('prepayment','debt_settlement')),0)::text AS paid,
           COALESCE(SUM(amount_eur) FILTER (WHERE kind='expense'),0)::text AS cost
         FROM finance.transactions
         WHERE project_id=$1 AND voided_at IS NULL`,
        [projectId]
      );
      const revenueEUR = Number(row?.revenue ?? 0);
      const prepaidEUR = Number(row?.paid ?? 0);
      const costEUR = Number(row?.cost ?? 0);
      return {
        projectId,
        revenueEUR,
        prepaidEUR,
        costEUR,
        debtEUR: Math.round((revenueEUR - prepaidEUR) * 100) / 100,
      };
    },

    async profitSeries({ from, to, bucket, excludedProjectIds }) {
      const fromMs = Date.parse(from), toMs = Date.parse(to);
      if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) throw BadRequest("некорректный период");
      const dayCount = (toMs - fromMs) / 86_400_000;
      if (dayCount / (bucket === "day" ? 1 : bucket === "week" ? 7 : 30) > (bucket === "day" ? 400 : 200)) throw BadRequest("слишком длинный период");
      // One query of per-day money for the period and the same-length period before it; the buckets are built by the
      // shared pure function, so the `?fixture=demo` client mode draws exactly what the server would.
      const tz = "Europe/Belgrade";
      const rows = await query<{ day: string; projects: string; revenue: string; cost: string }>(
        db,
        `SELECT to_char(COALESCE(effective_at,created_at) AT TIME ZONE '${tz}', 'YYYY-MM-DD') AS day,
                COUNT(DISTINCT project_id) FILTER (WHERE kind='income' AND category='rental_revenue')::text AS projects,
                COALESCE(SUM(amount_eur) FILTER (WHERE kind='income' AND category='rental_revenue'),0)::text AS revenue,
                COALESCE(SUM(amount_eur) FILTER (WHERE kind='expense' AND category<>'adjustment' AND transfer_id IS NULL),0)::text AS cost
         FROM finance.transactions
         WHERE voided_at IS NULL AND COALESCE(effective_at,created_at) >= $1 AND COALESCE(effective_at,created_at) < $2 AND (project_id IS NULL OR NOT(project_id=ANY($3::uuid[])))
         GROUP BY 1`,
        [new Date(fromMs - (toMs - fromMs) - 86_400_000).toISOString(), to, excludedProjectIds ?? []]
      );
      const days = rows.map(row => ({ date: row.day, projects: Number(row.projects), revenueEUR: Number(row.revenue), profitEUR: Number(row.revenue) - Number(row.cost) }));
      return buildProfitSeries(days, { from, to, bucket });
    },

    async outstandingDebts() {
      const rows = await query<{ project_id: string; revenue: string; paid: string; cost: string }>(
        db,
        `SELECT project_id,
           COALESCE(SUM(amount_eur) FILTER (WHERE kind='income' AND category='rental_revenue'),0)::text AS revenue,
           COALESCE(SUM(amount_eur) FILTER (WHERE kind='income' AND category IN ('prepayment','debt_settlement')),0)::text AS paid,
           COALESCE(SUM(amount_eur) FILTER (WHERE kind='expense'),0)::text AS cost
         FROM finance.transactions
         WHERE project_id IS NOT NULL AND voided_at IS NULL
         GROUP BY project_id`
      );
      return rows
        .map((r) => {
          const revenueEUR = Number(r.revenue);
          const prepaidEUR = Number(r.paid);
          return {
            projectId: r.project_id,
            revenueEUR,
            prepaidEUR,
            costEUR: Number(r.cost),
            debtEUR: Math.round((revenueEUR - prepaidEUR) * 100) / 100,
          };
        })
        .filter((f) => f.debtEUR > 0);
    },

    async listTransportDebts() {
      return query<Finance.TransportDebtDTO>(db,`SELECT f.id, f.project_id AS "projectId", f.line_id AS "lineId", f.kind, f.fact_date::text AS date, f.direction, f.payee, f.amount::float8, f.currency, f.amount_eur::float8 AS "amountEUR", f.settlement, f.transaction_id AS "transactionId", f.source_line_id AS "sourceLineId", f.note
        FROM finance.transport_cost_facts f WHERE f.settlement='owed' ORDER BY f.fact_date,f.id`);
    },

    async listProjectEstimateLines(projectId) {
      const rows = await query<ManualCostRow>(db, manualCostSelect + " WHERE l.project_id=$1 ORDER BY l.sort_order, l.created_at", [projectId]);
      return rows.map(estimateLineDTO);
    },
    async listProjectEstimateExclusions(projectId) {
      const rows = await query<{source: Finance.ProjectEstimateLineSource; ref_id: string}>(db, "SELECT source,ref_id FROM finance.project_estimate_exclusions WHERE project_id=$1", [projectId]);
      return rows.map(row => ({source: row.source, refId: row.ref_id}));
    },

    async reconcileManualCost(projectId, lineId, input, actorId) {
      const result = await tx(async client => {
        // Serializes estimate replacement, all reconciliation actions and linked correction/void.
        await query(client, "SELECT pg_advisory_xact_lock(hashtextextended($1, 1))", [input.requestKey]);
        await query(client, "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [projectId]);
        const oldEvent = await one<{same:boolean}>(client, "SELECT input=$2::jsonb AND project_id=$3 AND line_id=$4 AND actor_id=$5 AS same FROM finance.manual_cost_events WHERE request_key=$1", [input.requestKey,JSON.stringify(input),projectId,lineId,actorId]);
        const load = () => one<ManualCostRow>(client, manualCostSelect + " WHERE l.project_id=$1 AND l.id=$2", [projectId,lineId]);
        const line = await load();
        if (!line || !isManualCost(line)) throw BadRequest("Подтверждать можно только сохранённую видимую строку ручного расхода");
        if (oldEvent) {
          if (!oldEvent.same) throw Conflict("Ключ операции уже использован");
          return manualCostDTO(line);
        }
        if (await one(client,"SELECT 1 FROM finance.transactions WHERE request_key=$1",[input.requestKey])) throw Conflict("Ключ операции уже использован");
        if ((line.version ?? 0) !== input.expectedVersion || line.updated_at.toISOString() !== input.expectedUpdatedAt) throw Conflict("Смета или расход изменены. Обновите данные и проверьте сумму.");
        if ((line.resolution === "final" || line.resolution === "covered") && input.action !== "reopen" && !(input.action==="transport_remove" && line.transport_facts.some(f=>f.linkedValid===false))) throw BadRequest("Сначала откройте подтверждённый расход повторно");
        if (input.action === "reopen" && line.resolution !== "final" && line.resolution !== "covered" && !line.legacy_exempt) throw BadRequest("Расход уже открыт");
        const facts=line.transport_facts??[];
        if(input.action.startsWith("transport_")&&!transportEligible(line)) throw BadRequest("Фактические поездки доступны только для строки доставки");
        if(facts.length && ["post","link","covered"].includes(input.action)) throw BadRequest("Добавьте поездку или оплатите её в списке фактических доставок");
        // Also warn about same-amount expenses belonging to another estimate
        // line or existing payroll/provider obligation; those are deliberately
        // not linkable as a second transport expense. Same sums may be distinct.
        const duplicateCandidate=(currency:Currency,amount:number)=>one(client,`SELECT 1 FROM finance.transactions t WHERE project_id=$1 AND kind='expense' AND currency=$2 AND amount=$3 AND voided_at IS NULL AND transfer_id IS NULL AND NOT EXISTS(SELECT 1 FROM finance.transport_cost_facts f WHERE f.transaction_id=t.id)`,[projectId,currency,amount]);
        const transportLink=async(id:string,expected?:{currency:Currency;amount:number})=>{
          const expense=await one<TxRow>(client,"SELECT * FROM finance.transactions WHERE id=$1 FOR UPDATE",[id]);
          if(!expense||expense.project_id!==projectId||expense.voided_at||expense.kind!=="expense"||expense.estimate_line_id&&expense.estimate_line_id!==lineId||expense.assignment_id||expense.contractor_id||expense.unit_id||expense.transfer_id||!["other","purchase","repair"].includes(expense.category)||expected&&(expense.currency!==expected.currency||Number(expense.amount)!==expected.amount)||await one(client,"SELECT 1 FROM finance.transport_cost_facts WHERE transaction_id=$1",[expense.id])) throw BadRequest("Выберите отдельный расход проекта с той же суммой и валютой; выплаты по ролям здесь не дублируются");
          if(!expense.estimate_line_id){
            await query(client,"INSERT INTO finance.transaction_project_history(transaction_id,old_project_id,new_project_id,old_included,new_included,actor_id) VALUES($1,$2,$2,$3,true,$4)",[expense.id,projectId,expense.included_in_estimate,actorId]);
            await query(client,"UPDATE finance.transactions SET estimate_line_id=$2,estimate_original_included=included_in_estimate,included_in_estimate=true,updated_by=$3,updated_at=clock_timestamp() WHERE id=$1",[expense.id,lineId,actorId]);
          }
          return expense;
        };
        let resolution: "pending" | "final" | "covered" = "pending";
        if(input.action==="transport_add") {
          const f=input.fact;
          const date=new Date(`${f.date}T00:00:00Z`);
          if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==f.date) throw BadRequest("Укажите действительную дату поездки");
          if((f.kind==="own_car")!==(f.settlement==="internal")||(f.kind==="team_courier")!==(f.settlement==="covered")) throw BadRequest("Амортизация не является долгом, курьер из команды учитывается отдельно в роли");
          if(f.settlement==="covered") {
            const source=await one<ProjectEstimateLineRow>(client,"SELECT * FROM finance.project_estimate_lines WHERE id=$1 AND project_id=$2 AND source='labor' AND source_ref_id IS NOT NULL AND is_hidden=false AND cost_eur>0",[f.sourceLineId,projectId]);
            if(!source||await one(client,"SELECT 1 FROM finance.transport_cost_facts WHERE source_line_id=$1",[f.sourceLineId])) throw BadRequest("Выберите отдельную, ещё не связанную строку работы курьера из сметы");
            await query(client,"INSERT INTO finance.transport_cost_facts(project_id,line_id,kind,fact_date,direction,payee,amount,currency,amount_eur,settlement,source_line_id,note,id) VALUES($1,$2,$3,$4,$5,$6,$7,'EUR',$7,'covered',$8,$9,$10)",[projectId,lineId,f.kind,f.date,f.direction,f.payee?.trim()||source.name,source.cost_eur,source.id,f.note?.trim()||"",input.requestKey]);
          } else if(f.settlement==="paid") {
            const expense=await transportLink(f.transactionId);
            if(facts.some(x=>x.settlement==="owed"&&x.currency===expense.currency&&x.amount===Number(expense.amount)))throw BadRequest("Есть неоплаченная поездка с той же суммой: используйте оплату существующей поездки");
            await query(client,"INSERT INTO finance.transport_cost_facts(project_id,line_id,kind,fact_date,direction,payee,amount,currency,amount_eur,settlement,transaction_id,note,id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'paid',$10,$11,$12)",[projectId,lineId,f.kind,f.date,f.direction,f.payee?.trim()||"",expense.amount,expense.currency,expense.amount_eur,expense.id,f.note?.trim()||"",input.requestKey]);
          } else {
            if(!Number.isFinite(f.amount)||f.amount<=0||f.amount>=1e12||Math.abs(f.amount*100-Math.round(f.amount*100))>0.000001) throw BadRequest("Некорректная сумма поездки");
            const rate=await currentRate(f.currency);
            if(f.settlement==="owed"&&!f.separateConfirmed&&await duplicateCandidate(f.currency,f.amount))throw BadRequest("Найден уже проведённый расход с такой же суммой. Свяжите его либо явно подтвердите, что это другая поездка");
            if(f.amount*rate>=1e12) throw BadRequest("Некорректная сумма расхода в EUR");
            await query(client,"INSERT INTO finance.transport_cost_facts(project_id,line_id,kind,fact_date,direction,payee,amount,currency,amount_eur,settlement,note,id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,ROUND($7::numeric*$9::numeric,2),$10,$11,$12)",[projectId,lineId,f.kind,f.date,f.direction,f.settlement==="internal"?"":f.payee?.trim()||"",f.amount,f.currency,rate,f.settlement,f.note?.trim()||"",input.requestKey]);
          }
        } else if(input.action==="transport_pay") {
          const f=facts.find(f=>f.id===input.factId&&f.settlement==="owed");
          if(!f) throw BadRequest("Выберите неоплаченную поездку");
          let expense:TxRow|null;
          if("transactionId" in input.payment) {
            expense=await transportLink(input.payment.transactionId,f);
          } else {
            if(!input.payment.separateConfirmed&&await duplicateCandidate(f.currency,f.amount))throw BadRequest("Найден уже проведённый расход с такой же суммой. Свяжите его либо явно подтвердите, что платите другой расход");
            const account=await one<AccountRow>(client,"SELECT * FROM finance.accounts WHERE id=$1 FOR UPDATE",[input.payment.accountId]);
            if(!account||account.currency!==f.currency)throw BadRequest("Выберите счёт в валюте поездки");
            const rate=await currentRate(f.currency);
            if(f.amount*rate>=1e12)throw BadRequest("Некорректная сумма расхода в EUR");
            const category=await one<CategoryRow>(client,"SELECT * FROM finance.transaction_categories WHERE seed_key='other_expense' AND active=true");
            if(!category)throw BadRequest("Категория прочих расходов недоступна");
            expense=await one<TxRow>(client,`INSERT INTO finance.transactions(account_id,project_id,kind,category,amount,currency,fx_rate_to_eur,amount_eur,note,created_by,request_key,category_id,included_in_estimate,estimate_line_id,estimate_original_included,created_at)
              VALUES($1,$2,'expense','other',$3,$4,$5,ROUND($3::numeric*$5::numeric,2),$6,$7,$8,$9,true,$10,false,clock_timestamp()) RETURNING *`,[account.id,projectId,f.amount,f.currency,rate,["Доставка",f.date,f.payee,f.note].filter(Boolean).join(" · ").slice(0,500),actorId,input.requestKey,category.id,lineId]);
            await query(client,"UPDATE finance.accounts SET balance=balance-$2 WHERE id=$1",[account.id,f.amount]);
          }
          if(!expense)throw Conflict("Расход не создан");
          await query(client,"UPDATE finance.transport_cost_facts SET settlement='paid',transaction_id=$2,amount_eur=$3 WHERE id=$1",[f.id,expense.id,expense.amount_eur]);
        } else if(input.action==="transport_remove") {
          const f=facts.find(f=>f.id===input.factId);
          if(!f||!input.note.trim())throw BadRequest("Выберите поездку и укажите причину");
          // Paid money remains in the journal/estimate. Only this classification is removed.
          await query(client,"DELETE FROM finance.transport_cost_facts WHERE id=$1 AND project_id=$2 AND line_id=$3",[f.id,projectId,lineId]);
        } else if (input.action === "post") {
          if (!Number.isFinite(input.amount) || input.amount <= 0 || input.amount >= 1e12 || Math.abs(input.amount*100-Math.round(input.amount*100))>0.000001) throw BadRequest("Некорректная сумма расхода");
          const account=await one<AccountRow>(client,"SELECT * FROM finance.accounts WHERE id=$1 FOR UPDATE",[input.accountId]);
          if(!account || account.currency!==input.currency) throw BadRequest("Выберите счёт в валюте оплаты");
          const rate=await currentRate(input.currency);
          if(input.amount*rate>=1e12) throw BadRequest("Некорректная сумма расхода в EUR");
          const note=input.note?.trim() || line.name;
          const category=await one<CategoryRow>(client,"SELECT * FROM finance.transaction_categories WHERE seed_key='other_expense' AND active=true");
          if(!category) throw BadRequest("Категория прочих расходов недоступна");
          await query(client,`INSERT INTO finance.transactions(account_id,project_id,kind,category,amount,currency,fx_rate_to_eur,amount_eur,note,created_by,request_key,category_id,included_in_estimate,estimate_line_id,estimate_original_included,created_at)
             VALUES($1,$2,'expense','other',$3,$4,$5,ROUND($3::numeric*$5::numeric,2),$6,$7,$8,$9,true,$10,false,clock_timestamp())`,
            [account.id,projectId,input.amount,input.currency,rate,note,actorId,input.requestKey,category.id,lineId]);
          await query(client,"UPDATE finance.accounts SET balance=balance-$2 WHERE id=$1",[account.id,input.amount]);
          resolution=input.final?"final":"pending";
        } else if(input.action==="link") {
          const expense=await one<TxRow>(client,"SELECT * FROM finance.transactions WHERE id=$1 FOR UPDATE",[input.transactionId]);
          if(!expense || expense.project_id!==projectId || expense.voided_at || expense.kind!=="expense" || expense.estimate_line_id || expense.assignment_id || expense.contractor_id || expense.unit_id || expense.transfer_id || !["other","purchase","repair"].includes(expense.category)) throw BadRequest("Выберите проведённый непривязанный расход этого проекта");
          // Capture old generic flag for audit and preserve cash; only add row identity.
          await query(client,`INSERT INTO finance.transaction_project_history(transaction_id,old_project_id,new_project_id,old_included,new_included,actor_id) VALUES($1,$2,$2,$3,true,$4)`,[expense.id,projectId,expense.included_in_estimate,actorId]);
          await query(client,"UPDATE finance.transactions SET estimate_line_id=$2,estimate_original_included=included_in_estimate,included_in_estimate=true,updated_by=$3,updated_at=clock_timestamp() WHERE id=$1",[expense.id,lineId,actorId]);
          resolution=input.final?"final":"pending";
        } else if(input.action==="unlink") {
          const expense=await one<TxRow>(client,"SELECT * FROM finance.transactions WHERE id=$1 FOR UPDATE",[input.transactionId]);
          if(!expense || expense.project_id!==projectId || expense.voided_at || expense.estimate_line_id!==lineId || !input.note.trim()) throw BadRequest("Выберите связанный расход и укажите причину");
          if(facts.some(f=>f.transactionId===expense.id))throw BadRequest("Сначала удалите классификацию поездки; деньги останутся в журнале");
          await query(client,`INSERT INTO finance.transaction_project_history(transaction_id,old_project_id,new_project_id,old_included,new_included,actor_id) VALUES($1,$2,$2,true,$3,$4)`,[expense.id,projectId,expense.estimate_original_included??false,actorId]);
          await query(client,"UPDATE finance.transactions SET estimate_line_id=NULL,included_in_estimate=COALESCE(estimate_original_included,false),estimate_original_included=NULL,updated_by=$2,updated_at=clock_timestamp() WHERE id=$1",[expense.id,actorId]);
        } else if(input.action==="finish") {
          if(facts.some(f=>f.settlement==="owed"||f.linkedValid===false))throw BadRequest("Остались неоплаченные поездки или изменённые связи");
          if(Number(line.actual_count)===0&&!facts.length) throw BadRequest("Проведите расход или подтвердите его отсутствие");
          resolution="final";
        } else if(input.action==="no_cost") {
          if(Number(line.actual_count)>0||facts.length) throw BadRequest("У строки уже есть фактические расходы");
          resolution="final";
        } else if(input.action==="covered") {
          if(facts.length)throw BadRequest("Нельзя подтвердить всю строку как покрытую, пока имеются фактические поездки");
          if(Number(line.actual_count)>0 || !input.sourceLineIds.length || new Set(input.sourceLineIds).size!==input.sourceLineIds.length || !input.note.trim() || !validateCovered) throw BadRequest("Укажите оплаченные исходные позиции объединённой строки");
          const posted=(await query<TxRow>(client,"SELECT * FROM finance.transactions WHERE project_id=$1",[projectId])).map(txDTO);
          const hiddenRefs=await query<{id:string;source:string;source_ref_id:string;cost_eur:string}>(client,
            "SELECT h.id,h.source,h.source_ref_id,h.cost_eur FROM finance.project_estimate_lines h WHERE h.project_id=$1 AND h.id=ANY($2::uuid[]) AND h.is_hidden AND h.source IN ('labor','contractor') AND h.cost_eur>0 AND h.source_ref_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM finance.manual_cost_coverage c WHERE c.project_id=h.project_id AND c.source_ref_id=h.source_ref_id)",[projectId,input.sourceLineIds]);
          const total=hiddenRefs.reduce((sum,r)=>sum+Number(r.cost_eur),0);
          if(hiddenRefs.length!==input.sourceLineIds.length || Math.abs(total-Number(line.cost_eur))>0.005) throw BadRequest("Сумма выбранных исходных позиций, не связанных с другой строкой, должна равняться плану строки");
          await validateCovered(projectId,posted,hiddenRefs);
          for(const hidden of hiddenRefs)await query(client,"INSERT INTO finance.manual_cost_coverage(source_line_id,source_ref_id,project_id,manual_line_id,cost_eur) VALUES($1,$2,$3,$4,$5)",[hidden.id,hidden.source_ref_id,projectId,lineId,hidden.cost_eur]);
          resolution="covered";
        } else if(input.action==="reopen") {
          await query(client,"DELETE FROM finance.manual_cost_coverage WHERE manual_line_id=$1 AND project_id=$2",[lineId,projectId]);
        }
        await query(client,`INSERT INTO finance.manual_cost_states(line_id,project_id,resolution,legacy_exempt,version) VALUES($1,$2,$3,false,1)
          ON CONFLICT(line_id) DO UPDATE SET resolution=$3,legacy_exempt=false,version=finance.manual_cost_states.version+1`,[lineId,projectId,resolution]);
        await query(client,"INSERT INTO finance.manual_cost_events(request_key,project_id,line_id,actor_id,input) VALUES($1,$2,$3,$4,$5)",[input.requestKey,projectId,lineId,actorId,JSON.stringify(input)]);
        return manualCostDTO((await load())!);
      });
      await bus.publish({type:"finance.manual_cost.changed",projectId,at:new Date().toISOString()});
      return result;
    },

    async replaceProjectEstimateLines(projectId, lines, settings, expectedLines) {
      if (lines.some(line => (line.discountType ?? "percent") === "percent" && (line.discountValue ?? 0) > 100)) throw BadRequest("процент скидки не может превышать 100");
      if (settings?.totalDiscountType === "percent" && settings.totalDiscountValue > 100) throw BadRequest("процент скидки не может превышать 100");
      const refs = lines.flatMap(line => line.sourceRefId ? [line.sourceRefId] : []);
      if (new Set(refs).size !== refs.length) throw BadRequest("источник не может повторяться в смете");
      if (lines.some(line => line.priceEUR < 0 || line.costEUR < 0)) throw BadRequest("цена и себестоимость не могут быть отрицательными");
      if (lines.some(line => line.discountType === "fixed_rsd" && (line.discountValue ?? 0) > 0) || (settings?.totalDiscountType === "fixed_rsd" && settings.totalDiscountValue > 0)) await currentRate("RSD");
      const savedLines = await tx(async (client) => {
        // Serialize complete replacements of the same project's economics.
        await query(client, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [projectId]);
        const existing = await query<ProjectEstimateLineRow>(client, `SELECT * FROM finance.project_estimate_lines WHERE project_id=$1`, [projectId]);
        if (expectedLines) {
          const fingerprint = (id: string, at: string | Date) => `${id}@${new Date(at).getTime()}`;
          const stored = new Set(existing.map(row => fingerprint(row.id, row.updated_at)));
          const expected = new Set(expectedLines.map(row => fingerprint(row.id, row.updatedAt)));
          if (stored.size !== expected.size || [...stored].some(item => !expected.has(item))) throw Conflict("смета изменена другим пользователем: обновите данные и повторите");
        }
        const previousById = new Map(existing.map(row => [row.id, row]));
        const transportRows=await query<{line_id:string}>(client,"SELECT DISTINCT line_id FROM finance.transport_cost_facts WHERE project_id=$1",[projectId]);
        for(const row of transportRows) {
          const next=lines.find(l=>l.id===row.line_id);
          if(!next||!Finance.isTransportEstimateLine({...next,source:next.source??"manual"}))throw BadRequest("Сначала удалите фактические поездки из строки доставки");
        }
        for(const line of lines) if(line.id&&!previousById.has(line.id)&&await one(client,"SELECT 1 FROM finance.manual_cost_events WHERE line_id=$1",[line.id])) throw BadRequest("Нельзя повторно использовать ID удалённой строки расхода");
        const knownStates = await query<{line_id:string;resolution:string;legacy_exempt:boolean;actual_count:string}>(client,
          `SELECT s.line_id,s.resolution,s.legacy_exempt,(SELECT COUNT(*)::text FROM finance.transactions t WHERE t.estimate_line_id=s.line_id AND t.voided_at IS NULL) AS actual_count FROM finance.manual_cost_states s WHERE s.project_id=$1`,[projectId]);
        const claims=await query<{source_line_id:string;source_ref_id:string;manual_line_id:string;cost_eur:string}>(client,"SELECT * FROM finance.manual_cost_coverage WHERE project_id=$1",[projectId]);
        for(const claim of claims){
          const previous=previousById.get(claim.source_line_id),next=lines.find(l=>l.id===claim.source_line_id);
          const beforeCombined=previousById.get(claim.manual_line_id),afterCombined=lines.find(l=>l.id===claim.manual_line_id);
          if(!next||!previous||!next.hidden||next.source!==previous.source||next.sourceRefId!==claim.source_ref_id||next.costEUR!==Number(claim.cost_eur)||!afterCombined||!beforeCombined||afterCombined.costEUR!==Number(beforeCombined.cost_eur))
            throw BadRequest("Сначала откройте сверку объединённой строки перед изменением связанных исходных позиций");
        }
        for(const state of knownStates) {
          const next=lines.find(l=>l.id===state.line_id);
          const protectedRow=state.resolution!=="pending" || Number(state.actual_count)>0;
          if(protectedRow && (!next || (next.source??"manual")!=="manual" || next.sourceRefId || next.hidden)) throw BadRequest("Нельзя удалить или скрыть строку со сверенными расходами; сначала откройте её и исправьте расходы");
          if(!next || (next.source??"manual")!=="manual" || next.sourceRefId || next.hidden)
            await query(client,"DELETE FROM finance.manual_cost_states WHERE line_id=$1",[state.line_id]);
        }

        await query(client, `DELETE FROM finance.project_estimate_lines WHERE project_id=$1`, [projectId]);
        for (const [sortOrder, line] of lines.entries()) {
          const previous = line.id ? previousById.get(line.id) : undefined;
          const inserted = await one<ProjectEstimateLineRow>(client,
            `INSERT INTO finance.project_estimate_lines
               (id, project_id, source, source_ref_id, section, name, qty, price_eur, cost_eur, discount_type, discount_value, comment, sort_order, is_hidden, zone, day_keys, is_shared)
             VALUES (COALESCE($1::uuid, gen_random_uuid()),$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
            [line.id ?? null, projectId, line.source ?? "manual", line.sourceRefId ?? null, line.section.trim() || "Прочее", line.name.trim(), line.qty, line.priceEUR, line.costEUR, line.discountType ?? "percent", line.discountValue ?? 0, line.comment?.trim() ?? "", sortOrder, line.hidden ?? false, line.zone === undefined ? previous?.zone ?? null : line.zone, line.dayKeys === undefined ? previous?.day_keys ?? null : line.dayKeys, line.isShared ?? previous?.is_shared ?? false]
          );
          // Older clients omit the field; never implicitly restore an exclusion.
          if (line.clientExcluded !== undefined && inserted) {
            const key = [projectId, inserted.source, inserted.source_ref_id ?? inserted.id];
            if (line.clientExcluded) await query(client, "INSERT INTO finance.project_estimate_exclusions (project_id,source,ref_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", key);
            else await query(client, "DELETE FROM finance.project_estimate_exclusions WHERE project_id=$1 AND (source='manual')=($2='manual') AND ref_id=$3", key);
          }
        }
        // A truly deleted manual row cannot be regenerated. Linked exclusion
        // IDs remain to survive reservation/role snapshot refreshes.
        await query(client, "DELETE FROM finance.project_estimate_exclusions e WHERE e.project_id=$1 AND e.source='manual' AND NOT EXISTS(SELECT 1 FROM finance.project_estimate_lines l WHERE l.project_id=e.project_id AND l.source='manual' AND COALESCE(l.source_ref_id,l.id)=e.ref_id)", [projectId]);
        if (settings) await query(client,
          `INSERT INTO finance.project_estimate_settings (project_id, total_discount_type, total_discount_value, updated_at)
           VALUES ($1,$2,$3,now()) ON CONFLICT (project_id) DO UPDATE SET total_discount_type=$2, total_discount_value=$3, updated_at=now()`,
          [projectId, settings.totalDiscountType, settings.totalDiscountValue]);
        return (await query<ManualCostRow>(client, manualCostSelect + " WHERE l.project_id=$1 ORDER BY l.sort_order, l.created_at",[projectId])).map(estimateLineDTO);
      });
      await bus.publish({ type: "finance.project_estimate.changed", projectId, at: new Date().toISOString() });
      return savedLines;
    },

    async updateProjectEstimateLineSchedule(projectId, lineId, input) {
      return tx(async client => {
        await query(client, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [projectId]);
        const row = await one<ProjectEstimateLineRow>(client,
          `UPDATE finance.project_estimate_lines SET
             zone=CASE WHEN $3 THEN $4 ELSE zone END,
             day_keys=CASE WHEN $5 THEN $6::text[] ELSE day_keys END,
             is_shared=CASE WHEN $7 THEN $8 ELSE is_shared END,
             updated_at=now()
           WHERE project_id=$1 AND id=$2 RETURNING *`,
          [projectId, lineId, input.zone !== undefined, input.zone ?? null, input.dayKeys !== undefined, input.dayKeys ?? null, input.isShared !== undefined, input.isShared ?? false]);
        if (!row) throw NotFound("estimate line", lineId);
        const result = await one<ManualCostRow>(client, manualCostSelect + " WHERE l.project_id=$1 AND l.id=$2", [projectId,lineId]);
        return estimateLineDTO(result!);
      });
    },

    async removeProjectEstimateLinesBySourceRef(sourceRefId) {
      // A hidden source row is the bookkeeping link beneath a manually merged
      // line. Keeping it hidden prevents a changed source from reappearing
      // beside that manual total and being counted twice.
      await query(db, `DELETE FROM finance.project_estimate_lines WHERE source_ref_id=$1 AND is_hidden=false`, [sourceRefId]);
    },

    async removeVisibleProjectEstimateLinesBySource(projectId, source) {
      await query(db,
        `DELETE FROM finance.project_estimate_lines
         WHERE project_id=$1 AND source=$2 AND is_hidden=false`,
        [projectId, source]
      );
    },

    async copyProjectEstimateLines(sourceProjectId, projectId, sourceRefMap = {}) {
      const [source, settings] = await Promise.all([
        this.listProjectEstimateLines(sourceProjectId),
        this.getProjectEstimateSettings(sourceProjectId),
      ]);
      const copied = await this.replaceProjectEstimateLines(projectId, source.map((line) => ({
        source: line.source,
        sourceRefId: line.sourceRefId ? sourceRefMap[line.sourceRefId] ?? null : null,
        section: line.section,
        zone: line.zone,
        dayKeys: line.dayKeys,
        isShared: line.isShared,
        name: line.name,
        qty: line.qty,
        priceEUR: line.priceEUR,
        costEUR: line.costEUR,
        discountType: line.discountType,
        discountValue: line.discountValue,
        comment: line.comment,
        hidden: line.hidden,
        clientExcluded: line.clientExcluded,
      })));
      await this.setProjectEstimateSettings(projectId, {
        totalDiscountType: settings.totalDiscountType,
        totalDiscountValue: settings.totalDiscountValue,
      });
      // A linked estimate snapshot may have been regenerated away just before
      // copying. The explicit presentation decision still follows its mapped
      // operational source; never copy an unmapped or manual ID by accident.
      for (const exclusion of await this.listProjectEstimateExclusions(sourceProjectId)) {
        const mapped = exclusion.source === "manual" ? undefined : sourceRefMap[exclusion.refId];
        if (mapped) await query(db,"INSERT INTO finance.project_estimate_exclusions (project_id,source,ref_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",[projectId,exclusion.source,mapped]);
      }
      return copied;
    },

    async getProjectEstimateSettings(projectId) {
      const row = await one<ProjectEstimateSettingsRow>(db, `SELECT * FROM finance.project_estimate_settings WHERE project_id=$1`, [projectId]);
      return estimateSettingsDTO(projectId, row);
    },

    async setProjectEstimateSettings(projectId, input) {
      if (input.totalDiscountType === "percent" && input.totalDiscountValue > 100) throw BadRequest("процент скидки не может превышать 100");
      if (input.totalDiscountType === "fixed_rsd" && input.totalDiscountValue > 0) await currentRate("RSD");
      const row = await tx(async client => {
        await query(client, "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [projectId]);
      return one<ProjectEstimateSettingsRow>(client,
        `INSERT INTO finance.project_estimate_settings (project_id, total_discount_type, total_discount_value, updated_at)
         VALUES ($1,$2,$3,now())
         ON CONFLICT (project_id) DO UPDATE SET total_discount_type=$2, total_discount_value=$3, updated_at=now()
         RETURNING *`,
        [projectId, input.totalDiscountType, input.totalDiscountValue]
      );
      });
      return estimateSettingsDTO(projectId, row);
    },

    async getInvoiceCompanySettings() {
      const row = await one<InvoiceCompanySettingsRow>(db, `SELECT * FROM finance.invoice_company_settings WHERE id=1`);
      if (!row) {
        return { name: "SEVER", requisites: "", phone: "+381 62 850 8797", email: "sever.beo.contact@gmail.com", telegram: "@sever_contact", website: "https://severbeo.rs", logoDataUrl: null };
      }
      return invoiceCompanyDTO(row);
    },

    async setInvoiceCompanySettings(input) {
      const row = await one<InvoiceCompanySettingsRow>(
        db,
        `INSERT INTO finance.invoice_company_settings (id, name, requisites, phone, email, telegram, website, logo_data_url, updated_at)
         VALUES (1,$1,$2,$3,$4,$5,$6,$7,now())
         ON CONFLICT (id) DO UPDATE SET
           name=$1,
           requisites=$2,
           phone=$3,
           email=$4,
           telegram=$5,
           website=$6,
           logo_data_url=$7,
           updated_at=now()
         RETURNING *`,
        [input.name, input.requisites, input.phone, input.email, input.telegram, input.website, input.logoDataUrl]
      );
      return invoiceCompanyDTO(row!);
    },

    async listInvoiceVersions(projectId) {
      const rows = await query<InvoiceVersionRow>(
        db,
        `SELECT * FROM finance.invoice_versions WHERE project_id=$1 ORDER BY created_at DESC LIMIT 20`,
        [projectId]
      );
      return rows.map(invoiceVersionDTO);
    },

    async createInvoiceVersion(input) {
      const rate = input.currency === "EUR" ? 1 : input.rateToEUR ?? await currentRate(input.currency);
      const company = input.company ?? await this.getInvoiceCompanySettings();
      const row = await tx(async client => {
        await query(client, "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [input.projectId]);
      return one<InvoiceVersionRow>(
        client,
        `INSERT INTO finance.invoice_versions
           (project_id, number, document_title, date, place, client_name, total_eur, currency, lang, lines, total_discount_type, total_discount_value, note, rate_to_eur, company, rental_period_days, template_id, template_version)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15::jsonb,$16,$17,$18)
         RETURNING *`,
        [
          input.projectId,
          input.number,
          input.documentTitle || input.number,
          input.date,
          input.place,
          input.clientName,
          input.totalEUR,
          input.currency,
          input.lang,
          JSON.stringify(input.lines),
          input.totalDiscountType,
          input.totalDiscountValue,
          input.note ?? "",
          rate,
          JSON.stringify(company),
          input.rentalPeriodDays,
          input.templateId,
          input.templateVersion,
        ]
      );
      });
      return invoiceVersionDTO(row!);
    },
  };
}
