import { randomUUID } from "node:crypto";
import type { Pool, QueryResultRow } from "pg";
import { assertSiteWriteEnvironment, assertSiteWriteDatabase } from "../../core/siteWriteGate.js";
import { parseSiteWebhookPayload, type SiteInboxDTO, type SiteReviewReason } from "@sever/contracts/site-integration";
import { buildSiteImportPlan, loadPublishedMappings, SiteReviewError } from "./importPlan.js";

/** `attempts` counts claims of the current phase only. */
export type ClaimedInbox = Pick<SiteInboxDTO, "id" | "rawPayload" | "attempts" | "leaseToken" | "environment">;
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

/** The lease was lost: another worker owns the row, so nothing more may be recorded. */
export class StaleSiteLeaseError extends Error {
  constructor() { super("stale_lease"); }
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

export type SiteWorkerResult = "idle" | "ready_for_import" | "imported" | "needs_review" | "retry_scheduled" | "failed" | "stale_lease";

/** What a phase decided about a claimed row. Errors mean retry or permanent failure. */
export type SitePhaseOutcome =
  | { status: "ready_for_import" }
  | { status: "imported"; projectId: string }
  | { status: "needs_review"; reasons: SiteReviewReason[]; diagnostic: string };

/**
 * Both phases share statuses, so `phase` (set at claim) tells which one owns a
 * retry or an expired lease: a crashed import is never preflighted again.
 */
const PHASES = {
  preflight: { initialStatus: "received", attemptsColumn: "attempts" },
  import: { initialStatus: "ready_for_import", attemptsColumn: "import_attempts" },
} as const;
export type SiteWorkerPhase = keyof typeof PHASES;

function backoffSeconds(attempt: number): number {
  // 1, 2, 4, ... minutes, capped at one hour. Attempts are incremented at claim.
  return Math.min(3_600, 60 * 2 ** Math.max(0, attempt - 1));
}

function diagnostic(error: unknown, phase: SiteWorkerPhase): string {
  if (error instanceof RetryableSiteWorkerError || error instanceof PermanentSiteWorkerError) return error.diagnostic;
  return `${phase}_temporary_error`;
}

/**
 * Performs no writes. It runs the same strict planner as the import, so an order
 * that cannot become a draft goes to review before any import attempt.
 */
export function createSitePreflightHandler(db: Pool): SitePreflightHandler {
  return {
    async preflight(inbox) {
      let payload;
      try { payload = parseSiteWebhookPayload(inbox.rawPayload); }
      catch { throw new PermanentSiteWorkerError("invalid_payload"); }
      const mappings = await loadPublishedMappings(db, payload.items.map(item => item.id));
      try { buildSiteImportPlan(payload, mappings); }
      catch (error) {
        if (error instanceof SiteReviewError) return { kind: "needs_review", reasons: [error.reason], diagnostic: error.diagnostic };
        throw error;
      }
      return { kind: "ready" };
    },
  };
}

export function createSiteIntegrationWorker(db: Pool, handler: SitePreflightHandler, input: SiteWorkerOptions = {}) {
  return createLeasedInboxWorker(db, "preflight", async inbox => {
    const result = await handler.preflight(inbox);
    return result.kind === "ready" ? { status: "ready_for_import" } : { status: "needs_review", reasons: result.reasons, diagnostic: result.diagnostic };
  }, input);
}

/** Durable claim, lease, retry and fenced completion shared by both phases. */
export function createLeasedInboxWorker(
  db: Pool,
  phase: SiteWorkerPhase,
  run: (inbox: ClaimedInbox, leaseSeconds: number) => Promise<SitePhaseOutcome>,
  input: SiteWorkerOptions = {},
  /** Throws before anything is claimed when this database is not allowed. */
  guard: () => Promise<void> = async () => undefined,
) {
  const { initialStatus, attemptsColumn } = PHASES[phase];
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
      await assertSiteWriteDatabase(client);
      // A short transaction locks one eligible row; the phase runs after COMMIT.
      const result = await client.query<ClaimedInbox>(
        `WITH candidate AS (
           SELECT id
             FROM site_integration.inbox
            WHERE source=$3 AND environment='test' AND (
              status=$4
              OR (phase=$5 AND status='retryable_failure' AND (retry_after IS NULL OR retry_after <= now()))
              OR (phase=$5 AND status='processing' AND lease_expires_at <= now())
            )
            ORDER BY received_at, id
            FOR UPDATE SKIP LOCKED
            LIMIT 1
         )
         UPDATE site_integration.inbox inbox
            SET status='processing', phase=$5, lease_token=$1::uuid,
                lease_expires_at=now() + ($2::text || ' seconds')::interval,
                ${attemptsColumn}=inbox.${attemptsColumn} + 1, retry_after=NULL, updated_at=now()
           FROM candidate
          WHERE inbox.id=candidate.id
         RETURNING inbox.id::text AS id, inbox.raw_payload AS "rawPayload",
                   inbox.${attemptsColumn} AS attempts, inbox.lease_token::text AS "leaseToken", inbox.environment`,
        [token, String(options.leaseSeconds), options.source, initialStatus, phase],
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

  async function finish(id: string, leaseToken: string, status: SitePhaseOutcome["status"] | "failed" | "retryable_failure", lastError: string | null, reasons: SiteReviewReason[] = [], retrySeconds?: number, projectId?: string): Promise<boolean> {
    const result = await db.query<QueryResultRow>(
      `WITH locked AS MATERIALIZED (
         SELECT id FROM site_integration.inbox WHERE id=$1::uuid FOR UPDATE
       )
       UPDATE site_integration.inbox
          SET status=$3, lease_token=NULL, lease_expires_at=NULL, last_error=$4,
              review_reasons=$5::text[], retry_after=CASE WHEN $6::integer IS NULL THEN NULL ELSE now() + ($6::text || ' seconds')::interval END,
              project_id=COALESCE($7::uuid, inbox.project_id), updated_at=now()
         FROM locked
        WHERE inbox.id=locked.id AND inbox.status='processing' AND inbox.lease_token=$2::uuid
          AND inbox.lease_expires_at > clock_timestamp()
        RETURNING inbox.id`,
      [id, leaseToken, status, lastError, reasons, retrySeconds ?? null, projectId ?? null],
    );
    return result.rowCount === 1;
  }

  async function processOne(): Promise<SiteWorkerResult> {
    assertSiteWriteEnvironment();
    await guard();
    const inbox = await claim();
    if (!inbox) return "idle";
    try {
      const outcome = await run(inbox, options.leaseSeconds);
      const saved = outcome.status === "needs_review"
        ? await finish(inbox.id, inbox.leaseToken!, outcome.status, outcome.diagnostic, outcome.reasons)
        : await finish(inbox.id, inbox.leaseToken!, outcome.status, null, [], undefined, outcome.status === "imported" ? outcome.projectId : undefined);
      input.onDiagnostic?.({ event: "completed", status: saved ? outcome.status : "stale_lease" });
      return saved ? outcome.status : "stale_lease";
    } catch (error) {
      if (error instanceof StaleSiteLeaseError) {
        input.onDiagnostic?.({ event: "completed", status: "stale_lease" });
        return "stale_lease";
      }
      const permanent = error instanceof PermanentSiteWorkerError;
      const exhausted = inbox.attempts >= options.maxAttempts;
      const status = permanent || exhausted ? "failed" : "retryable_failure";
      const saved = await finish(inbox.id, inbox.leaseToken!, status, diagnostic(error, phase), [], status === "retryable_failure" ? backoffSeconds(inbox.attempts) : undefined);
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
