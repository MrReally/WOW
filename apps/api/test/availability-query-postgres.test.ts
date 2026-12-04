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
  });
});
