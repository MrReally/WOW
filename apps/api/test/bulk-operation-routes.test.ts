import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import type { AuthContext, Permission, Projects } from "@sever/contracts";
import { registerProjectsRoutes } from "../src/modules/projects/routes.js";

const projectId = "11111111-1111-4111-8111-111111111111";
const unitId = "22222222-2222-4222-8222-222222222222";
const body = { stage: "delivery", status: "delivered", unitIds: [unitId], confirm: false };

async function request(permissions: Permission[], payload = body) {
  const app = Fastify();
  app.setErrorHandler((error, _req, reply) => reply.code((error as { status?: number }).status ?? 400).send({ message: error.message }));
  const bulk = vi.fn(async () => ({ projectId, stage: "delivery", status: "delivered", requested: 1, marked: 1, skipped: [], candidates: [], candidateUnitIds: [unitId], preview: true }));
  registerProjectsRoutes(app, { auth: async () => ({ userId: "u1", permissions } as AuthContext) }, { bulkOperationUnitMark: bulk } as unknown as Projects.ProjectsService);
  const response = await app.inject({ method: "POST", url: `/api/projects/${projectId}/operation-unit-marks/bulk`, payload });
  await app.close();
  return { response, bulk };
}

describe("bulk operation mark permission boundary", () => {
  it("rejects missing permissions", async () => {
    const result = await request(["projects.view"]);
    expect(result.response.statusCode).toBe(403);
    expect(result.bulk).not.toHaveBeenCalled();
  });

  it("rejects only normal Operations access", async () => {
    const result = await request(["operations.view"]);
    expect(result.response.statusCode).toBe(403);
    expect(result.bulk).not.toHaveBeenCalled();
  });

  it("rejects only bulk access", async () => {
    const result = await request(["operations.bulk_mark"]);
    expect(result.response.statusCode).toBe(403);
    expect(result.bulk).not.toHaveBeenCalled();
  });

  it("requires both normal Operations access and the dedicated bulk permission", async () => {
    const result = await request(["operations.view", "operations.bulk_mark"]);
    expect(result.response.statusCode).toBe(200);
    expect(result.bulk).toHaveBeenCalledWith(expect.objectContaining({ projectId, actorId: "u1", confirm: false }));
  });

  it("requires both preview snapshots when confirming", async () => {
    const result = await request(["operations.view", "operations.bulk_mark"], { ...body, confirm: true });
    expect(result.response.statusCode).toBe(400);
    expect(result.bulk).not.toHaveBeenCalled();
  });

});
