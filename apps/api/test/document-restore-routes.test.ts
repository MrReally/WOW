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

it("document listing requires warehouse access and filters on the server", async () => {
  const app = Fastify();
  app.setErrorHandler((error, _req, reply) => reply.code((error as { status?: number }).status ?? 400).send({ message: error.message }));
  let permissions: Permission[] = [];
  const listForBackoffice = vi.fn(async (include: boolean) => ({ items: include ? [{ id: "deleted" }] : [], deletedCount: 1 }));
  registerOperationsRoutes(app, { auth: async () => ({ userId: "actor", permissions } as AuthContext) }, { listForBackoffice } as unknown as Operations.OperationsService);
  expect((await app.inject({ method: "GET", url: "/api/backoffice/warehouse/documents" })).statusCode).toBe(403);
  expect(listForBackoffice).not.toHaveBeenCalled();
  permissions = ["warehouse.view"];
  expect((await app.inject({ method: "GET", url: "/api/backoffice/warehouse/documents" })).json()).toEqual({ items: [], deletedCount: 1 });
  expect((await app.inject({ method: "GET", url: "/api/backoffice/warehouse/documents?includeDeleted=true" })).json().items).toHaveLength(1);
  expect((await app.inject({ method: "GET", url: "/api/backoffice/warehouse/documents?includeDeleted=other" })).statusCode).toBe(400);
  await app.close();
});

it("draft-only deletion requires permission", async () => {
  const app = Fastify();
  app.setErrorHandler((error, _req, reply) => reply.code((error as { status?: number }).status ?? 400).send({ message: error.message }));
  let permissions: Permission[] = ["warehouse.view"];
  const deleteDraft = vi.fn(async () => ({ id: "draft" }));
  registerOperationsRoutes(app, { auth: async () => ({ userId: "actor", permissions } as AuthContext) }, { deleteDraft } as unknown as Operations.OperationsService);
  expect((await app.inject({ method: "POST", url: "/api/operations/documents/draft/delete-draft" })).statusCode).toBe(403);
  expect(deleteDraft).not.toHaveBeenCalled();
  permissions = ["warehouse.issue"];
  expect((await app.inject({ method: "POST", url: "/api/operations/documents/draft/delete-draft" })).statusCode).toBe(200);
  await app.close();
});
