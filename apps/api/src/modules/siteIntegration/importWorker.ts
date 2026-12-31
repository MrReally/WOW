import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { Projects } from "@sever/contracts";
import { parseSiteWebhookPayload, type SiteWebhookPayloadDTO } from "@sever/contracts/site-integration";
import { AppError } from "../../core/errors.js";
import { canonicalDigest } from "./canonicalJson.js";
import { buildSiteImportPlan, loadPublishedMappings, SiteReviewError, type SiteImportPlan } from "./importPlan.js";
import { createLeasedInboxWorker, PermanentSiteWorkerError, StaleSiteLeaseError, type ClaimedInbox, type SitePhaseOutcome, type SiteWorkerOptions } from "./worker.js";

export type SiteImportTarget = Pick<Projects.SiteDraftEquipmentInput, "targetKind" | "targetId" | "contractorId">;

/** Public services of other modules, wired in the registry. */
export interface SiteImportDependencies {
  importDraft(input: Projects.ImportSiteDraftInput): Promise<Projects.ImportSiteDraftResult>;
  /** True when every target still exists, is not archived and belongs to its contractor. */
  targetsAvailable(targets: SiteImportTarget[]): Promise<boolean>;
}

interface RequestRow { environment: string; external_order_id: string; raw_body: Buffer | null; payload_digest: string | null }

/** Reads the order from the signed bytes, not from the queryable JSONB copy. */
async function readSignedOrder(db: Pool, inboxId: string): Promise<SiteWebhookPayloadDTO> {
  const row = (await db.query<RequestRow>(
    "SELECT environment, external_order_id, raw_body, payload_digest FROM site_integration.inbox WHERE id=$1", [inboxId])).rows[0];
  if (!row) throw new PermanentSiteWorkerError("inbox_row_missing");
  if (!row.raw_body || !row.payload_digest) throw new SiteReviewError("manual_review_required", "signed_body_unavailable");
  if (createHash("sha256").update(row.raw_body).digest("hex") !== row.payload_digest) throw new PermanentSiteWorkerError("signed_body_digest_mismatch");
  let payload: SiteWebhookPayloadDTO;
  try { payload = parseSiteWebhookPayload(JSON.parse(row.raw_body.toString("utf8"))); }
  catch { throw new PermanentSiteWorkerError("invalid_payload"); }
  if (payload.id !== row.external_order_id || payload.source !== row.environment) throw new PermanentSiteWorkerError("inbox_identity_mismatch");
  return payload;
}

/**
 * Confirms ownership and renews the lease in one statement. As in the worker's
 * completion, expiry is checked after waiting for the row lock.
 */
async function renewLease(db: Pool | PoolClient, inbox: ClaimedInbox, leaseSeconds: number): Promise<void> {
  const renewed = await db.query(
    `WITH locked AS MATERIALIZED (
       SELECT id FROM site_integration.inbox WHERE id=$1::uuid FOR UPDATE
     )
     UPDATE site_integration.inbox
        SET lease_expires_at=clock_timestamp() + ($3::text || ' seconds')::interval, updated_at=now()
       FROM locked
      WHERE inbox.id=locked.id AND inbox.status='processing' AND inbox.lease_token=$2::uuid
        AND inbox.lease_expires_at > clock_timestamp()
      RETURNING inbox.id`,
    [inbox.id, inbox.leaseToken, String(leaseSeconds)],
  );
  if (renewed.rowCount !== 1) throw new StaleSiteLeaseError();
}

async function loadFrozenDraft(db: Pool, inboxId: string): Promise<Projects.ImportSiteDraftInput | null> {
  const row = (await db.query<{ import_id: string; digest: string; draft: SiteImportPlan["draft"] }>(
    "SELECT import_id::text, digest, draft FROM site_integration.import_snapshots WHERE inbox_id=$1", [inboxId])).rows[0];
  return row ? { ...row.draft, sourceImportId: row.import_id, digest: row.digest } : null;
}

/** Phase 1: all snapshots and the stable import ID, in one fenced transaction. */
async function freeze(db: Pool, inbox: ClaimedInbox, leaseSeconds: number, plan: SiteImportPlan): Promise<Projects.ImportSiteDraftInput> {
  // The inbox row is already unique per signed order, so its ID is the stable import ID.
  const importId = inbox.id;
  const digest = canonicalDigest(plan);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await renewLease(client, inbox, leaseSeconds);
    await client.query("UPDATE site_integration.inbox SET import_id=$2 WHERE id=$1", [inbox.id, importId]);
    for (const mapping of plan.mappings) {
      await client.query("INSERT INTO site_integration.mapping_snapshots (inbox_id, site_line_id, mapping_version_id, snapshot) VALUES ($1,$2,$3,$4::jsonb)",
        [inbox.id, mapping.siteLineId, mapping.versionId, JSON.stringify(mapping.snapshot)]);
    }
    const { quote } = plan;
    await client.query(
      `INSERT INTO site_integration.quote_snapshots (inbox_id, currency, subtotal, discount_type, discount_value, quoted_total, lines, raw_quote)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)`,
      [inbox.id, quote.currency, quote.subtotal, quote.discountType, quote.discountValue, quote.quotedTotal, JSON.stringify(quote.lines), JSON.stringify(quote.rawQuote)]);
    await client.query("INSERT INTO site_integration.import_snapshots (inbox_id, import_id, digest, draft, delivery) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb)",
      [inbox.id, importId, digest, JSON.stringify(plan.draft), JSON.stringify(plan.delivery)]);
    await client.query("COMMIT");
    return { ...plan.draft, sourceImportId: importId, digest };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally { client.release(); }
}

/**
 * Resumable import: freeze the order, let projects create the draft once, then
 * record the project. A crash after any step resumes from the frozen order, and
 * a stale owner can neither freeze nor finish; at most it repeats the same draft.
 */
export function createSiteImportWorker(db: Pool, dependencies: SiteImportDependencies, input: SiteWorkerOptions = {}) {
  async function run(inbox: ClaimedInbox, leaseSeconds: number): Promise<SitePhaseOutcome> {
    try {
      let draft = await loadFrozenDraft(db, inbox.id);
      if (draft) await renewLease(db, inbox, leaseSeconds);
      else {
        const payload = await readSignedOrder(db, inbox.id);
        const plan = buildSiteImportPlan(payload, await loadPublishedMappings(db, payload.items.map(item => item.id)));
        if (!await dependencies.targetsAvailable(plan.draft.equipment)) throw new SiteReviewError("unavailable_product_target", "mapping_target_unavailable");
        draft = await freeze(db, inbox, leaseSeconds, plan);
      }
      const result = await dependencies.importDraft(draft);
      if (result.outcome === "needs_review") return { status: "needs_review", reasons: [result.reason], diagnostic: result.reason };
      return { status: "imported", projectId: result.projectId };
    } catch (error) {
      if (error instanceof SiteReviewError) return { status: "needs_review", reasons: [error.reason], diagnostic: error.diagnostic };
      // The same import ID with different data can never succeed by retrying.
      if (error instanceof AppError && error.status === 409) throw new PermanentSiteWorkerError("import_conflict");
      throw error;
    }
  }

  let allowed = false;
  return createLeasedInboxWorker(db, "import", run, input, async () => {
    if (allowed) return;
    // Checked here, not only at startup, so no caller can import elsewhere.
    const { rows } = await db.query<{ database: string }>("SELECT current_database() AS database");
    if (rows[0]?.database !== "sever_test") throw new Error("Site import is restricted to the isolated sever_test database");
    allowed = true;
  });
}
