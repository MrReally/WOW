import { createHash, createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import Fastify from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Permission } from "@sever/contracts";
import { env } from "../src/env.js";
import { pool } from "../src/core/db.js";
import { Conflict } from "../src/core/errors.js";
import { EventBus } from "../src/core/eventBus.js";
import { runMigrations } from "../src/core/migrate.js";
import * as telegram from "../src/core/telegram.js";
import { createModules } from "../src/registry.js";
import { createSiteImportWorker, type SiteImportDependencies } from "../src/modules/siteIntegration/importWorker.js";
import { registerSiteIntegrationRoutes } from "../src/modules/siteIntegration/routes.js";
import { StaleSiteLeaseError, type SiteWorkerOptions } from "../src/modules/siteIntegration/worker.js";

const secret = "r4-test-secret";
const approved = JSON.parse(readFileSync(new URL("../../../docs/site-integration/source-materials/SEVER_site_mapping_FINAL_52_2026-11-18.json", import.meta.url), "utf8")) as {
  mappings: Array<{ siteProductId: string; components: Array<{ targetKind: string; targetId: string; contractorId?: string | null }> }>;
};
const bus = new EventBus();
const modules = createModules(bus);
const { projects, siteIntegration, people } = modules;
const app = Fastify();
const seeded = { type: randomUUID(), models: [] as string[], items: [] as string[], contractors: [] as string[] };

const real: SiteImportDependencies = { importDraft: input => projects.service.importSiteDraft(input), targetsAvailable: async () => true };
const importer = (change: Partial<SiteImportDependencies> = {}, options: SiteWorkerOptions = {}) => createSiteImportWorker(pool, { ...real, ...change }, options);
/** Leaves the row exactly as a killed process would: claimed, never finished. */
const crash = () => { throw new StaleSiteLeaseError(); };

const item = (id: string, qty: number, pricePerDay: number) => ({ id, name: { sr: id, ru: id, en: id }, qty, pricePerDay });
const phone = () => `+3816${Math.floor(Math.random() * 1e10).toString().padStart(10, "0")}`;
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
function order(change: Record<string, unknown> = {}) {
  return {
    id: `r4-${randomUUID()}`, event: "order.created", createdAt: "2026-11-08T12:00:00Z", source: "test", lang: "ru",
    items: [item("akg-sr40-ht40", 2, 12.35), item("behringer-x32", 1, 50)],
    rental: { start: "2030-05-10", end: "2030-05-12", pickupTime: "10:00", returnTime: "10:00", days: 2, discountPercent: 0 },
    totals: { perDay: 74.7, total: 149.4, currency: "EUR" },
    delivery: { type: "delivery", address: "Test 1" },
    customer: { name: "Синтетический Клиент", telegram: "", phone: phone(), instagram: "", other: "", preferred: [] },
    ...change,
  };
}
async function send(payload: { id: string }) {
  const raw = JSON.stringify(payload), timestamp = String(Math.floor(Date.now() / 1000));
  const response = await app.inject({ method: "POST", url: "/api/integrations/site/webhook", payload: raw, headers: {
    "content-type": "application/json", "x-sever-event": "order.created", "x-sever-delivery": randomUUID(), "x-sever-timestamp": timestamp,
    "x-sever-signature": `sha256=${createHmac("sha256", secret).update(`${timestamp}.`).update(raw).digest("hex")}`,
  } });
  expect(response.statusCode).toBeLessThan(300);
  return (await pool.query<{ id: string }>("SELECT id::text FROM site_integration.inbox WHERE external_order_id=$1", [payload.id])).rows[0]!.id;
}
/** Signed HTTP request, inbox and preflight; the order is then ready to import. */
async function readyOrder(change: Record<string, unknown> = {}) {
  const id = await send(order(change));
  expect(await siteIntegration.service.createWorker().processOne()).toBe("ready_for_import");
  return id;
}
const row = async (id: string) => (await pool.query(
  "SELECT status, phase, attempts, import_attempts, import_id::text, project_id::text, last_error, review_reasons, lease_token FROM site_integration.inbox WHERE id=$1", [id])).rows[0];
