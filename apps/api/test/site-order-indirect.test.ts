import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ALL_PERMISSIONS, type Projects } from "@sever/contracts";
import { pool } from "../src/core/db.js";
import { runMigrations } from "../src/core/migrate.js";
import { createModules } from "../src/registry.js";
import { caller, day, phone, receive, seedSiteCatalog, siteTestApp, type Caller } from "./siteOrderFixtures.js";

// Records of a hidden site project addressed by their own ID, without a project ID in the request.

const wiring = createModules();
const projects = wiring.projects.service;
const { app, request } = siteTestApp(wiring);
const from = `${day(2)}T10:00:00.000Z`, to = `${day(4)}T10:00:00.000Z`;
const insert = async (table: string, row: Record<string, unknown>) => {
  const names = Object.keys(row);
  const values = Object.values(row).map(value => value && typeof value === "object" && !(value instanceof Date) ? JSON.stringify(value) : value);
  return (await pool.query<{ id: string }>(`INSERT INTO ${table} (${names.join()}) VALUES (${names.map((_, index) => `$${index + 1}`).join()}) RETURNING id::text`, values)).rows[0]!.id;
};

let owner: Caller, manager: Caller, siteId: string, legacyId: string, siteClientId: string, legacyClientId: string, accountId: string, cleanCatalog: () => Promise<void>;
type Records = Awaited<ReturnType<typeof seed>>;
let site: Records, legacy: Records;
const createdProjects: string[] = [], createdSeries: string[] = [];

/** One record of every kind that has its own ID. */
async function seed(projectId: string) {
  const model = (await pool.query<{ id: string }>("SELECT id::text FROM equipment.models WHERE name='R5 synthetic' LIMIT 1")).rows[0]?.id ?? randomUUID();
  const contractor = (await pool.query<{ id: string }>("SELECT id::text FROM equipment.contractors LIMIT 1")).rows[0]!.id;
  const common = { project_id: projectId };
  await pool.query("UPDATE projects.projects SET operation_stage='pickup' WHERE id=$1", [projectId]); // the stage that allows an issue
  const document = (status: string) => insert("operations.documents", {
    number: `R5-${randomUUID()}`, kind: "issue", status, payload: { kind: "issue", projectId, unitIds: [] }, created_by: owner.id, updated_by: owner.id,
  });
  const reservation = await insert("projects.reservations", { ...common, model_id: model, qty: 1, starts_at: from, ends_at: to });
  const role = await insert("projects.project_roles", { ...common, title: "R5", dress_code_enabled: true });
  const plan = await insert("plans.plans", { ...common, name: "R5" });
  const order = await insert("projects.contractor_orders", { ...common, contractor_id: contractor, name: "R5", fulfillment_mode: "dry_rental", supplier_price_eur: 1, client_price_eur: 1 });
  const transaction = () => wiring.finance.service.createTransaction({ accountId, projectId, kind: "expense", category: "other", amount: 10, currency: "EUR", createdByUserId: owner.id } as never).then(row => row.id);
  return {
    contractor, reservation, plan, order,
    kit: await insert("projects.kit_reservations", { ...common, kit_id: randomUUID(), kit_name: "R5", pricing_mode: "fixed_daily", daily_price_eur: 1, qty: 1, starts_at: from, ends_at: to, components: [] as unknown[] }),
    timing: await insert("projects.timings", { ...common, title: "R5", starts_at: from, ends_at: to }),
    task: await insert("projects.project_tasks", { ...common, title: "R5" }),
    check: await insert("projects.project_checklist", { ...common, group_key: "prep", title: "R5" }),
    role,
    assignment: await insert("projects.assignments", { ...common, user_id: owner.id, role_id: role }),
    reminder: await insert("projects.project_reminders", { ...common, offset_minutes: 60 }),
    item: await insert("projects.contractor_items", { ...common, contractor_id: contractor, name: "R5" }),
    line: await insert("projects.contractor_order_lines", { order_id: order, catalog_item_id: randomUUID(), name: "R5", qty: 1 }),
    problem: await insert("projects.problems", { kind: "r5", severity: "warning", title: "R5", detail: "R5", refs: { projectId } }),
    conflict: await insert("projects.problems", { kind: "r5", severity: "warning", title: "R5", detail: "R5", refs: { reservationId: reservation } }),
    unitProblem: await insert("equipment.problems", { kind: "unit_lost", severity: "warning", title: "R5", detail: "R5", refs: { projectId } }),
    element: await insert("plans.elements", { plan_id: plan, layer: "light", kind: "label", x: 1, y: 1 }),
    draft: await document("draft"), empty: await document("draft"), posted: await document("posted"), reversed: await document("reversed"),
    edited: await transaction(), voided: await transaction(), relinked: await transaction(),
  };
}

