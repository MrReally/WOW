import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import type { AuthContext, Permission, Projects } from "@sever/contracts";
import { registerProjectsRoutes } from "../src/modules/projects/routes.js";

const modelId = "11111111-1111-4111-8111-111111111111";
const body = { from: "2026-06-12T08:00:00Z", to: "2026-06-14T16:00:00Z", lines: [{ mode: "any", qty: 3, models: [{ modelId }] }] };
async function request(permissions: Permission[], payload: object) {
  const app = Fastify();
  app.setErrorHandler((error, _req, reply) => reply.code((error as { status?: number }).status ?? 400).send({ message: error.message }));
  const availability = vi.fn(async () => ({ modelId, startsAt: body.from, endsAt: body.to, total: 5, booked: 2, free: 3, shortage: 0 }));
  const service = { reservationAvailability: availability, findOverlapping: async () => [], getAvailabilityProjectContext: async () => null } as unknown as Projects.ProjectsService;
  registerProjectsRoutes(app, { auth: async () => ({ userId: "u1", permissions } as AuthContext) }, service, async () => ({ catalog: 6, repair: 1 }));
  const response = await app.inject({ method: "POST", url: "/api/reservations/availability/query", payload });
  await app.close();
  return { response, availability };
}
describe("availability query permission and validation", () => {
  it("requires an appropriate permission", async () => {
    const result = await request([], body);
    expect(result.response.statusCode).toBe(403);
    expect(result.availability).not.toHaveBeenCalled();
  });
  it("returns fixed-model availability for a projects viewer", async () => {
    const result = await request(["projects.view"], body);
    expect(result.response.statusCode).toBe(200);
    expect(result.response.json().lines[0]).toMatchObject({ ok: true, fits: [modelId], models: [{ promisable: 3, breakdown: { catalog: 6, repair: 1 } }] });
  });
  it("rejects duplicate models and invalid periods", async () => {
    expect((await request(["projects.view"], { ...body, lines: [{ ...body.lines[0], models: [{ modelId }, { modelId }] }] })).response.statusCode).toBe(400);
    expect((await request(["projects.view"], { ...body, to: body.from })).response.statusCode).toBe(400);
  });
});

it("read-only project listing requires permission and scopes non-managers", async () => {
  const app = Fastify();
  app.setErrorHandler((error, _req, reply) => reply.code((error as { status?: number }).status ?? 400).send({ message: error.message }));
  const listProjectsReadOnly = vi.fn(async () => [{ id: "p1", note: "private" }]);
  const listProjectsPageReadOnly = vi.fn(async () => ({ items: [{ id: "p1", note: "private" }], nextCursor: null, total: 1 }));
  const getProjectReadOnly = vi.fn(async () => ({ id: modelId, note: "private" }));
  const service = { listProjectsReadOnly, listProjectsPageReadOnly, getProjectReadOnly } as unknown as Projects.ProjectsService;
  let permissions: Permission[] = [];
  registerProjectsRoutes(app, { auth: async () => ({ userId: "u1", permissions } as AuthContext) }, service);
  expect((await app.inject({ method: "GET", url: "/api/backoffice/projects" })).statusCode).toBe(403);
  expect((await app.inject({ method: "GET", url: "/api/backoffice/projects/page" })).statusCode).toBe(403);
  permissions = ["projects.view"];
  const response = await app.inject({ method: "GET", url: "/api/backoffice/projects" });
  expect(response.statusCode).toBe(200);
  expect(listProjectsReadOnly).toHaveBeenCalledWith("u1");
  expect(response.json()[0].note).toBeNull();
  const page = await app.inject({ method: "GET", url: "/api/backoffice/projects/page?limit=10" });
  expect(page.statusCode).toBe(200);
  expect(listProjectsPageReadOnly).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1", limit: 10 }));
  expect(page.json().items[0].note).toBeNull();
  const detail = await app.inject({ method: "GET", url: `/api/backoffice/projects/${modelId}` });
  expect(detail.statusCode).toBe(200);
  expect(getProjectReadOnly).toHaveBeenCalledWith(modelId, "u1");
  expect(detail.json().note).toBeNull();
  expect((await app.inject({ method: "GET", url: "/api/backoffice/projects/page?limit=101" })).statusCode).toBe(400);
  await app.close();
});
