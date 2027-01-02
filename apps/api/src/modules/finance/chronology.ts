import { query, one, type Sql } from "../../core/db.js";
import { Conflict, BadRequest } from "../../core/errors.js";
import { SEVER_TIME_ZONE } from "@sever/contracts";

/** Pure chronology: latest valid explicit balance reconciliation is authoritative.
 * Original adjustment amounts remain immutable audit facts, even when old rows are added. */
export const replayAccountBalancesSql=`SELECT a.id,a.balance::text AS stored_balance,
  (COALESCE(anchor.adjustment_balance_after,0)+COALESCE(SUM(CASE WHEN t.kind='income' THEN t.amount ELSE -t.amount END)
     FILTER(WHERE t.voided_at IS NULL AND t.category<>'rental_revenue'
       AND (anchor.id IS NULL OR (COALESCE(t.effective_at,t.created_at),COALESCE(t.effective_order_id,t.id))>(COALESCE(anchor.effective_at,anchor.created_at),COALESCE(anchor.effective_order_id,anchor.id)))),0))::text AS ledger_balance,
  a.currency
FROM finance.accounts a
LEFT JOIN LATERAL (
 SELECT id,effective_at,effective_order_id,created_at,adjustment_balance_after FROM finance.transactions
 WHERE account_id=a.id AND category='adjustment' AND voided_at IS NULL AND adjustment_balance_after IS NOT NULL
 ORDER BY COALESCE(effective_at,created_at) DESC,COALESCE(effective_order_id,id) DESC LIMIT 1
) anchor ON true
LEFT JOIN finance.transactions t ON t.account_id=a.id`;
export const replayGroupSql=` GROUP BY a.id,a.balance,a.currency,anchor.id,anchor.adjustment_balance_after,anchor.effective_at,anchor.effective_order_id,anchor.created_at`;
export interface ReplayRow {id:string;stored_balance:string;ledger_balance:string;currency:string}
export async function replayBalances(sql:Sql,ids?:string[]){
 return query<ReplayRow>(sql,replayAccountBalancesSql+(ids?" WHERE a.id=ANY($1::uuid[])":"")+replayGroupSql,ids?[ids]:[]);
}
export async function lockAndVerifyBalances(sql:Sql,ids:string[]) {
  const unique=[...new Set(ids)].sort();
  await query(sql,"SELECT id FROM finance.accounts WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE",[unique]);
  const rows=await replayBalances(sql,unique);
  if(rows.length!==unique.length||rows.some(row=>Number(row.stored_balance)!==Number(row.ledger_balance)))throw Conflict("Account balance does not match chronological reconciliation; review before changing historical transactions");
}
export async function updateReplayedBalances(sql:Sql,ids:string[]) {
  for(const row of await replayBalances(sql,[...new Set(ids)])) if(Number(row.stored_balance)!==Number(row.ledger_balance))
    await query(sql,"UPDATE finance.accounts SET balance=$2::numeric WHERE id=$1",[row.id,row.ledger_balance]);
}
export async function resolveEffectiveDate(sql:Sql,accountId:string,date:string):Promise<string>{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date+"T00:00:00Z"))||new Date(date+"T00:00:00Z").toISOString().slice(0,10)!==date)throw BadRequest("Invalid calendar date");
  const row=await one<{instant:Date;past:boolean;same_day_anchor:boolean}>(sql,`
  SELECT (($1::date+time '12:00') AT TIME ZONE $3::text) AS instant,
    $1::date < (clock_timestamp() AT TIME ZONE $3::text)::date AS past,
    EXISTS(SELECT 1 FROM finance.transactions WHERE account_id=$2 AND category='adjustment' AND adjustment_balance_after IS NOT NULL AND voided_at IS NULL
      AND (COALESCE(effective_at,created_at) AT TIME ZONE $3::text)::date=$1::date) AS same_day_anchor`,[date,accountId,SEVER_TIME_ZONE]);
  if(!row?.past)throw BadRequest("Accounting date must be in the past");
  if(row.same_day_anchor)throw Conflict("A reconciliation exists on this date. The actual time/order must be known before entering this transaction.");
  // Noon is an internal date-only sorting convention, not a claimed payment time.
  return row.instant.toISOString();
}