type Method = Parameters<typeof request>[1];
const commands = (r: Records): [Method, string, object?][] => [
  ["PATCH", `/api/reservations/${r.reservation}`, { qty: 2 }],
  ["POST", `/api/reservations/${r.reservation}/resolve`, { unitIds: [] }],
  ["PATCH", `/api/kit-reservations/${r.kit}`, { qty: 2 }],
  ["PATCH", `/api/timings/${r.timing}`, { title: "Новое" }],
  ["PUT", `/api/timings/${r.timing}/assignees`, { userIds: [] }],
  ["PUT", `/api/timings/${r.timing}/roles`, { roleIds: [] }],
  ["PATCH", `/api/project-tasks/${r.task}`, { status: "done" }],
  ["PATCH", `/api/project-checklist/${r.check}`, { done: true }],
  ["PATCH", `/api/project-roles/${r.role}`, { title: "Новое" }],
  ["PATCH", `/api/assignments/${r.assignment}`, {}],
  ["PATCH", `/api/contractor-items/${r.item}`, { name: "Новое" }],
  ["PUT", `/api/contractor-items/${r.item}/received`, { received: true }],
  ["POST", `/api/contractor-items/${r.item}/return`],
  ["PUT", `/api/contractor-orders/${r.order}/lines/${r.line}/received`, { active: true }],
  ["POST", `/api/contractor-orders/${r.order}/receipt/complete`],
  ["PUT", `/api/contractor-orders/${r.order}/lines/${r.line}/returned`, { active: true }],
  ["POST", `/api/contractor-orders/${r.order}/return/complete`],
  ["POST", `/api/projects-problems/${r.problem}/resolve`],
  ["POST", `/api/projects-problems/${r.conflict}/resolve`],
  ["POST", `/api/equipment/problems/${r.unitProblem}/resolve`],
  ["GET", `/api/plans/${r.plan}`],
  ["GET", `/api/plans/${r.plan}/orphans`],
  ["PATCH", `/api/plans/${r.plan}`, { name: "Новое" }],
  ["POST", `/api/plans/${r.plan}/move`, { items: [] }],
  ["POST", `/api/plans/${r.plan}/new-version`],
  ["POST", `/api/plans/${r.plan}/set-current`],
  ["POST", "/api/plan-elements", { planId: r.plan, layer: "light", kind: "label", x: 2, y: 2 }],
  ["PATCH", `/api/plan-elements/${r.element}`, { label: "Новое" }],
  ["GET", `/api/operations/documents/${r.posted}`],
  ["GET", `/api/operations/documents/${r.posted}/history`],
  ["POST", `/api/operations/documents/${r.empty}/post`],
  ["POST", `/api/operations/documents/${r.draft}/delete-draft`],
  ["POST", `/api/operations/documents/${r.posted}/reverse`],
  ["POST", `/api/operations/documents/${r.reversed}/restore`],
  ["PATCH", `/api/finance/transactions/${r.edited}`, { accountId, amount: 11 }],
  ["POST", `/api/finance/transactions/${r.voided}/void`],
  ["DELETE", `/api/plan-elements/${r.element}`],
  ["DELETE", `/api/plans/${r.plan}`],
  ["DELETE", `/api/contractor-items/${r.item}`],
  ["DELETE", `/api/project-reminders/${r.reminder}`],
  ["DELETE", `/api/project-tasks/${r.task}`],
  ["DELETE", `/api/project-checklist/${r.check}`],
  ["DELETE", `/api/timings/${r.timing}`],
  ["DELETE", `/api/assignments/${r.assignment}`],
  ["DELETE", `/api/project-roles/${r.role}`],
  ["DELETE", `/api/kit-reservations/${r.kit}`],
  ["DELETE", `/api/reservations/${r.reservation}`],
];