const drafts = async (id: string) => (await pool.query("SELECT id::text FROM projects.projects WHERE source_import_id=$1", [id])).rows.map(found => found.id as string);
const snapshots = async (id: string) => (await pool.query(`SELECT
  (SELECT count(*)::int FROM site_integration.import_snapshots WHERE inbox_id=$1) import, (SELECT count(*)::int FROM site_integration.quote_snapshots WHERE inbox_id=$1) quote,
  (SELECT count(*)::int FROM site_integration.mapping_snapshots WHERE inbox_id=$1) mapping`, [id])).rows[0];
const expireLease = (id: string) => pool.query("UPDATE site_integration.inbox SET lease_expires_at=now() - interval '1 second' WHERE id=$1", [id]);
const makeDue = (id: string) => pool.query("UPDATE site_integration.inbox SET retry_after=now() - interval '1 second' WHERE id=$1", [id]);

/** Exact row count of every table in the database, so no module can be forgotten. */
async function allCounts(): Promise<Record<string, number>> {
  const tables = (await pool.query<{ name: string }>("SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema') ORDER BY 1")).rows;
  const counts = (await pool.query<{ name: string; count: number }>(tables.map(({ name }) => `SELECT '${name}' AS name, count(*)::int AS count FROM ${name}`).join(" UNION ALL "))).rows;
  return Object.fromEntries(counts.map(({ name, count }) => [name, count]));
}

