import type { Pool, PoolClient } from "pg";
import type { Projects } from "@sever/contracts";
import type { SiteConversionBlocker, SiteConversionConfirmInput, SiteConversionLineDTO, SiteConversionPreviewDTO, SiteConversionReceiptDTO, SiteConversionTarget } from "@sever/contracts/site-integration";
import { BadRequest, Conflict, NotFound } from "../../core/errors.js";
import { env } from "../../env.js";
import { canonicalDigest } from "./canonicalJson.js";
import { buildSiteImportPlan, type PublishedMapping, type SiteImportPlan } from "./importPlan.js";
import { SIGNED_REQUEST_COLUMNS, verifySignedOrder, type SignedRequestRow } from "./signedOrder.js";

type Sql = Pool | PoolClient;
interface Draft { projectId: string; draft: Projects.ImportSiteDraftInput; prices: Record<string, number> }
interface Prepared { lines: SiteConversionLineDTO[]; blockers: SiteConversionBlocker[] }
interface Saved { reservations: string[]; contractorItems: string[]; estimate: { source: "equipment" | "contractor"; sourceRefId: string; name: string; qty: number; priceEUR: number; costEUR: number }[] }
export interface SiteConversionDependencies {
  lockWrites(sql: Sql, input: Draft): Promise<void>;
  targets(sql: Sql, draft: Projects.ImportSiteDraftInput, lock: boolean): Promise<SiteConversionTarget[]>;
  prepare(sql: Sql, input: Draft, targets: SiteConversionTarget[], lock: boolean): Promise<Prepared>;
  save(sql: Sql, input: Draft, plan: Prepared, targets: SiteConversionTarget[], costs: Record<string, number>): Promise<Saved>;
  financeEmpty(sql: Sql, projectId: string, lock: boolean): Promise<boolean>;
  writeEstimate(sql: Sql, projectId: string, lines: Saved["estimate"], discountEUR: number, totalCents: number): Promise<void>;
}
interface InboxRow extends SignedRequestRow { id: string; project_id: string | null; import_id: string | null; status: string; dismissed_at: Date | null; version: string }
interface SnapRow { digest: string; draft: SiteImportPlan["draft"]; delivery: SiteImportPlan["delivery"] }
interface ReceiptRow { request_digest: string; receipt: SiteConversionReceiptDTO }
const SCOPE = "source='sever-website' AND environment='test'";
const moneyCents = (value: string) => {
  const match = /^(\d{1,12})\.(\d{2})$/.exec(value);
  if (!match) throw Conflict("invalid frozen quote amount");
  const cents = Number(match[1]) * 100 + Number(match[2]);
  if (!Number.isSafeInteger(cents)) throw Conflict("invalid frozen quote amount");
  return cents;
};