/** Everything stored about one project, to prove that a refused command changed nothing. */
async function stored(projectId: string, records: Records) {
  const tables = ["reservations", "kit_reservations", "timings", "project_tasks", "project_checklist", "project_roles", "assignments", "project_reminders", "contractor_items", "contractor_orders"].map(name => `projects.${name}`);
  const rows = await Promise.all([...tables, "plans.plans", "finance.transactions"].map(async table => [table, (await pool.query(`SELECT * FROM ${table} WHERE project_id=$1 ORDER BY id`, [projectId])).rows]));
  const ids = Object.values(records);
  for (const table of ["projects.problems", "equipment.problems", "operations.documents", "plans.elements", "projects.contractor_order_lines"]) rows.push([table, (await pool.query(`SELECT * FROM ${table} WHERE id=ANY($1::uuid[]) ORDER BY id`, [ids])).rows]);
  rows.push(["project", (await pool.query("SELECT * FROM projects.projects WHERE id=$1", [projectId])).rows]);
  return rows;
}
const schedule = { frequency: "daily", interval: 7, weekdays: [], endMode: "count", until: null, occurrenceCount: 2, timeZone: "Europe/Belgrade" } as const;
// Later than both the ordinary project and the synthetic order; the count ends the series.
const through = "2031-01-01T00:00:00.000Z";

/** Sends a request that must succeed; a failure shows the server's own message. */
async function ok<T>(who: Caller, method: Method, url: string, body?: object): Promise<T> {
  const response = await request(who, method, url, body);
  expect(response.statusCode, `${method} ${url} ${response.body}`).toBe(200);
  return response.json() as T;
}

