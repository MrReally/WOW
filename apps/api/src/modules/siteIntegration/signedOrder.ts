import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { parseSiteWebhookPayload, type SiteWebhookPayloadDTO } from "@sever/contracts/site-integration";
import { SiteReviewError } from "./importPlan.js";
import { PermanentSiteWorkerError } from "./worker.js";

export interface SignedRequestRow { environment: string; external_order_id: string; raw_body: Buffer | null; payload_digest: string | null }
export const SIGNED_REQUEST_COLUMNS = "environment, external_order_id, raw_body, payload_digest";

/** Reads the order from the signed bytes, not from the queryable JSONB copy. */
export async function readSignedOrder(db: Pool, inboxId: string): Promise<SiteWebhookPayloadDTO> {
  const row = (await db.query<SignedRequestRow>(`SELECT ${SIGNED_REQUEST_COLUMNS} FROM site_integration.inbox WHERE id=$1`, [inboxId])).rows[0];
  if (!row) throw new PermanentSiteWorkerError("inbox_row_missing");
  return verifySignedOrder(row);
}

export function verifySignedOrder(row: SignedRequestRow): SiteWebhookPayloadDTO {
  if (!row.raw_body || !row.payload_digest) throw new SiteReviewError("manual_review_required", "signed_body_unavailable");
  if (createHash("sha256").update(row.raw_body).digest("hex") !== row.payload_digest) throw new PermanentSiteWorkerError("signed_body_digest_mismatch");
  let payload: SiteWebhookPayloadDTO;
  try { payload = parseSiteWebhookPayload(JSON.parse(row.raw_body.toString("utf8"))); }
  catch { throw new PermanentSiteWorkerError("invalid_payload"); }
  if (payload.id !== row.external_order_id || payload.source !== row.environment) throw new PermanentSiteWorkerError("inbox_identity_mismatch");
  return payload;
}