export function createSiteConversion(db: Pool, deps: SiteConversionDependencies) {
  async function enabled(sql: Sql): Promise<boolean> {
    return !env.isProd && env.siteWorker.conversionEnabled && (await sql.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name === "sever_test";
  }
  async function load(sql: Sql, id: string, lock: boolean) {
    if (!await enabled(sql)) throw NotFound("site conversion", id);
    const row = (await sql.query<InboxRow>(`SELECT id::text,project_id::text,import_id::text,status,dismissed_at,updated_at::text AS version,${SIGNED_REQUEST_COLUMNS} FROM site_integration.inbox WHERE id=$1 AND ${SCOPE} ${lock ? "FOR UPDATE" : ""}`, [id])).rows[0];
    if (!row) throw NotFound("site conversion", id);
    if (row.status !== "imported" || !row.project_id || row.import_id !== row.id || row.dismissed_at) throw Conflict("site order is not an imported draft");
    return row;
  }
  async function receipt(sql: Sql, id: string) {
    return (await sql.query<ReceiptRow>("SELECT request_digest, receipt FROM site_integration.conversion_receipts WHERE inbox_id=$1", [id])).rows[0] ?? null;
  }
  /** Rebuild from signed bytes and the immutable mapped versions, then compare the complete original frozen plan. */
  async function frozen(sql: Sql, row: InboxRow) {
    try {
      const snap = (await sql.query<SnapRow>("SELECT digest,draft,delivery FROM site_integration.import_snapshots WHERE inbox_id=$1 AND import_id=$1", [row.id])).rows[0];
      const mappings = (await sql.query<{ snapshot: PublishedMapping }>("SELECT snapshot FROM site_integration.mapping_snapshots WHERE inbox_id=$1", [row.id])).rows;
      const quote = (await sql.query<{ currency:string; subtotal:string; discount_type:string; discount_value:string; quoted_total:string; lines:unknown; raw_quote:unknown }>("SELECT currency,subtotal,discount_type,discount_value,quoted_total,lines,raw_quote FROM site_integration.quote_snapshots WHERE inbox_id=$1", [row.id])).rows[0];
      if (!snap || !quote) throw new Error("snapshot missing");
      const payload = verifySignedOrder(row);
      const plan = buildSiteImportPlan(payload, new Map(mappings.map(({ snapshot }) => [snapshot.siteProductId, snapshot])));
      if (mappings.length !== plan.mappings.length || canonicalDigest(plan) !== snap.digest || canonicalDigest(plan.draft) !== canonicalDigest(snap.draft) || canonicalDigest(plan.delivery) !== canonicalDigest(snap.delivery) || canonicalDigest(plan.quote) !== canonicalDigest({ currency: quote.currency, subtotal: quote.subtotal, discountType: quote.discount_type, discountValue: quote.discount_value, quotedTotal: quote.quoted_total, lines: quote.lines, rawQuote: quote.raw_quote })) throw new Error("snapshot differs");
      const prices = Object.fromEntries(plan.quote.lines.map(line => [line.lineId, moneyCents(line.dailyTotal) * plan.draft.rentalDays]));
      const totalCents = moneyCents(plan.quote.quotedTotal), subtotalCents = moneyCents(plan.quote.subtotal);
      if (Object.values(prices).reduce((sum, cents) => sum + cents, 0) !== subtotalCents) throw new Error("priced lines differ");
      return { input: { projectId: row.project_id!, draft: { ...plan.draft, sourceImportId: row.id, digest: snap.digest }, prices }, totalCents, discountEUR: (subtotalCents - totalCents) / 100 };
    } catch {
      // Do not expose signed names/contacts/bytes or a parsing exception.
      throw Conflict("site quote or frozen plan cannot be verified");
    }
  }
  async function plan(sql: Sql, row: InboxRow, lock: boolean) {
    const { input, totalCents, discountEUR } = await frozen(sql, row);
    if (lock) await deps.lockWrites(sql, input);
    const targets = (await deps.targets(sql, input.draft, lock)).sort((a, b) => `${a.targetKind}:${a.targetId}`.localeCompare(`${b.targetKind}:${b.targetId}`));
    const prepared = await deps.prepare(sql, input, targets, lock);
    if (!await deps.financeEmpty(sql, input.projectId, lock)) prepared.blockers.push("finance_exists");
    const preview: SiteConversionPreviewDTO = {
      version: row.version, projectId: input.projectId, startsAt: input.draft.startsAt, endsAt: input.draft.endsAt,
      lines: prepared.lines, blockers: [...new Set(prepared.blockers)], quoteTotalEUR: totalCents / 100,
      canConvert: prepared.lines.length > 0 && !prepared.blockers.length && prepared.lines.every(line => !line.blockers.length),
      fingerprint: canonicalDigest({ version: row.version, draft: input.draft.digest, targets, prepared, totalCents }),
    };
    return { input, targets, prepared, preview, totalCents, discountEUR };
  }
  return {
    async preview(id: string): Promise<SiteConversionPreviewDTO> {
      const row = await load(db, id, false);
      if (await receipt(db, id)) throw Conflict("site order already converted");
      return (await plan(db, row, false)).preview;
    },
    async confirm(id: string, actorId: string, input: SiteConversionConfirmInput): Promise<SiteConversionReceiptDTO> {
      if (env.isProd) throw NotFound("site conversion", id);
      const client = await db.connect();
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL lock_timeout='5s'");
        await client.query("SET LOCAL statement_timeout='15s'");
        const row = await load(client, id, true);
        const digest = canonicalDigest(input);
        const previous = await receipt(client, id);
        if (previous) {
          if (previous.request_digest !== digest) throw Conflict("site order already converted with another decision");
          await client.query("COMMIT");
          return previous.receipt;
        }
        if (row.version !== input.version) throw Conflict("site order changed, reload it");
        const current = await plan(client, row, true);
        if (current.preview.fingerprint !== input.fingerprint || !current.preview.canConvert) throw Conflict("conversion plan changed or blocked, reload it");
        const supplierLines = current.preview.lines.filter(line => line.targetKind === "contractor_catalog");
        if (supplierLines.length && !input.acknowledgeSupplierPlanning) throw BadRequest("supplier orders are unbooked plans; acknowledgement required");
        const keys = Object.keys(input.supplierCostsEUR);
        if (keys.length !== supplierLines.length || supplierLines.some(line => !Object.hasOwn(input.supplierCostsEUR, line.requestId))) throw BadRequest("enter one supplier total for every contractor component");
        for (const value of Object.values(input.supplierCostsEUR)) {
          if (!Number.isFinite(value) || value < 0 || value > 99999999.99 || !/^\d+(?:\.\d{1,2})?$/.test(String(value))) throw BadRequest("invalid supplier total");
        }
        const saved = await deps.save(client, current.input, current.prepared, current.targets, input.supplierCostsEUR);
        await deps.writeEstimate(client, current.input.projectId, saved.estimate, current.discountEUR, current.totalCents);
        const result: SiteConversionReceiptDTO = { projectId: current.input.projectId, convertedAt: new Date().toISOString(), reservations: saved.reservations, contractorItems: saved.contractorItems, quoteTotalEUR: current.totalCents / 100 };
        await client.query("INSERT INTO site_integration.conversion_receipts (inbox_id,actor_id,request_digest,receipt) VALUES ($1,$2,$3,$4::jsonb)", [id, actorId, digest, JSON.stringify(result)]);
        await client.query("UPDATE site_integration.inbox SET updated_at=clock_timestamp() WHERE id=$1", [id]);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        // Concurrent stock writers and lock timeout are retryable only through a fresh preview.
        if (typeof error === "object" && error && "code" in error && ["55P03", "57014", "40P01", "40001"].includes(String(error.code))) throw Conflict("conversion changed while waiting, reload it");
        throw error;
      } finally { client.release(); }
    },
  };
}
