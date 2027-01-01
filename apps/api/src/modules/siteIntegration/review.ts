import type { Pool } from "pg";
import type { Projects } from "@sever/contracts";
import type {
  SiteImportStatus, SiteOrderDetailDTO, SiteOrderListState, SiteOrderPageDTO, SiteOrderQuoteDTO, SiteOrderRequestedItemDTO,
  SiteOrderSourceDTO, SiteOrderSummaryDTO, SiteReviewReason, SiteWebhookPayloadDTO,
} from "@sever/contracts/site-integration";
import { BadRequest, Conflict, NotFound } from "../../core/errors.js";
import { env } from "../../env.js";
import { assertSiteWriteDatabase } from "../../core/siteWriteGate.js";
import { lineId, SiteReviewError } from "./importPlan.js";
import { SIGNED_REQUEST_COLUMNS, verifySignedOrder, type SignedRequestRow } from "./signedOrder.js";
import { PermanentSiteWorkerError } from "./worker.js";

/** Public services of other modules, wired in the registry. */
export interface SiteReviewDependencies {
  findProjectId(sourceImportId: string): Promise<string | null>;
  requestedEquipment(projectId: string): Promise<Projects.RequestedEquipmentItemDTO[]>;
  targetName(target: Pick<Projects.RequestedEquipmentItemDTO, "targetKind" | "targetId" | "contractorId">): Promise<{ name: string | null; contractorName: string | null }>;
}

/**
 * Problems that can disappear without changing the order: the catalog was
 * corrected or a service recovered. Everything else would fail the same way or
 * needs a decision about the client, so it is never offered for a retry.
 */
const RETRYABLE = new Set([
  "unknown_product_mapping", "mapping_differs_from_approved", "mapping_target_unavailable",
  "preflight_temporary_error", "import_temporary_error",
]);
const STATE = `CASE WHEN dismissed_at IS NOT NULL THEN 'dismissed' WHEN status='imported' THEN 'imported'
  WHEN status IN ('needs_review','failed') THEN 'attention' ELSE 'waiting' END`;
// updated_at keeps microseconds and moves with every change, by a worker or a person.
const COLUMNS = `id::text, external_order_id, status, ${STATE} AS state, last_error, review_reasons, project_id::text, received_at, updated_at::text AS version`;
const SCOPE = "source='sever-website' AND environment='test'";

interface InboxRow {
  id: string; external_order_id: string; status: SiteImportStatus; state: SiteOrderListState; last_error: string | null;
  review_reasons: SiteReviewReason[]; project_id: string | null; received_at: Date; version: string;
}
interface QuoteSnapshotRow {
  discount_value: string; quoted_total: string;
  lines: { lineId: string; name: { sr: string; ru: string; en: string }; quantity: number; unitDailyPrice: string }[];
  raw_quote: Pick<SiteWebhookPayloadDTO, "rental" | "totals" | "quoteRule">;
}

const mayRetry = (row: InboxRow) => row.state === "attention" && !!row.last_error && RETRYABLE.has(row.last_error);
const productName = ({ name }: { name: { sr: string; ru: string; en: string } }) => ({ sr: name.sr, ru: name.ru, en: name.en });

/** A missing or damaged request is shown without its content; the review code says why. */
function signedOrderOf(row: SignedRequestRow): SiteWebhookPayloadDTO | null {
  try { return verifySignedOrder(row); }
  catch (error) {
    if (error instanceof SiteReviewError || error instanceof PermanentSiteWorkerError) return null;
    throw error;
  }
}

/** Picked field by field: the signed body may carry fields nobody has reviewed. */
function sourceOf({ createdAt, lang, customer, delivery, rental, items }: SiteWebhookPayloadDTO): SiteOrderSourceDTO {
  return {
    createdAt, lang,
    customer: { name: customer.name, phone: customer.phone, telegram: customer.telegram, instagram: customer.instagram, other: customer.other, preferred: customer.preferred },
    delivery: { type: delivery.type, address: delivery.address },
    rental: { start: rental.start, end: rental.end, pickupTime: rental.pickupTime, returnTime: rental.returnTime, days: rental.days },
    items: items.map((item, index) => ({ lineId: lineId(index, item.id), name: productName(item), quantity: item.qty })),
  };
}

