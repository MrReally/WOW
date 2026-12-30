import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { describe, expect, it } from "vitest";
import { pool } from "../src/core/db.js";
import { runMigrations } from "../src/core/migrate.js";
import { createSiteIntegrationWorker, createSitePreflightHandler, PermanentSiteWorkerError, RetryableSiteWorkerError, type SitePreflightHandler } from "../src/modules/siteIntegration/worker.js";

const dbUrl = process.env.DATABASE_URL ?? "postgres://sever:sever@localhost:5432/sever_test";
const ready: SitePreflightHandler = { preflight: async () => ({ kind: "ready" }) };
const worker = (database: Pool, handler: SitePreflightHandler, options = {}) =>
  createSiteIntegrationWorker(database, handler, { source: "r3-worker-test", ...options });
let sequence = 0;
async function inbox(status = "received", environment = "test") {
  const external = `r3-worker-${sequence++}-${randomUUID()}`;
  const row = await pool.query<{ id: string }>(
    `INSERT INTO site_integration.inbox(source, environment, external_order_id, raw_payload, status, lease_token, lease_expires_at, retry_after)
     VALUES ('r3-worker-test', $1, $2, '{"id":"synthetic","event":"order.created"}'::jsonb, $3,
       CASE WHEN $3='processing' THEN gen_random_uuid() END,
       CASE WHEN $3='processing' THEN now() + interval '10 minutes' END,
       CASE WHEN $3='retryable_failure' THEN now() - interval '1 second' END)
     RETURNING id::text`, [environment, external, status],
  );
  return row.rows[0]!.id;
}
async function state(id: string) {
  return (await pool.query<{ status: string; attempts: number; lease_token: string | null; lease_expires_at: Date | null; retry_after: Date | null; last_error: string | null }>(
    "SELECT status, attempts, lease_token::text, lease_expires_at, retry_after, last_error FROM site_integration.inbox WHERE id=$1", [id],
  )).rows[0]!;
}

