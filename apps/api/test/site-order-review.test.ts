import { createHash, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ALL_PERMISSIONS, type Permission } from "@sever/contracts";
import type { SiteOrderDetailDTO, SiteOrderPageDTO } from "@sever/contracts/site-integration";
import { pool } from "../src/core/db.js";
import { EventBus } from "../src/core/eventBus.js";
import { runMigrations } from "../src/core/migrate.js";
import { env } from "../src/env.js";
import { createSiteImportWorker, type SiteImportDependencies } from "../src/modules/siteIntegration/importWorker.js";
import { createSiteOrderReview } from "../src/modules/siteIntegration/review.js";
import { StaleSiteLeaseError } from "../src/modules/siteIntegration/worker.js";
import { createModules } from "../src/registry.js";
import { caller, phone, receive, seedSiteCatalog, siteOrder, siteTestApp, type Caller } from "./siteOrderFixtures.js";

const bus = new EventBus();
const wiring = createModules(bus);
const { app, request } = siteTestApp(wiring);
const preflight = () => wiring.siteIntegration.service.createWorker().processOne();
const imports = () => wiring.siteIntegration.service.createImportWorker().processOne();
const importer = (change: Partial<SiteImportDependencies>, maxAttempts = 5) =>
  createSiteImportWorker(pool, { importDraft: input => wiring.projects.service.importSiteDraft(input), targetsAvailable: async () => true, ...change }, { maxAttempts });

let owner: Caller, cleanCatalog: () => Promise<void>;
const detail = async (id: string, who = owner) => (await request(who, "GET", `/api/site-orders/${id}`)).json() as SiteOrderDetailDTO;
const act = (id: string, action: "retry" | "dismiss", body: object, who = owner) => request(who, "POST", `/api/site-orders/${id}/${action}`, body);
const row = async (id: string) => (await pool.query("SELECT status, phase, attempts, import_attempts, last_error, review_reasons, project_id::text, dismissed_at, updated_at::text FROM site_integration.inbox WHERE id=$1", [id])).rows[0];
const actions = async (id: string) => (await pool.query("SELECT action, actor_id::text, previous_status, previous_error, reason FROM site_integration.review_actions WHERE inbox_id=$1 ORDER BY created_at", [id])).rows;

/** An order whose product was not in the catalog yet: the typical case for a retry. */
async function unknownProduct() {
  const id = await receive(wiring);
  await pool.query("UPDATE site_integration.product_mappings SET archived_at=now() WHERE site_product_id='behringer-x32'");
  try { expect(await preflight()).toBe("needs_review"); }
  finally { await pool.query("UPDATE site_integration.product_mappings SET archived_at=NULL WHERE site_product_id='behringer-x32'"); }
  return id;
}
/** An order that no retry can fix. */
async function badQuote() {
  const id = await receive(wiring, { totals: { perDay: 1, total: 2, currency: "EUR" } });
  expect(await preflight()).toBe("needs_review");
  return id;
}
async function allCounts(): Promise<Record<string, number>> {
  const tables = (await pool.query<{ name: string }>("SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema') ORDER BY 1")).rows;
  const counts = (await pool.query<{ name: string; count: number }>(tables.map(({ name }) => `SELECT '${name}' AS name, count(*)::int AS count FROM ${name}`).join(" UNION ALL "))).rows;
  return Object.fromEntries(counts.map(({ name, count }) => [name, count]));
}