/** What the site signed. SEVER has not accepted its arithmetic. */
function signedQuote({ items, totals, rental, quoteRule }: SiteWebhookPayloadDTO): SiteOrderQuoteDTO {
  return {
    currency: "EUR",
    lines: items.map((item, index) => ({ lineId: lineId(index, item.id), name: productName(item), quantity: item.qty, unitDailyPrice: item.pricePerDay })),
    perDay: totals.perDay, rentalDays: rental.days, discountPercent: rental.discountPercent, total: totals.total, verified: false,
    ...(quoteRule === "sever_checkout_v1" ? { quoteRule: "sever_checkout_v1" as const } : {}),
  };
}

/** The checked quote exactly as it was frozen for the import. */
function frozenQuote(row: QuoteSnapshotRow): SiteOrderQuoteDTO {
  return {
    currency: "EUR",
    lines: row.lines.map(line => ({ lineId: line.lineId, name: productName(line), quantity: line.quantity, unitDailyPrice: Number(line.unitDailyPrice) })),
    perDay: row.raw_quote.totals.perDay, rentalDays: row.raw_quote.rental.days, discountPercent: Number(row.discount_value), total: Number(row.quoted_total), verified: true,
    ...(row.raw_quote.quoteRule === "sever_checkout_v1" ? { quoteRule: "sever_checkout_v1" as const } : {}),
  };
}

