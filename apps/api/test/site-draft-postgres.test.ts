import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { Projects } from "@sever/contracts";
import { EventBus } from "../src/core/eventBus.js";
import { pool } from "../src/core/db.js";
import { runMigrations } from "../src/core/migrate.js";
import { createModules } from "../src/registry.js";

const bus = new EventBus();
const { projects } = createModules(bus);
const phone = () => `+3816${Math.floor(Math.random() * 1e10).toString().padStart(10, "0")}`;
const identity = (value: string) => ({ normalizedValue: value, originalValue: value });

function draft(change: Partial<Projects.ImportSiteDraftInput["client"]> = {}): Projects.ImportSiteDraftInput {
  return {
    sourceImportId: randomUUID(), environment: "test", digest: "digest-1", name: "Заказ с сайта ord",
    client: { name: "Анна Тест", contacts: "Телефон: +381", phone: identity(phone()), instagram: null, ...change },
    startsAt: "2030-05-10T08:00:00.000Z", endsAt: "2030-05-12T08:00:00.000Z", rentalDays: 2, serviceMode: "dry_rental_delivery",
    equipment: [
      { siteLineId: "1:a", componentKey: "1", targetKind: "own_model", targetId: randomUUID(), contractorId: null, siteQuantity: 2, qtyPerSiteUnit: 1, requestedQuantity: 2 },
      { siteLineId: "2:b", componentKey: "1", targetKind: "contractor_catalog", targetId: randomUUID(), contractorId: randomUUID(), siteQuantity: 3, qtyPerSiteUnit: 2, requestedQuantity: 6 },
    ],
  };
}
const counts = async () => (await pool.query(`SELECT
  (SELECT count(*)::int FROM projects.clients) clients, (SELECT count(*)::int FROM projects.client_contact_identities) identities,
  (SELECT count(*)::int FROM projects.projects) projects, (SELECT count(*)::int FROM projects.requested_equipment) requested`)).rows[0] as Record<string, number>;
const created = (result: Projects.ImportSiteDraftResult) => {
  if (result.outcome === "needs_review") throw new Error("unexpected review");
  return result;
};

