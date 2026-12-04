import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import type { AuthContext, Operations, Permission } from "@sever/contracts";
import { registerOperationsRoutes } from "../src/modules/operations/routes.js";

describe("document restore permission", () => {
  it("requires warehouse write permission", async () => {
    const app = Fastify();
    app.setErrorHandler((error, _req, reply) => reply.code((error as { status?: number }).status ?? 400).send({ message: error.message }));
    const restore = vi.fn(async () => ({ id: "restored" }));
    let permissions: Permission[] = ["warehouse.view"];
    registerOperationsRoutes(app, { auth: async () => ({ userId: "actor", permissions } as AuthContext) }, { restore } as unknown as Operations.OperationsService);
    expect((await app.inject({ method: "POST", url: "/api/operations/documents/document/restore" })).statusCode).toBe(403);
    expect(restore).not.toHaveBeenCalled();
    permissions = ["warehouse.issue"];
    expect((await app.inject({ method: "POST", url: "/api/operations/documents/document/restore" })).statusCode).toBe(200);
    expect(restore).toHaveBeenCalledWith("document", "actor");
    await app.close();
  });
});

it("document detail requires warehouse access and reports missing IDs", async () => {
  const app = Fastify();
  app.setErrorHandler((error, _req, reply) => reply.code((error as { status?: number }).status ?? 400).send({ message: error.message }));
  let permissions: Permission[] = [];
  const get = vi.fn(async () => null);
  registerOperationsRoutes(app, { auth: async () => ({ userId: "actor", permissions } as AuthContext) }, { get } as unknown as Operations.OperationsService);
  expect((await app.inject({ method: "GET", url: "/api/operations/documents/missing" })).statusCode).toBe(403);
  expect(get).not.toHaveBeenCalled();
  permissions = ["warehouse.view"];
  expect((await app.inject({ method: "GET", url: "/api/operations/documents/missing" })).statusCode).toBe(404);
  await app.close();
});
