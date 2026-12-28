import type { AuthContext, Finance } from "@sever/contracts";
import { query, type Sql } from "../../core/db.js";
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
  validateCovered?: (projectId: string, transactions: Finance.TransactionDTO[], hiddenRefs: {source: string; source_ref_id: string | null}[]) => Promise<void>
): SeverModule<Finance.FinanceService> {
  const service = createFinanceService(db, bus, validateReferences, validateCovered);
  return {
    name: "finance",
    migration: financeMigration,
    service,
    registerRoutes: (app, ctx) => registerFinanceRoutes(app, ctx, service, authorizeProject),
  };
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