export function createSiteOrderReview(db: Pool, dependencies: SiteReviewDependencies) {
  let testDatabase: boolean | undefined;
  /** The same restriction as the import worker: nothing here exists elsewhere. */
  async function enabled(): Promise<boolean> {
    if (env.isProd) return false;
    testDatabase ??= (await db.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name === "sever_test";
    return testDatabase;
  }

  async function load(id: string): Promise<InboxRow> {
    if (!await enabled()) throw NotFound("site order", id);
    const row = (await db.query<InboxRow>(`SELECT ${COLUMNS} FROM site_integration.inbox WHERE id=$1 AND ${SCOPE}`, [id])).rows[0];
    if (!row) throw NotFound("site order", id);
    return row;
  }

  /** A crash can leave a draft that the queue does not know about yet. */
  const draftOf = async (row: InboxRow) => row.project_id ?? await dependencies.findProjectId(row.id);

  async function requested(projectId: string): Promise<SiteOrderRequestedItemDTO[]> {
    return Promise.all((await dependencies.requestedEquipment(projectId)).map(async item => ({
      id: item.id, lineId: item.siteLineId, targetKind: item.targetKind, ...await dependencies.targetName(item),
      siteQuantity: item.siteQuantity, requestedQuantity: item.requestedQuantity,
    })));
  }

  /** Locks the order, checks it is still what the person saw, changes only the queue state and records who did it. */
  async function act(id: string, input: { action: "retry" | "dismiss"; version: string; actorId: string; reason: string | null }) {
    const known = await load(id);
    if (input.action === "dismiss" && await draftOf(known)) throw Conflict("site order already has a draft project");
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      await assertSiteWriteDatabase(client);
      const row = (await client.query<InboxRow>(`SELECT ${COLUMNS} FROM site_integration.inbox WHERE id=$1 AND ${SCOPE} FOR UPDATE`, [id])).rows[0];
      if (!row) throw NotFound("site order", id);
      if (row.version !== input.version) throw Conflict("site order changed, reload it");
      if (row.state !== "attention") throw Conflict("site order does not need a decision");
      if (input.action === "retry") {
        if (!mayRetry(row)) throw Conflict("this problem cannot be solved by a retry");
        // A frozen order continues its import; anything else is checked again from the start.
        const frozen = !!(await client.query("SELECT 1 FROM site_integration.import_snapshots WHERE inbox_id=$1", [id])).rowCount;
        await client.query(
          `UPDATE site_integration.inbox
              SET status=$2, phase=$3, attempts=CASE WHEN $3='preflight' THEN 0 ELSE attempts END, import_attempts=0,
                  last_error=NULL, review_reasons='{}', retry_after=NULL, updated_at=clock_timestamp()
            WHERE id=$1`, [id, frozen ? "ready_for_import" : "received", frozen ? "import" : "preflight"]);
      } else {
        await client.query("UPDATE site_integration.inbox SET dismissed_at=now(), updated_at=clock_timestamp() WHERE id=$1", [id]);
      }
      await client.query(
        `INSERT INTO site_integration.review_actions (inbox_id, action, actor_id, previous_status, previous_error, previous_reasons, reason)
         VALUES ($1,$2,$3,$4,$5,$6::text[],$7)`,
        [id, input.action, input.actorId, row.status, row.last_error, row.review_reasons, input.reason]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally { client.release(); }
  }

  return {
    async summary(): Promise<SiteOrderSummaryDTO> {
      if (!await enabled()) return { enabled: false, needsAttention: 0 };
      const { rows } = await db.query<{ count: number }>(`SELECT count(*)::int AS count FROM site_integration.inbox WHERE ${SCOPE} AND ${STATE}='attention'`);
      return { enabled: true, needsAttention: rows[0]!.count };
    },

    async list(filter: { state?: SiteOrderListState; cursor?: string; limit: number }): Promise<SiteOrderPageDTO> {
      if (!await enabled()) throw NotFound("site orders", "queue");
      const { rows } = await db.query<InboxRow & SignedRequestRow>(
        `SELECT ${COLUMNS}, ${SIGNED_REQUEST_COLUMNS} FROM site_integration.inbox
          WHERE ${SCOPE} AND ($1::text IS NULL OR ${STATE}=$1)
            AND ($2::uuid IS NULL OR (received_at, id) < (SELECT c.received_at, c.id FROM site_integration.inbox c WHERE c.id=$2))
          ORDER BY received_at DESC, id DESC LIMIT $3`, [filter.state ?? null, filter.cursor ?? null, filter.limit + 1]);
      const page = rows.slice(0, filter.limit);
      return {
        items: page.map(row => {
          const order = signedOrderOf(row);
          return {
            id: row.id, externalOrderId: row.external_order_id, state: row.state, status: row.status, code: row.last_error,
            summary: order && { customerName: order.customer.name, itemCount: order.items.length, rentalStart: order.rental.start, rentalEnd: order.rental.end },
            projectId: row.project_id, receivedAt: row.received_at.toISOString(),
          };
        }),
        nextCursor: rows.length > filter.limit ? page.at(-1)!.id : null,
      };
    },

    async detail(id: string, access: { finance: boolean; manage: boolean; convert?: boolean }): Promise<SiteOrderDetailDTO> {
      const row = await load(id);
      const [projectId, signed, frozen, history, converted] = await Promise.all([
        draftOf(row),
        db.query<SignedRequestRow>(`SELECT ${SIGNED_REQUEST_COLUMNS} FROM site_integration.inbox WHERE id=$1`, [id]),
        db.query<QuoteSnapshotRow>("SELECT discount_value, quoted_total, lines, raw_quote FROM site_integration.quote_snapshots WHERE inbox_id=$1", [id]),
        db.query<{ action: "retry" | "dismiss"; reason: string | null; created_at: Date }>(
          "SELECT action, reason, created_at FROM site_integration.review_actions WHERE inbox_id=$1 ORDER BY created_at, id", [id]),
        db.query("SELECT 1 FROM site_integration.conversion_receipts WHERE inbox_id=$1", [id]),
      ]);
      const order = signedOrderOf(signed.rows[0]!);
      const snapshot = frozen.rows[0];
      return {
        id: row.id, externalOrderId: row.external_order_id, state: row.state, status: row.status, receivedAt: row.received_at.toISOString(), projectId,
        source: order && sourceOf(order),
        quote: !access.finance ? null : snapshot ? frozenQuote(snapshot) : order && signedQuote(order),
        quoteHidden: !access.finance,
        conversion: { canPrepare: !!access.convert && !!env.siteWorker.conversionEnabled && row.status === "imported" && !!row.project_id && !converted.rowCount, converted: !!converted.rowCount },
        requestedEquipment: projectId ? await requested(projectId) : [],
        review: {
          code: row.last_error, reasons: row.review_reasons,
          canRetry: access.manage && mayRetry(row),
          canDismiss: access.manage && row.state === "attention" && !projectId,
        },
        history: history.rows.map(action => ({ action: action.action, at: action.created_at.toISOString(), reason: action.reason })),
        version: row.version,
      };
    },

    /** Only queues the order again; the workers, if enabled, do the rest. */
    async retry(id: string, input: { version: string; actorId: string }): Promise<void> {
      await act(id, { ...input, action: "retry", reason: null });
    },
    async dismiss(id: string, input: { version: string; actorId: string; reason: string }): Promise<void> {
      const reason = input.reason.trim();
      if (!reason) throw BadRequest("укажите причину");
      await act(id, { ...input, action: "dismiss", reason });
    },
  };
}
