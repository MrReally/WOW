import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuthContext } from "@sever/contracts";
import { closePool, pool } from "../src/core/db.js";
import { EventBus } from "../src/core/eventBus.js";
import { runMigrations } from "../src/core/migrate.js";
import { createModules } from "../src/registry.js";
import { registerProjectsRoutes } from "../src/modules/projects/routes.js";
import { stockBreakdownLoader } from "../src/modules/projects/availabilityQuery.js";

const wiring = createModules(new EventBus());
beforeAll(async () => { await runMigrations(); });
afterAll(async () => { await closePool(); });

describe("availability selection against PostgreSQL", () => {
  it("does not promise a serial unit still out on a project after its planned return", async () => {
    const suffix = randomUUID().slice(0, 8);
    const type = await wiring.equipment.service.createType({ name: `Overdue ${suffix}`, trackingMode: "serial" });
    const model = await wiring.equipment.service.createModel({ typeId: type.id, name: `Unit ${suffix}`, unitCostEUR: 1, dailyPriceEUR: 1, initialUnits: { count: 1, assetTagPrefix: `OUT-${suffix}` } });
    const client = await wiring.projects.service.createClient({ name: `Client ${suffix}` });
    const project = await wiring.projects.service.createProject({ name: `Past ${suffix}`, clientId: client.id, startsAt: "2025-01-01T08:00:00Z", endsAt: "2025-01-02T08:00:00Z" });
    await pool.query("UPDATE equipment.units SET status='on_project', current_project_id=$1 WHERE model_id=$2", [project.id, model.id]);
    const app = Fastify();
    app.setErrorHandler((error, _req, reply) => reply.code((error as { status?: number }).status ?? 400).send({ message: error.message }));
    registerProjectsRoutes(app, { auth: async () => ({ userId: randomUUID(), permissions: ["projects.view"] } as AuthContext) }, wiring.projects.service, stockBreakdownLoader(wiring.equipment.service));
    const response = await app.inject({ method: "POST", url: "/api/reservations/availability/query", payload: { from: "2040-01-01T08:00:00Z", to: "2040-01-02T08:00:00Z", lines: [{ mode: "any", qty: 1, models: [{ modelId: model.id }] }] } });
    await pool.query("UPDATE equipment.units SET status='reserved', current_project_id=NULL WHERE model_id=$1", [model.id]);
    const reserved = await app.inject({ method: "POST", url: "/api/reservations/availability/query", payload: { from: "2040-01-01T08:00:00Z", to: "2040-01-02T08:00:00Z", lines: [{ mode: "any", qty: 1, models: [{ modelId: model.id }] }] } });
    await app.close();
    expect(response.statusCode).toBe(200);
    expect(response.json().lines[0]).toMatchObject({ ok: null, models: [{ promisable: null, breakdown: { onProjects: 1, availableNow: 0 } }] });
    expect(reserved.statusCode).toBe(200);
    expect(reserved.json().lines[0]).toMatchObject({ ok: null, models: [{ promisable: null, breakdown: { reservedUnits: 1, availableNow: 0 } }] });
  });
  it("sorts mixed names, equal keys and actual start times before pagination", async () => {
    const marker = randomUUID();
    const service = wiring.projects.service;
    const client = await service.createClient({ name: marker });
    const make = (name: string, day: string) => service.createProject({
      clientId: client.id, name, startsAt: `2026-12-${day}T09:00:00Z`, endsAt: "2026-12-31T12:00:00Z",
    });
    const z = await make("Zoom", "05");
    const ya = await make("Ярмарка", "18");
    const a = await make("Альфа", "10");
    const twin = await make("альфа", "20");
    const alpha = [a.id, twin.id].sort();
    const date = [z.id, a.id, ya.id, twin.id];
    const name = [...alpha, ya.id, z.id];
    for (const sort of ["dateAsc", "dateDesc", "nameAsc", "nameDesc"] as const) {
      const filter = { sort, q: marker, limit: 1, statuses: ["draft" as const] };
      const ids = [];
      let cursor: string | undefined;
      do {
        const page = await service.listProjectsPageReadOnly({ ...filter, cursor });
        ids.push(...page.items.map(p => p.id));
        cursor = page.nextCursor ?? undefined;
      } while (cursor && ids.length <= 4);
      const expected = sort.startsWith("date") ? date : name;
      expect(ids).toEqual(sort.endsWith("Asc") ? expected : [...expected].reverse());
    }
  });

  it("paginates a read-only project search without exposing unassigned projects", async () => {
    const marker = `Page-${randomUUID()}`;
    const client = await wiring.projects.service.createClient({ name: marker });
    const first = await wiring.projects.service.createProject({ name: "First", clientId: client.id, startsAt: "2026-06-12T08:00:00Z", endsAt: "2026-06-14T16:00:00Z" });
    const second = await wiring.projects.service.createProject({ name: "Second", clientId: client.id, startsAt: "2026-06-12T08:00:00Z", endsAt: "2026-06-14T16:00:00Z" });
    await pool.query("UPDATE projects.projects SET created_at=$2 WHERE id=$1", [first.id, "2026-06-12T10:00:00.000001Z"]);
    await pool.query("UPDATE projects.projects SET created_at=$2 WHERE id=$1", [second.id, "2026-06-12T10:00:00.000002Z"]);
    for (const sort of ["nameAsc", "nameDesc", "dateAsc", "dateDesc"] as const) {
      const filter = { q: marker, limit: 1, sort };
      const a = await wiring.projects.service.listProjectsPageReadOnly(filter);
      const b = await wiring.projects.service.listProjectsPageReadOnly({ ...filter, cursor: a.nextCursor! });
      const ids = [first.id, second.id];
      if (sort.startsWith("date")) ids.sort();
      if (sort.endsWith("Desc")) ids.reverse();
      expect([...a.items, ...b.items].map(p => p.id)).toEqual(ids);
    }
    const page1 = await wiring.projects.service.listProjectsPageReadOnly({ q: marker, limit: 1 });
    expect(page1.total).toBe(2);
    expect((await wiring.projects.service.listProjectsPageReadOnly({ q: marker, limit: 10, statuses: ["draft"] })).total).toBe(2);
    expect((await wiring.projects.service.listProjectsPageReadOnly({ q: marker, limit: 10, statuses: ["confirmed", "in_progress"] })).total).toBe(0);
    expect(page1.items.map(p => p.id)).toEqual([second.id]);
    const page2 = await wiring.projects.service.listProjectsPageReadOnly({ q: marker, limit: 1, cursor: page1.nextCursor! });
    expect(page2.items.map(p => p.id)).toEqual([first.id]);
    expect(page2.nextCursor).toBeNull();
    expect((await wiring.projects.service.listProjectsPageReadOnly({ q: marker, limit: 10, userId: randomUUID() })).total).toBe(0);
    expect(await wiring.projects.service.getProjectReadOnly(first.id, randomUUID())).toBeNull();
    expect((await wiring.projects.service.getProjectReadOnly(first.id))?.id).toBe(first.id);
    await pool.query("UPDATE projects.projects SET starts_at=$2, ends_at=$3 WHERE id=$1", [first.id, "2041-06-11T23:30:00Z", "2041-06-13T16:00:00Z"]);
    const byDate = await wiring.projects.service.listProjectsPageReadOnly({ q: "12.06.2041", limit: 10 });
    expect(byDate.items.some(project => project.id === first.id)).toBe(true);
    await expect(wiring.projects.service.listProjectsPageReadOnly({ q: marker, limit: 10, cursor: first.id, userId: randomUUID() })).rejects.toThrow();
  });
  it("uses real stock and reservations and hides an unassigned project ID", async () => {
    const suffix = randomUUID().slice(0, 8);
    const type = await wiring.equipment.service.createType({ name: `Selection ${suffix}`, trackingMode: "serial" });
    const model = await wiring.equipment.service.createModel({ typeId: type.id, name: `Model ${suffix}`, unitCostEUR: 1, dailyPriceEUR: 1, initialUnits: { count: 6, assetTagPrefix: `SEL-${suffix}` } });
    const client = await wiring.projects.service.createClient({ name: `Client ${suffix}` });
    const from = "2026-06-12T08:00:00Z", to = "2026-06-14T16:00:00Z";
    const project = await wiring.projects.service.createProject({ name: `Project ${suffix}`, clientId: client.id, startsAt: from, endsAt: to });
    await wiring.projects.service.createReservation({ projectId: project.id, modelId: model.id, qty: 2, startsAt: from, endsAt: to });
    const app = Fastify();
    app.setErrorHandler((error, _req, reply) => reply.code((error as { status?: number }).status ?? 400).send({ message: error.message }));
    registerProjectsRoutes(app, { auth: async () => ({ userId: randomUUID(), permissions: ["projects.view"] } as AuthContext) }, wiring.projects.service, stockBreakdownLoader(wiring.equipment.service));
    const response = await app.inject({ method: "POST", url: "/api/reservations/availability/query", payload: { from, to, lines: [{ mode: "any", qty: 4, models: [{ modelId: model.id }] }] } });
    await pool.query("UPDATE projects.projects SET status='confirmed' WHERE id=$1", [project.id]);
    const repeat = await app.inject({ method: "POST", url: "/api/reservations/availability/query", payload: { from, to, lines: [{ mode: "any", qty: 4, models: [{ modelId: model.id }] }] } });
    await wiring.projects.service.listProjectsReadOnly();
    await wiring.projects.service.listProjectsReadOnly(randomUUID());
    const current = await pool.query("SELECT status FROM projects.projects WHERE id=$1", [project.id]);
    await app.close();
    expect(repeat.statusCode).toBe(200);
    expect(current.rows[0].status).toBe("confirmed");
    expect(response.statusCode).toBe(200);
    const line = response.json().lines[0];
    expect(line.ok).toBe(true);
    expect(line.models[0].promisable).toBe(4);
    expect(line.models[0].breakdown.catalog).toBe(6);
    expect(line.models[0].breakdown.tentative[0].projectId).toBeNull();
    expect(line.models[0].breakdown.tentative[0].projectName).toBeNull();
  });
});
