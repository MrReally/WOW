import type { AuthContext, Finance } from "@sever/contracts";
import { one, query, type Sql } from "../../core/db.js";
import { Conflict } from "../../core/errors.js";
import { assertSiteWriteDatabase } from "../../core/siteWriteGate.js";
import type { EventBus } from "../../core/eventBus.js";
import type { SeverModule } from "../../core/module.js";
import { financeMigration } from "./migration.js";
import { createFinanceService } from "./service.js";
import { registerFinanceRoutes } from "./routes.js";

export function createFinanceModule(
  db: Sql,
  bus: EventBus,
  validateReferences?: (input: Finance.CreateTransactionInput) => Promise<void>,
  authorizeProject?: (auth: AuthContext, projectId: string) => Promise<void>,
  validateCovered?: (projectId: string, transactions: Finance.TransactionDTO[], hiddenRefs: {source: string; source_ref_id: string | null}[]) => Promise<void>,
  validateLockedSupplier?: (input: Finance.CreateTransactionInput) => Promise<void>, excludedSiteFinanceProjects?: (auth: AuthContext) => Promise<string[]>, excludedSiteTransportProjects?: (auth: AuthContext) => Promise<string[]>,validateHistoricalPayee?:(input:Finance.CreateTransactionInput,amountEUR:number,excludeTransactionId?:string)=>Promise<void>
): SeverModule<Finance.FinanceService> {
  const service = createFinanceService(db, bus, validateReferences, validateCovered, validateLockedSupplier,validateHistoricalPayee);
  return {
    name: "finance",
    migration: financeMigration,
    service,
    registerRoutes: (app, ctx) => registerFinanceRoutes(app, ctx, service, authorizeProject, excludedSiteFinanceProjects, excludedSiteTransportProjects),
  };
}

/** Checked under the caller's project finance lock, including partial payments. */
export async function hasSupplierPayment(sql: Sql, projectId: string, contractorId: string): Promise<boolean> {
  return !!await one(sql, "SELECT 1 FROM finance.transactions WHERE project_id=$1 AND contractor_id=$2 AND kind='expense' AND voided_at IS NULL LIMIT 1", [projectId, contractorId]);
}

/** Called inside the source transaction. Older editors classified contractor
 * lines as equipment. Only the exact project + item reference identifies them.
 * Each amount is independently editable and stored before discounts. */
export async function syncContractorEstimate(
  client: Sql, projectId: string, itemId: string,
  before: { qty: number; price: number; cost: number },
  after: { qty: number; price: number; cost: number } | null,
) {
  await query(client, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [projectId]);
  const linked = `project_id=$1 AND source_ref_id=$2 AND source IN ('equipment','contractor') AND NOT is_hidden`;
  if (!after) {
    await query(client, `DELETE FROM finance.project_estimate_lines WHERE ${linked}`, [projectId, itemId]);
    return;
  }
  await query(client, `UPDATE finance.project_estimate_lines SET
      source='contractor',
      qty=CASE WHEN qty=$3 THEN $4 ELSE qty END,
      price_eur=CASE WHEN price_eur=$5 THEN $6 ELSE price_eur END,
      cost_eur=CASE WHEN cost_eur=$7 THEN $8 ELSE cost_eur END,
      updated_at=GREATEST(clock_timestamp(), updated_at + interval '1 millisecond')
    WHERE ${linked}`,
    [projectId, itemId, before.qty, after.qty, before.price, after.price, before.cost, after.cost]);
}

/** The signed site estimate may initialize an untouched draft only. No transactions or invoice versions. */
export async function siteEstimateIsEmpty(client: Sql, projectId: string, lock = false): Promise<boolean> {
  if (lock) await query(client, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [projectId]);
  return !(await one(client, `SELECT 1 FROM finance.project_estimate_lines WHERE project_id=$1
    UNION ALL SELECT 1 FROM finance.project_estimate_settings WHERE project_id=$1
    UNION ALL SELECT 1 FROM finance.project_estimate_exclusions WHERE project_id=$1
    UNION ALL SELECT 1 FROM finance.invoice_versions WHERE project_id=$1
    UNION ALL SELECT 1 FROM finance.transactions WHERE project_id=$1
    UNION ALL SELECT 1 FROM finance.project_debt_writeoffs WHERE project_id=$1
    UNION ALL SELECT 1 FROM finance.manual_cost_states WHERE project_id=$1
    UNION ALL SELECT 1 FROM finance.manual_cost_events WHERE project_id=$1
    UNION ALL SELECT 1 FROM finance.manual_cost_coverage WHERE project_id=$1
    UNION ALL SELECT 1 FROM finance.transport_cost_facts WHERE project_id=$1 LIMIT 1`, [projectId]));
}
export async function writeSiteEstimate(client: Sql, projectId: string, lines: { source: "equipment" | "contractor"; sourceRefId: string; name: string; qty: number; priceEUR: number; costEUR: number }[], discountEUR: number, expectedTotalCents: number) {
  await assertSiteWriteDatabase(client);
  if (!await siteEstimateIsEmpty(client, projectId, true)) throw Conflict("project finances changed");
  const cents = (amount: number) => Math.round(amount * 100);
  if (!Number.isSafeInteger(expectedTotalCents) || lines.reduce((sum, line) => sum + cents(line.priceEUR), 0) - cents(discountEUR) !== expectedTotalCents) throw Conflict("site estimate total mismatch");
  for (const [index, line] of lines.entries()) {
    await query(client, `INSERT INTO finance.project_estimate_lines (project_id,source,source_ref_id,section,name,qty,price_eur,cost_eur,sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [projectId, line.source, line.sourceRefId, "Equipment", line.name, line.qty, line.priceEUR.toFixed(2), line.costEUR.toFixed(2), index]);
  }
  // A fixed EUR discount preserves the exact rounded signed total. The original percent remains in the immutable site quote.
  if (discountEUR > 0) await query(client, "INSERT INTO finance.project_estimate_settings (project_id,total_discount_type,total_discount_value) VALUES ($1,'fixed_eur',$2)", [projectId, discountEUR.toFixed(2)]);
}