describe.sequential("R3 durable inbox worker", () => {
  it("does not confuse mappings from other sources with the approved site catalog", async () => {
    await runMigrations();
    const product = randomUUID();
    const other = randomUUID();
    const otherSource = `other-${randomUUID()}`;
    const mappingIds: string[] = [];
    try {
      for (const [source, id] of [["sever-site", product], [otherSource, other]]) {
        const mapping = await pool.query<{id: string}>("INSERT INTO site_integration.product_mappings(source,site_product_id) VALUES ($1,$2) RETURNING id", [source, id]);
        mappingIds.push(mapping.rows[0]!.id);
        await pool.query("INSERT INTO site_integration.product_mapping_versions(mapping_id,version,accounting_unit,status) VALUES ($1,1,'catalog_unit','published')", [mapping.rows[0]!.id]);
      }
      const rawPayload = { id: randomUUID(), event: "order.created", createdAt: "2026-11-08T12:00:00Z", source: "test", lang: "ru", items: [product, other].map(id => ({ id, name: { sr: "X", ru: "X", en: "X" }, qty: 1, pricePerDay: 1 })), rental: { start: "2026-11-20", end: "2026-11-22", pickupTime: "10:00", returnTime: "10:00", days: 2, discountPercent: 0 }, totals: { perDay: 2, total: 4, currency: "EUR" }, delivery: { type: "pickup", address: "" }, customer: { name: "I", telegram: "", phone: "", instagram: "", other: "", preferred: [] } };
      const result = await createSitePreflightHandler(pool).preflight({ id: randomUUID(), rawPayload, attempts: 1, leaseToken: randomUUID(), environment: "test" });
      expect(result).toMatchObject({ kind: "needs_review", reasons: ["unknown_product"] });
    } finally {
      await pool.query("DELETE FROM site_integration.product_mapping_versions WHERE mapping_id=ANY($1::uuid[])", [mappingIds]);
      await pool.query("DELETE FROM site_integration.product_mappings WHERE id=ANY($1::uuid[])", [mappingIds]);
    }
  });

  it("atomically gives concurrent workers one active lease", async () => {
    await runMigrations();
    const id = await inbox();
    const left = new Pool({ connectionString: dbUrl }), right = new Pool({ connectionString: dbUrl });
    try {
      const results = await Promise.all([
        worker(left, ready).processOne(),
        worker(right, ready).processOne(),
      ]);
      expect(results.filter(value => value === "ready_for_import")).toHaveLength(1);
      expect(results.filter(value => value === "idle")).toHaveLength(1);
      expect(await state(id)).toMatchObject({ status: "ready_for_import", attempts: 1, lease_token: null });
    } finally { await left.end(); await right.end(); }
  });

  it("rejects stale lease completion after expiry is reclaimed", async () => {
    await runMigrations();
    const id = await inbox();
    let unblock!: () => void;
    const slow: SitePreflightHandler = { preflight: () => new Promise(resolve => { unblock = () => resolve({ kind: "ready" }); }) };
    const first = worker(pool, slow, { leaseSeconds: 1 });
    const pending = first.processOne();
    while ((await state(id)).status !== "processing") await new Promise(resolve => setTimeout(resolve, 5));
    await pool.query("UPDATE site_integration.inbox SET lease_expires_at=now() - interval '1 second' WHERE id=$1", [id]);
    expect(await worker(pool, ready).processOne()).toBe("ready_for_import");
    unblock();
    expect(await pending).toBe("stale_lease");
    expect(await state(id)).toMatchObject({ status: "ready_for_import", attempts: 2, lease_token: null });
  });

  it("rejects completion after expiry even before another worker reclaims it", async () => {
    await runMigrations();
    const id = await inbox();
    let unblock!: () => void;
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const slow: SitePreflightHandler = { preflight: () => new Promise(resolve => { entered(); unblock = () => resolve({ kind: "ready" }); }) };
    const pending = worker(pool, slow).processOne();
    await started;
    await pool.query("UPDATE site_integration.inbox SET lease_expires_at=clock_timestamp() - interval '1 second' WHERE id=$1", [id]);
    unblock();
    expect(await pending).toBe("stale_lease");
    expect(await state(id)).toMatchObject({ status: "processing", attempts: 1 });
    expect(await worker(pool, ready).processOne()).toBe("ready_for_import");
    expect(await state(id)).toMatchObject({ status: "ready_for_import", attempts: 2 });
  });

  it("checks expiry after waiting for a locked inbox row", async () => {
    await runMigrations();
    const id = await inbox();
    let unblock!: () => void;
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const slow: SitePreflightHandler = { preflight: () => new Promise(resolve => { entered(); unblock = () => resolve({ kind: "ready" }); }) };
    const pending = worker(pool, slow).processOne();
    await started;
    const lock = await pool.connect();
    try {
      await lock.query("BEGIN");
      await lock.query("UPDATE site_integration.inbox SET lease_expires_at=clock_timestamp() + interval '300 milliseconds' WHERE id=$1", [id]);
      unblock();
      await new Promise(resolve => setTimeout(resolve, 500));
      await lock.query("COMMIT");
      expect(await pending).toBe("stale_lease");
    } finally {
      await lock.query("ROLLBACK").catch(() => undefined);
      lock.release();
    }
    expect(await worker(pool, ready).processOne()).toBe("ready_for_import");
  });

  it("recovers an expired crashed claim and survives a pre-save crash", async () => {
    await runMigrations();
    const afterClaim = await inbox();
    await pool.query("UPDATE site_integration.inbox SET status='processing', lease_token=gen_random_uuid(), lease_expires_at=now() - interval '1 second', attempts=1 WHERE id=$1", [afterClaim]);
    expect(await worker(pool, ready).processOne()).toBe("ready_for_import");
    const beforeSave = await inbox();
    const retry = worker(pool, { preflight: async () => { throw new RetryableSiteWorkerError("simulated_crash_before_save"); } });
    expect(await retry.processOne()).toBe("retry_scheduled");
    await pool.query("UPDATE site_integration.inbox SET retry_after=now() - interval '1 second' WHERE id=$1", [beforeSave]);
    expect(await worker(pool, ready).processOne()).toBe("ready_for_import");
  });

  it("uses bounded exponential retry and stops terminal failures", async () => {
    await runMigrations();
    const id = await inbox();
    const retryWorker = worker(pool, { preflight: async () => { throw new RetryableSiteWorkerError("temporary_dependency"); } }, { maxAttempts: 2 });
    expect(await retryWorker.processOne()).toBe("retry_scheduled");
    const first = await state(id);
    expect(first.status).toBe("retryable_failure");
    expect(first.retry_after!.getTime()).toBeGreaterThan(Date.now() + 50_000);
    await pool.query("UPDATE site_integration.inbox SET retry_after=now() - interval '1 second' WHERE id=$1", [id]);
    expect(await retryWorker.processOne()).toBe("failed");
    expect(await retryWorker.processOne()).toBe("idle");
    expect(await state(id)).toMatchObject({ status: "failed", attempts: 2, last_error: "temporary_dependency" });
  });

  it("keeps needs_review out of automatic retry and records permanent errors", async () => {
    await runMigrations();
    const reviewId = await inbox();
    const reviewWorker = worker(pool, { preflight: async () => ({ kind: "needs_review", reasons: ["unknown_product"], diagnostic: "unknown_product_mapping" }) });
    expect(await reviewWorker.processOne()).toBe("needs_review");
    expect(await reviewWorker.processOne()).toBe("idle");
    expect(await state(reviewId)).toMatchObject({ status: "needs_review", attempts: 1 });
    const permanentId = await inbox();
    expect(await worker(pool, { preflight: async () => { throw new PermanentSiteWorkerError("invalid_payload"); } }).processOne()).toBe("failed");
    expect(await state(permanentId)).toMatchObject({ status: "failed", attempts: 1, last_error: "invalid_payload" });
  });

  it("does not touch live rows, creates no business objects, and handles unavailable PostgreSQL", async () => {
    await runMigrations();
    const live = await inbox("received", "live");
    const [before] = (await pool.query<{ projects: number; clients: number }>("SELECT (SELECT count(*)::int FROM projects.projects) projects, (SELECT count(*)::int FROM projects.clients) clients")).rows;
    const test = await inbox();
    expect(await worker(pool, ready).processOne()).toBe("ready_for_import");
    expect(await state(live)).toMatchObject({ status: "received", attempts: 0 });
    expect(await state(test)).toMatchObject({ status: "ready_for_import" });
    expect((await pool.query("SELECT (SELECT count(*)::int FROM projects.projects) projects, (SELECT count(*)::int FROM projects.clients) clients")).rows[0]).toEqual(before);
    const unavailable = worker({ connect: async () => { throw new Error("connection refused"); } } as never, ready);
    await expect(unavailable.runOnce()).rejects.toThrow("connection refused");
  });

  it("stops polling gracefully without starting a new claim", async () => {
    await runMigrations();
    const stoppedWorker = worker(pool, ready, { pollMs: 10 });
    stoppedWorker.start();
    await stoppedWorker.stop();
    expect(await stoppedWorker.runOnce()).toEqual(["idle"]);
  });
});
