import { randomUUID } from "node:crypto";
import type { Pool, QueryResultRow } from "pg";
import { parseSiteWebhookPayload, type SiteInboxDTO, type SiteReviewReason } from "@sever/contracts/site-integration";

type ClaimedInbox = Pick<SiteInboxDTO, "id" | "rawPayload" | "attempts" | "leaseToken" | "environment">;
export type SitePreflightResult =
  | { kind: "ready" }
  | { kind: "needs_review"; reasons: SiteReviewReason[]; diagnostic: string };

/** An expected transient condition. All other exceptions are also retried safely. */
export class RetryableSiteWorkerError extends Error {
  constructor(public readonly diagnostic = "preflight_temporary_error") { super(diagnostic); }
}

/** An expected malformed/unsupported payload which can never succeed on retry. */
export class PermanentSiteWorkerError extends Error {
  constructor(public readonly diagnostic = "invalid_payload") { super(diagnostic); }
}

export interface SitePreflightHandler {
  preflight(inbox: ClaimedInbox): Promise<SitePreflightResult>;
}

export interface SiteWorkerOptions {
  /** Source isolation is explicit; production R3 uses the webhook's source. */
  source?: string;
  concurrency?: number;
  leaseSeconds?: number;
  maxAttempts?: number;
  pollMs?: number;
  onDiagnostic?: (event: { event: "claimed" | "completed" | "database_unavailable"; status?: string }) => void;
}

export type SiteWorkerResult = "idle" | "ready_for_import" | "needs_review" | "retry_scheduled" | "failed" | "stale_lease";

function backoffSeconds(attempt: number): number {
  // 1, 2, 4, ... minutes, capped at one hour. Attempts are incremented at claim.
  return Math.min(3_600, 60 * 2 ** Math.max(0, attempt - 1));
}

function diagnostic(error: unknown): string {
  if (error instanceof RetryableSiteWorkerError || error instanceof PermanentSiteWorkerError) return error.diagnostic;
  return "preflight_temporary_error";
}

/**
 * R3 default handler performs no business writes. R4 can replace this object
 * with an import handler without changing the claim/lease protocol.
 */
export function createSitePreflightHandler(db: Pool): SitePreflightHandler {
  return {
    async preflight(inbox) {
      let payload;
      try { payload = parseSiteWebhookPayload(inbox.rawPayload); }
      catch { throw new PermanentSiteWorkerError("invalid_payload"); }
      const ids = [...new Set(payload.items.map(item => item.id))];
      const found = await db.query<{ site_product_id: string }>(
        `SELECT m.site_product_id
           FROM site_integration.product_mappings m
           JOIN site_integration.product_mapping_versions v ON v.mapping_id=m.id
          WHERE m.source='sever-site' AND m.archived_at IS NULL
            AND m.site_product_id = ANY($1::text[]) AND v.status='published'`,
        [ids],
      );
      if (found.rows.length !== ids.length) {
        return { kind: "needs_review", reasons: ["unknown_product"], diagnostic: "unknown_product_mapping" };
      }
      return { kind: "ready" };
    },
  };
}