describe.sequential("R5 site order review actions", () => {
  beforeAll(async () => {
    await runMigrations();
    cleanCatalog = await seedSiteCatalog(wiring);
    owner = await caller(wiring, [...ALL_PERMISSIONS]);
  }, 60_000);
  afterAll(async () => { await app.close(); await cleanCatalog(); });

  it("requires view, manage and access to every project for each action", async () => {
    const id = await unknownProduct(), { version } = await detail(id);
    const sets: Permission[][] = [
      ["siteOrders.manage", "projects.manage"], ["siteOrders.view", "projects.manage"], ["siteOrders.view", "siteOrders.manage"], ["projects.manage", "projects.reservation.manage", "finance.manage"],
    ];
    for (const permissions of sets) {
      const who = await caller(wiring, permissions);
      expect((await act(id, "retry", { version }, who)).statusCode, permissions.join()).toBe(403);
      expect((await act(id, "dismiss", { version, reason: "причина" }, who)).statusCode, permissions.join()).toBe(403);
    }
    expect(await actions(id)).toEqual([]);
    const allowed = await caller(wiring, ["siteOrders.view", "siteOrders.manage", "projects.manage"]);
    const done = await act(id, "retry", { version }, allowed);
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({ quote: null, quoteHidden: true, state: "waiting" });
    expect(await imports()).toBe("idle");
    expect(await preflight()).toBe("ready_for_import");
    expect(await imports()).toBe("imported");
  });

  it("grants the new permissions to no role except the owner's", async () => {
    const roles = await wiring.people.service.listRoles();
    for (const role of roles.filter(found => !found.isOwner && found.name.startsWith("R5 ") === false)) {
      expect(role.permissions.filter(key => key.startsWith("siteOrders.")), role.name).toEqual([]);
    }
  });

  it("changes only the queue and its action history", async () => {
    const retried = await unknownProduct(), dismissed = await badQuote();
    const versions = [(await detail(retried)).version, (await detail(dismissed)).version];
    const before = await allCounts(), events = bus.history().length;
    expect((await act(retried, "retry", { version: versions[0] })).statusCode).toBe(200);
    expect((await act(dismissed, "dismiss", { version: versions[1], reason: "  Тестовый заказ  " })).statusCode).toBe(200);
    const after = await allCounts();
    expect(Object.fromEntries(Object.keys(after).filter(name => after[name] !== before[name]).map(name => [name, after[name]! - before[name]!]))).toEqual({ "site_integration.review_actions": 2 });
    expect(bus.history()).toHaveLength(events);

    expect(await row(retried)).toMatchObject({ status: "received", phase: "preflight", attempts: 0, import_attempts: 0, last_error: null, review_reasons: [] });
    expect(await actions(retried)).toEqual([{ action: "retry", actor_id: owner.id, previous_status: "needs_review", previous_error: "unknown_product_mapping", reason: null }]);
    expect(await actions(dismissed)).toEqual([{ action: "dismiss", actor_id: owner.id, previous_status: "needs_review", previous_error: "daily_total_mismatch", reason: "Тестовый заказ" }]);
    expect(await detail(dismissed)).toMatchObject({ state: "dismissed", review: { canRetry: false, canDismiss: false }, history: [{ action: "dismiss", reason: "Тестовый заказ" }] });
    await expect(pool.query("DELETE FROM site_integration.review_actions WHERE inbox_id=$1", [dismissed])).rejects.toThrow("is immutable");

    expect(await preflight()).toBe("ready_for_import");
    expect(await imports()).toBe("imported");
    expect([await preflight(), await imports()]).toEqual(["idle", "idle"]);
    expect(await row(dismissed)).toMatchObject({ status: "needs_review", project_id: null });
  });

  it("offers a retry only for problems a retry can solve", async () => {
    const id = await badQuote();
    for (const [code, allowed] of Object.entries({
      unknown_product_mapping: true, mapping_differs_from_approved: true, mapping_target_unavailable: true, preflight_temporary_error: true, import_temporary_error: true,
      daily_total_mismatch: false, total_mismatch: false, pickup_time_unresolved: false, missing_contact: false, signed_body_digest_mismatch: false, inbox_identity_mismatch: false,
      import_conflict: false, ambiguous_contact_identity: false, fractional_requested_quantity: false, invalid_payload: false,
    })) {
      await pool.query("UPDATE site_integration.inbox SET last_error=$2 WHERE id=$1", [id, code]);
      const found = await detail(id);
      expect(found.review, code).toMatchObject({ code, canRetry: allowed, canDismiss: true });
      if (!allowed) expect((await act(id, "retry", { version: found.version })).statusCode, code).toBe(409);
    }
    expect(await actions(id)).toEqual([]);
  });

  it("leaves an order with ambiguous contacts to a person", async () => {
    const { customer } = siteOrder({ customer: { ...siteOrder().customer, phone: phone() } });
    await receive(wiring, { customer });
    expect([await preflight(), await imports()]).toEqual(["ready_for_import", "imported"]);
    const id = await receive(wiring, { customer: { ...customer, name: "Другой Человек" } });
    expect([await preflight(), await imports()]).toEqual(["ready_for_import", "needs_review"]);
    const found = await detail(id);
    expect(found).toMatchObject({ projectId: null, quote: { verified: true }, review: { reasons: ["ambiguous_contact_identity"], canRetry: false, canDismiss: true } });
    expect((await act(id, "retry", { version: found.version })).statusCode).toBe(409);
  });

  it("rejects stale, repeated and invalid requests without recording them", async () => {
    const id = await unknownProduct(), { version } = await detail(id);
    for (const [action, body] of [["dismiss", { version }], ["dismiss", { version, reason: "   " }], ["retry", {}], ["retry", { version, force: true }]] as const) {
      expect((await act(id, action, body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect((await act(id, "retry", { version: "2020-01-01 00:00:00+00" })).statusCode).toBe(409);
    expect((await act(randomUUID(), "retry", { version })).statusCode).toBe(404);
    const both = await Promise.all([act(id, "retry", { version }), act(id, "dismiss", { version, reason: "одновременно" }), act(id, "retry", { version })]);
    expect(both.map(response => response.statusCode).sort()).toEqual([200, 409, 409]);
    expect(await actions(id)).toHaveLength(1);
    for (const worker of [preflight, imports]) while (await worker() !== "idle");
  });

  it("never touches an order that a worker owns or will take", async () => {
    const id = await receive(wiring);
    const waiting = await detail(id);
    expect(waiting.review).toMatchObject({ canRetry: false, canDismiss: false });
    expect((await act(id, "dismiss", { version: waiting.version, reason: "причина" })).statusCode).toBe(409);
    expect(await preflight()).toBe("ready_for_import");
    expect(await importer({ targetsAvailable: async () => {
      const running = await detail(id);
      expect(running.status).toBe("processing");
      for (const action of ["retry", "dismiss"] as const) expect((await act(id, action, action === "retry" ? { version: running.version } : { version: running.version, reason: "причина" })).statusCode).toBe(409);
      return true;
    } }).processOne()).toBe("imported");
    expect(await actions(id)).toEqual([]);
  });

  it("continues a frozen import after a retry and links a draft left by a crash", async () => {
    const id = await receive(wiring);
    expect(await preflight()).toBe("ready_for_import");
    // The draft was committed, but the process died before the queue heard of it.
    expect(await importer({ importDraft: async input => { await wiring.projects.service.importSiteDraft(input); throw new StaleSiteLeaseError(); } }).processOne()).toBe("stale_lease");
    await pool.query("UPDATE site_integration.inbox SET lease_expires_at=now() - interval '1 second' WHERE id=$1", [id]);
    expect(await importer({ importDraft: async () => { throw new Error("private details"); } }, 1).processOne()).toBe("failed");

    const found = await detail(id);
    expect(found).toMatchObject({ status: "failed", projectId: expect.any(String), review: { code: "import_temporary_error", canRetry: true, canDismiss: false } });
    expect((await row(id)).project_id).toBeNull();
    expect((await act(id, "dismiss", { version: found.version, reason: "причина" })).statusCode).toBe(409);
    expect((await act(id, "retry", { version: found.version })).statusCode).toBe(200);
    expect(await row(id)).toMatchObject({ status: "ready_for_import", phase: "import", attempts: 1, import_attempts: 0 });
    expect(await preflight()).toBe("idle");
    expect(await imports()).toBe("imported");
    expect((await row(id)).project_id).toBe(found.projectId);
    expect((await pool.query("SELECT 1 FROM projects.projects WHERE source_import_id=$1", [id])).rowCount).toBe(1);
  });

  it("lists by state in stable pages and counts what needs attention", async () => {
    const ids = [await badQuote(), await badQuote(), await badQuote()];
    const page = async (query: string) => (await request(owner, "GET", `/api/site-orders?${query}`)).json() as SiteOrderPageDTO;
    const first = await page("state=attention&limit=2"), second = await page(`state=attention&limit=2&cursor=${first.nextCursor}`);
    const seen = [...first.items, ...second.items].map(entry => entry.id);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.slice(0, 3)).toEqual([...ids].reverse());
    const total = (await request(owner, "GET", "/api/site-orders/summary")).json();
    expect(total).toEqual({ enabled: true, needsAttention: (await page("state=attention&limit=100")).items.length });
    expect((await page("state=dismissed&limit=100")).items.every(entry => entry.state === "dismissed")).toBe(true);
    expect((await request(owner, "GET", "/api/site-orders?state=other")).statusCode).toBe(400);
  });

  it("hides the content of an order whose signed bytes are damaged", async () => {
    const payload = siteOrder();
    const id = (await pool.query<{ id: string }>(
      "INSERT INTO site_integration.inbox(source,environment,external_order_id,raw_payload,raw_body,payload_digest,status,last_error) VALUES ('sever-website','test',$1,$2::jsonb,$3,'x','failed','signed_body_digest_mismatch') RETURNING id::text",
      [payload.id, JSON.stringify(payload), Buffer.from(JSON.stringify(payload))])).rows[0]!.id;
    expect(await detail(id)).toMatchObject({ source: null, quote: null, quoteHidden: false, review: { code: "signed_body_digest_mismatch", canRetry: false, canDismiss: true } });
    const { items } = (await request(owner, "GET", "/api/site-orders?limit=1")).json() as SiteOrderPageDTO;
    expect(items[0]).toMatchObject({ id, summary: null });
  });

  it("reads the list from signed bytes and a verified quote from the frozen snapshot", async () => {
    // Both copies are protected in the database, so a difference is only possible in a synthetic row.
    const payload = siteOrder(), raw = Buffer.from(JSON.stringify(payload));
    const altered = { ...payload, customer: { ...payload.customer, name: "Подменённое Имя" }, items: payload.items.slice(0, 1) };
    const id = (await pool.query<{ id: string }>(
      "INSERT INTO site_integration.inbox(source,environment,external_order_id,raw_payload,raw_body,payload_digest,status,last_error) VALUES ('sever-website','test',$1,$2::jsonb,$3,$4,'needs_review','manual') RETURNING id::text",
      [payload.id, JSON.stringify(altered), raw, createHash("sha256").update(raw).digest("hex")])).rows[0]!.id;
    const { items } = (await request(owner, "GET", "/api/site-orders?limit=1")).json() as SiteOrderPageDTO;
    expect(items[0]).toMatchObject({ id, summary: { customerName: payload.customer.name, itemCount: 2, rentalStart: "2030-05-10", rentalEnd: "2030-05-12" } });
    expect(await detail(id)).toMatchObject({ source: { customer: { name: payload.customer.name } }, quote: { total: 149.4, verified: false } });

    const line = { lineId: "1:frozen", siteProductId: "frozen", name: { sr: "f", ru: "f", en: "f" }, quantity: 3, unitDailyPrice: "11.25", dailyTotal: "33.75", currency: "EUR" };
    await pool.query(
      "INSERT INTO site_integration.quote_snapshots (inbox_id,currency,subtotal,discount_type,discount_value,quoted_total,lines,raw_quote) VALUES ($1,'EUR',67.5,'percent',10,60.75,$2::jsonb,$3::jsonb)",
      [id, JSON.stringify([line]), JSON.stringify({ rental: { days: 2 }, totals: { perDay: 33.75 } })]);
    expect((await detail(id)).quote).toEqual({
      currency: "EUR", lines: [{ lineId: "1:frozen", name: line.name, quantity: 3, unitDailyPrice: 11.25 }], perDay: 33.75, rentalDays: 2, discountPercent: 10, total: 60.75, verified: true,
    });
  });

  it("does not exist in production, in another database or for live orders", async () => {
    const id = await badQuote();
    const live = siteOrder({ source: "live" });
    const liveId = (await pool.query<{ id: string }>(
      "INSERT INTO site_integration.inbox(source,environment,external_order_id,raw_payload,status) VALUES ('sever-website','live',$1,$2::jsonb,'needs_review') RETURNING id::text", [live.id, JSON.stringify(live)])).rows[0]!.id;
    expect((await request(owner, "GET", `/api/site-orders/${liveId}`)).statusCode).toBe(404);

    const mode = env.nodeEnv;
    env.nodeEnv = "production";
    try {
      expect((await request(owner, "GET", "/api/site-orders/summary")).json()).toEqual({ enabled: false, needsAttention: 0 });
      for (const url of ["/api/site-orders", `/api/site-orders/${id}`]) expect((await request(owner, "GET", url)).statusCode, url).toBe(404);
      expect((await act(id, "dismiss", { version: "x", reason: "причина" })).statusCode).toBe(404);
    } finally { env.nodeEnv = mode; }

    const target = new URL(process.env.DATABASE_URL!);
    target.pathname = "/sever";
    const other = new Pool({ connectionString: target.toString() });
    try {
      const review = createSiteOrderReview(other, { findProjectId: async () => null, requestedEquipment: async () => [], targetName: async () => ({ name: null, contractorName: null }) });
      expect(await review.summary()).toEqual({ enabled: false, needsAttention: 0 });
      await expect(review.retry(id, { version: "x", actorId: owner.id })).rejects.toMatchObject({ status: 404 });
    } finally { await other.end(); }
  });
});