describe.sequential("R5 records of a hidden site project", () => {
  beforeAll(async () => {
    await runMigrations();
    cleanCatalog = await seedSiteCatalog(wiring);
    owner = await caller(wiring, [...ALL_PERMISSIONS]);
    manager = await caller(wiring, ALL_PERMISSIONS.filter(key => key !== "siteOrders.view" && key !== "siteOrders.manage"));
    const importId = await receive(wiring, { customer: { name: "Непрямой Клиент", phone: phone(), telegram: "", instagram: "", other: "", preferred: [] } });
    expect(await wiring.siteIntegration.service.createWorker().processOne()).toBe("ready_for_import");
    expect(await wiring.siteIntegration.service.createImportWorker().processOne()).toBe("imported");
    siteId = (await projects.findProjectIdBySiteImport(importId))!;
    siteClientId = (await projects.getProject(siteId))!.clientId;
    legacyClientId = (await projects.createClient({ name: `R5 legacy ${randomUUID()}` })).id;
    legacyId = (await projects.createProject({ name: "R5 legacy", clientId: legacyClientId, startsAt: from, endsAt: to })).id;
    accountId = (await wiring.finance.service.createAccount({ name: `R5 ${randomUUID()}`, currency: "EUR" } as never)).id;
    createdProjects.push(siteId, legacyId);
    site = await seed(siteId);
    legacy = await seed(legacyId);
  }, 60_000);
  afterAll(async () => {
    await app.close();
    // Later suites check every reservation in the database, so none of ours may
    // outlive the synthetic models. Occurrences copied them from the template.
    const occurrences = (await pool.query<{ id: string }>("SELECT id::text FROM projects.projects WHERE series_id=ANY($1::uuid[])", [createdSeries])).rows.map(row => row.id);
    const created = [...new Set([...createdProjects, ...occurrences])];
    for (const table of ["reservations", "kit_reservations"]) await pool.query(`DELETE FROM projects.${table} WHERE project_id=ANY($1::uuid[])`, [created]);
    await pool.query("DELETE FROM projects.project_series WHERE id=ANY($1::uuid[])", [createdSeries]);
    await cleanCatalog();
  });

  it("refuses every record command and changes nothing", async () => {
    const before = await stored(siteId, site);
    for (const [method, url, body] of commands(site)) {
      const response = await request(manager, method, url, body);
      expect(response.statusCode, `${method} ${url} ${response.body}`).toBe(404);
    }
    expect(await stored(siteId, site)).toEqual(before);
  });

  it("keeps the same commands working for ordinary projects and for the owner", async () => {
    for (const [who, records] of [[manager, legacy], [owner, site]] as const) for (const [method, url, body] of commands(records)) await ok(who, method, url, body);
  });

  it("neither moves a transaction out of a hidden project nor into one", async () => {
    const find = async (id: string) => (await wiring.finance.service.listTransactions({ includeVoided: true })).find(row => row.id === id)!;
    const relink = async (who: Caller, id: string, projectId: string | null) => {
      const row = await find(id);
      return request(who, "PATCH", `/api/finance/transactions/${id}`, { projectId, expectedProjectId: row.projectId, expectedUpdatedAt: row.updatedAt, includedInEstimate: false });
    };
    expect((await relink(manager, site.relinked, legacyId)).statusCode).toBe(404);
    expect((await relink(manager, site.relinked, null)).statusCode).toBe(404);
    expect((await relink(manager, legacy.relinked, siteId)).statusCode).toBe(404);
    expect([(await find(site.relinked)).projectId, (await find(legacy.relinked)).projectId]).toEqual([siteId, legacyId]);
    expect((await relink(manager, legacy.relinked, null)).statusCode).toBe(200);
    expect((await relink(owner, site.relinked, null)).statusCode).toBe(200);
  });

  it("recognises a project ID in every spelling PostgreSQL accepts", async () => {
    const plain = siteId.replaceAll("-", "");
    for (const id of [siteId.toUpperCase(), plain, `{${siteId}}`, plain.replace(/(.{4})(?=.)/g, "$1-")]) {
      expect((await pool.query("SELECT 1 FROM projects.projects WHERE id=$1", [id])).rowCount, id).toBe(1);
      for (const url of [`/api/projects/${encodeURIComponent(id)}`, `/api/projects/${encodeURIComponent(id)}/reservations`, `/api/equipment/journal?projectId=${encodeURIComponent(id)}`]) {
        expect((await request(manager, "GET", url)).statusCode, url).toBe(404);
      }
    }
    expect((await request(manager, "GET", `/api/projects/${legacyId.replaceAll("-", "")}`)).statusCode).toBe(200);
  });

  it("rejects a guessed hidden client and accepts ordinary ones", async () => {
    const body = { name: "R5 подбор", startsAt: from, endsAt: to };
    const count = async () => (await pool.query("SELECT count(*)::int AS n FROM projects.projects WHERE client_id=$1", [siteClientId])).rows[0].n;
    const before = await count();
    expect((await request(manager, "POST", "/api/projects", { ...body, clientId: siteClientId })).statusCode).toBe(404);
    expect((await request(manager, "PATCH", `/api/projects/${legacyId}`, { clientId: siteClientId })).statusCode).toBe(404);
    expect(await count()).toBe(before);
    expect((await request(manager, "POST", "/api/projects", { ...body, clientId: legacyClientId })).statusCode).toBe(200);
    expect((await request(manager, "PATCH", `/api/projects/${legacyId}`, { clientId: legacyClientId })).statusCode).toBe(200);

    // Someone on the project keeps saving its form, which sends the masked client back.
    const crew = await caller(wiring, ["projects.view", "projects.manage"]);
    await pool.query("INSERT INTO projects.assignments (project_id,user_id,status) VALUES ($1,$2,'accepted')", [siteId, crew.id]);
    const saved = await request(crew, "PATCH", `/api/projects/${siteId}`, { name: "Сохранено", clientId: siteClientId });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ baseName: "Сохранено", clientId: siteClientId });
  });

  it("hides a series built on a site project", async () => {
    expect((await request(manager, "POST", `/api/projects/${siteId}/series`, { schedule, generateThrough: through })).statusCode).toBe(404);
    const series = await ok<Projects.ProjectSeriesDTO>(owner, "POST", `/api/projects/${siteId}/series`, { schedule, generateThrough: through });
    createdSeries.push(series.id);
    const occurrences = await projects.listProjectSeriesOccurrences(series.id);
    expect(occurrences).toHaveLength(2);
    const base = `/api/project-series/${series.id}`;
    const preview = { sourceProjectId: siteId, scope: "this_and_future", projectPatch: { note: "x" } };
    const change = await ok<Projects.ProjectSeriesChangePreviewDTO>(owner, "POST", `${base}/change-preview`, preview);
    const attempts: [Method, string, object?][] = [
      ["GET", base], ["GET", `${base}/projects`], ["PATCH", base, { active: false }], ["POST", `${base}/generate`], ["POST", `${base}/change-preview`, preview], ["POST", `${base}/apply-change`, { changeSetId: change.changeSetId }],
    ];
    for (const [method, url, body] of attempts) expect((await request(manager, method, url, body)).statusCode, `${method} ${url}`).toBe(404);
    expect(await projects.getProjectSeries(series.id)).toMatchObject({ active: true, templateVersion: 1 });
    expect(await projects.listProjectSeriesOccurrences(series.id)).toEqual(occurrences);
    await ok(owner, "POST", `${base}/apply-change`, { changeSetId: change.changeSetId });
  });

  it("shows an ordinary series without its site occurrence and refuses to change all of it", async () => {
    const series = await ok<Projects.ProjectSeriesDTO>(manager, "POST", `/api/projects/${legacyId}/series`, { schedule, generateThrough: through });
    const base = `/api/project-series/${series.id}`;
    createdSeries.push(series.id);
    const ids = async (who: Caller, method: Method, url: string) => (await ok<Projects.ProjectDTO[]>(who, method, url)).map(row => row.id);
    const all = await ids(manager, "GET", `${base}/projects`);
    expect(all).toHaveLength(2);
    const preview = { sourceProjectId: legacyId, scope: "this_and_future", projectPatch: { note: "x" } };
    expect((await request(manager, "POST", `${base}/change-preview`, { ...preview, projectPatch: { clientId: siteClientId } })).statusCode).toBe(404);
    const change = await ok<Projects.ProjectSeriesChangePreviewDTO>(manager, "POST", `${base}/change-preview`, preview);

    const moved = all.find(id => id !== legacyId)!;
    await projects.updateProject(moved, { clientId: siteClientId });
    expect(await ids(manager, "GET", `${base}/projects`)).toEqual([legacyId]);
    expect(await ids(manager, "POST", `${base}/generate`)).toEqual([legacyId]);
    expect(await ids(owner, "GET", `${base}/projects`)).toHaveLength(2);
    expect((await request(manager, "GET", base)).statusCode).toBe(200);
    expect((await request(manager, "POST", `${base}/change-preview`, preview)).statusCode).toBe(404);
    expect((await request(manager, "POST", `${base}/apply-change`, { changeSetId: change.changeSetId })).statusCode).toBe(404);

    await projects.updateProject(moved, { clientId: legacyClientId });
    const again = await ok<Projects.ProjectSeriesChangePreviewDTO>(manager, "POST", `${base}/change-preview`, preview);
    await ok(manager, "POST", `${base}/apply-change`, { changeSetId: again.changeSetId });
  });
});