describe.sequential("project-owned site draft import", () => {
  beforeAll(() => runMigrations());

  it("creates one true draft with requested equipment and no events", async () => {
    const input = draft();
    const result = created(await projects.service.importSiteDraft(input));
    expect(result.outcome).toBe("created");
    const project = await projects.service.getProject(result.projectId);
    expect(project).toMatchObject({ status: "draft", clientId: result.clientId, startsAt: input.startsAt, endsAt: input.endsAt, rentalDays: 2, serviceMode: "dry_rental_delivery", dryRental: true, sourceImportId: input.sourceImportId, note: null });
    expect(await projects.service.listReservations(result.projectId)).toEqual([]);
    expect(await projects.service.listContractorItems(result.projectId)).toEqual([]);
    expect(await projects.service.listTimings(result.projectId)).toEqual([]);
    const rows = (await pool.query("SELECT target_kind, target_id, contractor_id, site_quantity, requested_quantity::float8 AS requested, review_status FROM projects.requested_equipment WHERE project_id=$1 ORDER BY source_site_line_id", [result.projectId])).rows;
    expect(rows).toEqual(input.equipment.map(row => ({ target_kind: row.targetKind, target_id: row.targetId, contractor_id: row.contractorId, site_quantity: row.siteQuantity, requested: row.requestedQuantity, review_status: "pending_review" })));
    expect(bus.history()).toEqual([]);
  });

  it("returns the same draft for sequential and concurrent replays and rejects changed data", async () => {
    const input = draft();
    const results = (await Promise.all(Array.from({ length: 5 }, () => projects.service.importSiteDraft(input)))).map(created);
    expect(new Set(results.map(result => result.projectId)).size).toBe(1);
    expect(results.filter(result => result.outcome === "created")).toHaveLength(1);
    const before = await counts();
    expect(created(await projects.service.importSiteDraft(input))).toEqual({ outcome: "existing", projectId: results[0]!.projectId, clientId: results[0]!.clientId });
    await expect(projects.service.importSiteDraft({ ...input, digest: "digest-2" })).rejects.toMatchObject({ status: 409 });
    await expect(projects.service.importSiteDraft({ ...input, environment: "live" })).rejects.toMatchObject({ status: 409 });
    expect(await counts()).toEqual(before);
  });

  it("shares one client between concurrent first orders with the same phone", async () => {
    const contact = identity(phone());
    const results = (await Promise.all([1, 2, 3].map(() => projects.service.importSiteDraft(draft({ phone: contact }))))).map(created);
    expect(new Set(results.map(result => result.clientId)).size).toBe(1);
    expect(new Set(results.map(result => result.projectId)).size).toBe(3);
    // Reuse tolerates case and spacing, and never rewrites the existing client.
    const again = created(await projects.service.importSiteDraft(draft({ phone: contact, name: " анна  ТЕСТ ", contacts: "changed" })));
    expect(again.clientId).toBe(results[0]!.clientId);
    expect((await pool.query("SELECT name, contacts FROM projects.clients WHERE id=$1", [again.clientId])).rows).toEqual([{ name: "Анна Тест", contacts: "Телефон: +381" }]);
  });

  it("writes nothing when contacts are ambiguous", async () => {
    const first = draft({ instagram: identity(`a${Date.now()}`) }), second = draft({ instagram: identity(`b${Date.now()}`) });
    await projects.service.importSiteDraft(first);
    await projects.service.importSiteDraft(second);
    const before = await counts();
    for (const client of [
      { ...first.client, name: "Другой Человек" },
      { ...first.client, instagram: second.client.instagram },
      { ...first.client, phone: null },
      { ...first.client, phone: identity(phone()) },
    ]) expect(await projects.service.importSiteDraft(draft(client))).toEqual({ outcome: "needs_review", reason: "ambiguous_contact_identity" });
    expect(await counts()).toEqual(before);
  });

  it("never links by name or by legacy free-text contacts", async () => {
    const contact = phone();
    const legacy = await projects.service.createClient({ name: "Анна Тест", contacts: contact });
    expect(created(await projects.service.importSiteDraft(draft({ phone: identity(contact) }))).clientId).not.toBe(legacy.id);
    const unknown = [draft({ phone: null }), draft({ phone: null })];
    const ids = [];
    for (const input of unknown) ids.push(created(await projects.service.importSiteDraft(input)).clientId);
    expect(new Set(ids).size).toBe(2);
  });

  it("rolls back every row when any insert fails, then succeeds on retry", async () => {
    const input = draft({ instagram: identity(`c${Date.now()}`) });
    const before = await counts();
    for (const table of ["clients", "client_contact_identities", "projects", "requested_equipment"]) {
      await pool.query(`CREATE OR REPLACE FUNCTION projects.r4_fault() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'r4 fault'; END; $$ LANGUAGE plpgsql;
        CREATE TRIGGER r4_fault AFTER INSERT ON projects.${table} FOR EACH ROW EXECUTE FUNCTION projects.r4_fault()`);
      try { await expect(projects.service.importSiteDraft(input)).rejects.toThrow("r4 fault"); }
      finally { await pool.query("DROP FUNCTION projects.r4_fault() CASCADE"); }
      expect(await counts()).toEqual(before);
    }
    expect(created(await projects.service.importSiteDraft(input)).outcome).toBe("created");
  });

  it("does not carry the import identity into a duplicated project", async () => {
    const result = created(await projects.service.importSiteDraft(draft()));
    const copy = await projects.service.duplicateProject(result.projectId, { name: "Копия", startsAt: "2030-06-01T08:00:00.000Z", endsAt: "2030-06-02T08:00:00.000Z" } as Projects.DuplicateProjectInput);
    expect(copy.sourceImportId).toBeNull();
  });
});