export function createSiteIntegrationWorker(db: Pool, handler: SitePreflightHandler, input: SiteWorkerOptions = {}) {
  const options = {
    source: input.source ?? "sever-website",
    concurrency: input.concurrency ?? 1,
    leaseSeconds: input.leaseSeconds ?? 30,
    maxAttempts: input.maxAttempts ?? 5,
    pollMs: input.pollMs ?? 1_000,
  };
  let stopping = false;
  let timer: NodeJS.Timeout | undefined;
  const inFlight = new Set<Promise<unknown>>();

  async function claim(): Promise<ClaimedInbox | null> {
    const client = await db.connect();
    const token = randomUUID();
    try {
      await client.query("BEGIN");
      // A short transaction locks one eligible row; preflight happens after COMMIT.
      const result = await client.query<ClaimedInbox>(
        `WITH candidate AS (
           SELECT id
             FROM site_integration.inbox
            WHERE source=$3 AND environment='test' AND (
              status='received'
              OR (status='retryable_failure' AND (retry_after IS NULL OR retry_after <= now()))
              OR (status='processing' AND lease_expires_at <= now())
            )
            ORDER BY received_at, id
            FOR UPDATE SKIP LOCKED
            LIMIT 1
         )
         UPDATE site_integration.inbox inbox
            SET status='processing', lease_token=$1::uuid,
                lease_expires_at=now() + ($2::text || ' seconds')::interval,
                attempts=inbox.attempts + 1, retry_after=NULL, updated_at=now()
           FROM candidate
          WHERE inbox.id=candidate.id
         RETURNING inbox.id::text AS id, inbox.raw_payload AS "rawPayload",
                   inbox.attempts, inbox.lease_token::text AS "leaseToken", inbox.environment`,
        [token, String(options.leaseSeconds), options.source],
      );
      await client.query("COMMIT");
      const row = result.rows[0] ?? null;
      if (row) input.onDiagnostic?.({ event: "claimed" });
      return row;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally { client.release(); }
  }

  async function finish(id: string, leaseToken: string, status: "ready_for_import" | "needs_review" | "failed" | "retryable_failure", lastError: string | null, reasons: SiteReviewReason[] = [], retrySeconds?: number): Promise<boolean> {
    const result = await db.query<QueryResultRow>(
      `WITH locked AS MATERIALIZED (
         SELECT id FROM site_integration.inbox WHERE id=$1::uuid FOR UPDATE
       )
       UPDATE site_integration.inbox
          SET status=$3, lease_token=NULL, lease_expires_at=NULL, last_error=$4,
              review_reasons=$5::text[], retry_after=CASE WHEN $6::integer IS NULL THEN NULL ELSE now() + ($6::text || ' seconds')::interval END,
              updated_at=now()
         FROM locked
        WHERE inbox.id=locked.id AND inbox.status='processing' AND inbox.lease_token=$2::uuid
          AND inbox.lease_expires_at > clock_timestamp()
        RETURNING inbox.id`,
      [id, leaseToken, status, lastError, reasons, retrySeconds ?? null],
    );
    return result.rowCount === 1;
  }

  async function processOne(): Promise<SiteWorkerResult> {
    const inbox = await claim();
    if (!inbox) return "idle";
    try {
      const result = await handler.preflight(inbox);
      const status = result.kind === "ready" ? "ready_for_import" : "needs_review";
      const saved = await finish(inbox.id, inbox.leaseToken!, status, result.kind === "ready" ? null : result.diagnostic, result.kind === "ready" ? [] : result.reasons);
      input.onDiagnostic?.({ event: "completed", status: saved ? status : "stale_lease" });
      return saved ? status : "stale_lease";
    } catch (error) {
      const permanent = error instanceof PermanentSiteWorkerError;
      const exhausted = inbox.attempts >= options.maxAttempts;
      const status = permanent || exhausted ? "failed" : "retryable_failure";
      const saved = await finish(inbox.id, inbox.leaseToken!, status, diagnostic(error), [], status === "retryable_failure" ? backoffSeconds(inbox.attempts) : undefined);
      input.onDiagnostic?.({ event: "completed", status: saved ? status : "stale_lease" });
      return saved ? (status === "failed" ? "failed" : "retry_scheduled") : "stale_lease";
    }
  }

  async function runOnce(): Promise<SiteWorkerResult[]> {
    return Promise.all(Array.from({ length: options.concurrency }, () => processOne()));
  }

  function schedule() {
    if (stopping) return;
    timer = setTimeout(async () => {
      const cycle = runOnce();
      inFlight.add(cycle);
      try { await cycle; }
      catch { input.onDiagnostic?.({ event: "database_unavailable" }); }
      finally { inFlight.delete(cycle); schedule(); }
    }, options.pollMs);
  }

  return {
    start() { if (!timer && !stopping) schedule(); },
    async stop() {
      stopping = true;
      if (timer) clearTimeout(timer);
      await Promise.allSettled([...inFlight]);
    },
    processOne,
    runOnce,
    options,
  };
}