describe.sequential("R4 signed order to draft project", () => {
  beforeAll(async () => {
    await runMigrations();
    env.siteWebhook.testSecret = secret;
    registerSiteIntegrationRoutes(app, siteIntegration.service);
    await siteIntegration.service.importApprovedMappings(approved);
    await pool.query("INSERT INTO equipment.types(id,name,tracking_mode) VALUES ($1,'R4 synthetic','quantity')", [seeded.type]);
    for (const component of approved.mappings.flatMap(mapping => mapping.components)) {
      if (component.targetKind === "own_model") {
        if ((await pool.query("INSERT INTO equipment.models(id,type_id,name) VALUES ($1,$2,'R4 synthetic') ON CONFLICT DO NOTHING", [component.targetId, seeded.type])).rowCount) seeded.models.push(component.targetId);
      } else {
        if ((await pool.query("INSERT INTO equipment.contractors(id,name) VALUES ($1,'R4 synthetic') ON CONFLICT DO NOTHING", [component.contractorId])).rowCount) seeded.contractors.push(component.contractorId!);
        if ((await pool.query("INSERT INTO contractors.equipment(id,contractor_id,name) VALUES ($1,$2,'R4 synthetic') ON CONFLICT DO NOTHING", [component.targetId, component.contractorId])).rowCount) seeded.items.push(component.targetId);
      }
    }
    // Earlier suites may leave claimable synthetic orders in the shared queue.
    for (const worker of [siteIntegration.service.createWorker(), siteIntegration.service.createImportWorker()]) while (await worker.processOne() !== "idle");
  });
  afterAll(async () => {
    await app.close();
    await pool.query("DELETE FROM contractors.equipment WHERE id=ANY($1::uuid[])", [seeded.items]);
    await pool.query("DELETE FROM equipment.contractors WHERE id=ANY($1::uuid[])", [seeded.contractors]);
    await pool.query("DELETE FROM equipment.models WHERE id=ANY($1::uuid[])", [seeded.models]);
    await pool.query("DELETE FROM equipment.types WHERE id=$1", [seeded.type]);
  });

  it("creates only a draft, its client and snapshots, and changes nothing else anywhere", async () => {
    const before = await allCounts(), events = bus.history().length;
    const id = await readyOrder();
    expect(await row(id)).toMatchObject({ status: "ready_for_import", import_id: null, project_id: null });
    expect(await siteIntegration.service.createImportWorker().processOne()).toBe("imported");

    const [projectId] = await drafts(id);
    expect(await row(id)).toMatchObject({ status: "imported", phase: "import", attempts: 1, import_attempts: 1, import_id: id, project_id: projectId, last_error: null, lease_token: null });
    expect(await projects.service.getProject(projectId!)).toMatchObject({ status: "draft", baseName: `Заказ с сайта ${id.slice(0, 8)}`, startsAt: "2030-05-10T08:00:00.000Z", rentalDays: 2, sourceImportId: id });
    const after = await allCounts();
    const changed = Object.fromEntries(Object.keys(after).filter(name => after[name] !== before[name]).map(name => [name, after[name]! - before[name]!]));
    expect(changed).toEqual({
      "projects.client_contact_identities": 1, "projects.clients": 1, "projects.projects": 1, "projects.requested_equipment": 3,
      "site_integration.import_snapshots": 1, "site_integration.inbox": 1, "site_integration.mapping_snapshots": 2, "site_integration.quote_snapshots": 1,
    });
    expect(bus.history()).toHaveLength(events);

    // The signed price stays one line although SR40+HT40 requests two components.
    const quote = (await pool.query("SELECT subtotal, quoted_total, lines FROM site_integration.quote_snapshots WHERE inbox_id=$1", [id])).rows[0];
    expect(quote).toMatchObject({ subtotal: "149.40", quoted_total: "149.40" });
    expect(quote.lines).toHaveLength(2);
    expect(await siteIntegration.service.createImportWorker().processOne()).toBe("idle");
  });

  it("resumes after a crash at every step without a second draft", async () => {
    const steps: Array<[string, Partial<SiteImportDependencies>, number, number]> = [
      ["after claim", { targetsAvailable: crash }, 0, 0],
      ["after freeze", { importDraft: crash }, 1, 0],
      ["after draft commit", { importDraft: async input => { await real.importDraft(input); return crash(); } }, 1, 1],
    ];
    for (const [step, fault, frozen, created] of steps) {
      const id = await readyOrder();
      expect(await importer(fault).processOne(), step).toBe("stale_lease");
      expect(await row(id), step).toMatchObject({ status: "processing", phase: "import" });
      expect(await snapshots(id), step).toMatchObject({ import: frozen, quote: frozen });
      expect(await drafts(id), step).toHaveLength(created);
      await expireLease(id);
      // Preflight must not take over an import, even one that expired.
      expect(await siteIntegration.service.createWorker().processOne(), step).toBe("idle");
      // A frozen order is not planned again, so targets are not re-evaluated.
      expect(await importer({ targetsAvailable: async () => !frozen }).processOne(), step).toBe("imported");
      expect(await drafts(id), step).toEqual([(await row(id)).project_id]);
      expect(await snapshots(id), step).toEqual({ import: 1, quote: 1, mapping: 2 });
    }
  });

  it("lets concurrent importers create one draft and rejects a stale owner", async () => {
    const contested = await readyOrder();
    const results = await Promise.all([1, 2, 3].map(() => importer().processOne()));
    expect(results.sort()).toEqual(["idle", "idle", "imported"]);
    expect(await drafts(contested)).toHaveLength(1);

    const id = await readyOrder();
    let release!: () => void, reached!: () => void;
    const blocked = new Promise<void>(resolve => { release = resolve; }), atDraft = new Promise<void>(resolve => { reached = resolve; });
    const stale = importer({ importDraft: async input => { reached(); await blocked; return real.importDraft(input); } }).processOne();
    await atDraft;
    await expireLease(id);
    expect(await importer().processOne()).toBe("imported");
    const finished = await row(id);
    release();
    expect(await stale).toBe("stale_lease");
    expect(await row(id)).toEqual(finished);
    expect(await drafts(id)).toEqual([finished.project_id]);
  });

  it("does not freeze anything once the lease expired", async () => {
    const id = await readyOrder();
    expect(await importer({ targetsAvailable: async () => { await expireLease(id); return true; } }).processOne()).toBe("stale_lease");
    expect(await snapshots(id)).toEqual({ import: 0, quote: 0, mapping: 0 });
    expect(await importer().processOne()).toBe("imported");
  });

  it("retries temporary failures on their own counter and stops on permanent ones", async () => {
    const id = await readyOrder();
    const broken = importer({ importDraft: async () => { throw new Error("private details"); } }, { maxAttempts: 2 });
    expect(await broken.processOne()).toBe("retry_scheduled");
    expect(await row(id)).toMatchObject({ status: "retryable_failure", attempts: 1, import_attempts: 1, last_error: "import_temporary_error" });
    expect(await importer().processOne()).toBe("idle");
    await makeDue(id);
    expect(await siteIntegration.service.createWorker().processOne()).toBe("idle");
    expect(await broken.processOne()).toBe("failed");
    expect(await row(id)).toMatchObject({ status: "failed", attempts: 1, import_attempts: 2 });

    const conflicting = await readyOrder();
    expect(await importer({ importDraft: async () => { throw Conflict("different"); } }).processOne()).toBe("failed");
    expect(await row(conflicting)).toMatchObject({ status: "failed", last_error: "import_conflict", project_id: null });
  });

  it("sends ambiguous contacts and unavailable targets to review without a draft", async () => {
    const customer = order().customer;
    await readyOrder({ customer });
    expect(await importer().processOne()).toBe("imported");
    const ambiguous = await readyOrder({ customer: { ...customer, name: "Другой Человек" } });
    expect(await importer().processOne()).toBe("needs_review");
    expect(await row(ambiguous)).toMatchObject({ review_reasons: ["ambiguous_contact_identity"], project_id: null });
    expect(await drafts(ambiguous)).toEqual([]);

    // Through the registry, against the real equipment and contractor services.
    const targets = approved.mappings.flatMap(mapping => mapping.components.map(component => ({ mapping, component })));
    for (const [kind, table] of [["own_model", "equipment.models"], ["contractor_catalog", "contractors.equipment"]] as const) {
      const { mapping, component } = targets.find(target => target.component.targetKind === kind)!;
      const id = await readyOrder({ items: [item(mapping.siteProductId, 1, 10)], totals: { perDay: 10, total: 20, currency: "EUR" } });
      await pool.query(`UPDATE ${table} SET archived_at=now() WHERE id=$1`, [component.targetId]);
      try { expect(await siteIntegration.service.createImportWorker().processOne(), kind).toBe("needs_review"); }
      finally { await pool.query(`UPDATE ${table} SET archived_at=NULL WHERE id=$1`, [component.targetId]); }
      expect(await row(id), kind).toMatchObject({ review_reasons: ["unavailable_product_target"], import_id: null });
      expect(await snapshots(id), kind).toEqual({ import: 0, quote: 0, mapping: 0 });
    }
  });

  it("imports only from intact signed bytes of a test order", async () => {
    const insert = async (payload: { id: string }, body: string | null, digest: string | null, environment = "test") => (await pool.query<{ id: string }>(
      `INSERT INTO site_integration.inbox(source,environment,external_order_id,raw_payload,raw_body,payload_digest,status) VALUES ('sever-website',$1,$2,$3::jsonb,$4,$5,'ready_for_import') RETURNING id::text`,
      [environment, payload.id, JSON.stringify(payload), body === null ? null : Buffer.from(body), digest])).rows[0]!.id;
    const sha = (body: string) => createHash("sha256").update(body).digest("hex");
    const legacy = await insert(order(), null, null);
    expect(await importer().processOne()).toBe("needs_review");
    expect(await row(legacy)).toMatchObject({ last_error: "signed_body_unavailable" });
    const tampered = order();
    const altered = await insert(tampered, JSON.stringify(tampered), sha("other"));
    expect(await importer().processOne()).toBe("failed");
    expect(await row(altered)).toMatchObject({ last_error: "signed_body_digest_mismatch" });
    const other = JSON.stringify(order());
    const swapped = await insert(order(), other, sha(other));
    expect(await importer().processOne()).toBe("failed");
    expect(await row(swapped)).toMatchObject({ last_error: "inbox_identity_mismatch" });
    const live = order({ source: "live" });
    const liveId = await insert(live, JSON.stringify(live), sha(JSON.stringify(live)), "live");
    expect(await importer().processOne()).toBe("idle");
    expect(await row(liveId)).toMatchObject({ status: "ready_for_import", import_attempts: 0 });
  });

  it("keeps snapshots and the signed request immutable", async () => {
    const id = await readyOrder();
    await importer().processOne();
    for (const statement of [
      "UPDATE site_integration.import_snapshots SET digest='x' WHERE inbox_id=$1", "DELETE FROM site_integration.import_snapshots WHERE inbox_id=$1",
      "UPDATE site_integration.mapping_snapshots SET snapshot='{}' WHERE inbox_id=$1", "DELETE FROM site_integration.mapping_snapshots WHERE inbox_id=$1",
      "UPDATE site_integration.quote_snapshots SET quoted_total=0 WHERE inbox_id=$1",
      "UPDATE site_integration.inbox SET raw_payload='{}' WHERE id=$1", "UPDATE site_integration.inbox SET raw_body=NULL WHERE id=$1",
    ]) await expect(pool.query(statement, [id]), statement).rejects.toThrow("is immutable");
    await expect(pool.query("UPDATE site_integration.inbox SET project_id=NULL WHERE id=$1", [id])).rejects.toThrow("inbox_imported_requires_project_check");
  });

  it("refuses a database other than sever_test before claiming", async () => {
    const target = new URL(process.env.DATABASE_URL!);
    target.pathname = "/sever";
    const other = new Pool({ connectionString: target.toString() });
    try { await expect(createSiteImportWorker(other, real).processOne()).rejects.toThrow("restricted to the isolated sever_test database"); }
    finally { await other.end(); }
  });

  it("never notifies about a site draft, while an ordinary draft still does", async () => {
    const sendTelegram = vi.spyOn(telegram, "sendTelegramMessage").mockResolvedValue(undefined as never);
    const timers: NodeJS.Timeout[] = [];
    try {
      const role = await people.service.createRole({ name: `R4 ${randomUUID()}`, permissions: ["apex.clientFollowups.notify", "apex.projectProblems.notify"] as Permission[] });
      const { user } = await people.service.create({ displayName: "R4 recipient", email: `r4-${randomUUID()}@example.test`, roleId: role.id });
      const id = await readyOrder({ rental: { start: day(2), end: day(4), pickupTime: "10:00", returnTime: "10:00", days: 2, discountPercent: 0 } });
      expect(await importer().processOne()).toBe("imported");
      const [siteProject] = await drafts(id);
      const site = (await projects.service.getProject(siteProject!))!;
      const control = await projects.service.createProject({ name: `R4 control ${randomUUID()}`, clientId: site.clientId, startsAt: site.startsAt!, endsAt: site.endsAt! });

      timers.push(modules.startClientFollowupScheduler(), modules.startProjectProblemScheduler());
      const received = async () => (await pool.query<{ kind: string; body: string; link: string }>("SELECT kind, body, link FROM notifications.notifications WHERE user_id=$1", [user.id])).rows;
      await vi.waitFor(async () => {
        const kinds = (await received()).filter(note => note.body.includes(control.name)).map(note => note.kind);
        expect(kinds).toEqual(expect.arrayContaining(["info", "problem"]));
      }, { timeout: 15_000, interval: 100 });
      const texts = [...(await received()).map(note => note.body + note.link), ...sendTelegram.mock.calls.map(call => String(call[1]))].join("\n");
      expect(texts).not.toContain(site.name);
      expect(texts).not.toContain(site.id);
      for (const table of ["client_followup_notification_deliveries", "project_problem_notification_deliveries"]) {
        expect((await pool.query(`SELECT 1 FROM app_settings.${table} WHERE project_id=$1`, [site.id])).rowCount, table).toBe(0);
      }
    } finally {
      timers.forEach(clearInterval);
      sendTelegram.mockRestore();
    }
  }, 30_000);
});
