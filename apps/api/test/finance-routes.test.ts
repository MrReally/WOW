import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import type { AuthContext, Finance, Permission } from "@sever/contracts";
import { registerFinanceRoutes } from "../src/modules/finance/routes.js";

const projectId = "11111111-1111-4111-8111-111111111111";
const accountId = "22222222-2222-4222-8222-222222222222";
const assignmentId = "33333333-3333-4333-8333-333333333333";
const payment = { accountId, projectId, kind: "income", category: "prepayment", amount: 20, currency: "EUR" };

async function request(permissions: Permission[], method: "GET" | "POST" | "PATCH", url: string, payload?: object, authorizeProject?: (auth: AuthContext, projectId: string) => Promise<void>) {
  const app = Fastify();
  const createTransaction = vi.fn(async (input: unknown) => input);
  const listTransactions = vi.fn(async () => url.endsWith("/manual")
    ? [{ id: "manual", kind: "expense", category: "other", projectId: accountId }]
    : [{ id: "payroll", category: "salary" }, { id: "client", category: "prepayment" }]);
  const listTransactionsPage = vi.fn(async () => ({ items: [], total: 0, deletedCount: 0, nextCursor: null }));
  const updateProjectEstimateLineSchedule = vi.fn(async () => ({}));
  const listAccounts = vi.fn(async () => [{ id: accountId, name: "Bank", currency: "EUR", balance: 500 }]);
  const adjustAccountBalance = vi.fn(async (input: unknown) => input);
  const createTransfer = vi.fn(async (input: unknown) => input);
  app.setErrorHandler((error, _req, reply) => reply.code((error as { status?: number }).status ?? 400).send({ message: error.message }));
  registerFinanceRoutes(app, { auth: async () => ({ permissions, userId: assignmentId } as AuthContext) }, { linkTransactionProject: async () => ({}), createTransaction, listTransactions, listTransactionsPage, updateProjectEstimateLineSchedule, listAccounts, adjustAccountBalance, createTransfer } as unknown as Finance.FinanceService, authorizeProject);
  const response = await app.inject({ method, url, ...(payload ? { payload } : {}) });
  await app.close();
  return { response, createTransaction, listTransactions, listTransactionsPage, updateProjectEstimateLineSchedule, adjustAccountBalance, createTransfer };
}

describe("finance permission boundaries", () => {
  it("checks both projects and rejects mixed edits", async () => {
    const path = "/api/finance/transactions/manual";
    const body = { projectId, expectedProjectId: accountId, expectedUpdatedAt: null, includedInEstimate: false };
    const check = vi.fn(async (_auth: AuthContext, _id: string) => {});
    expect((await request(["finance.manage"], "PATCH", path, body, check)).response.statusCode).toBe(200);
    expect(check.mock.calls.map(call => call[1])).toEqual([accountId, projectId]);
    expect((await request(["finance.manage"], "PATCH", path, { ...body, amount: 2 })).response.statusCode).toBe(400);
    expect((await request(["finance.view"], "PATCH", path, body)).response.statusCode).toBeGreaterThanOrEqual(400);
  });

  it("authorizes estimate schedule edits and limits updates to schedule fields", async () => {
    const url = `/api/projects/${projectId}/estimate-lines/${assignmentId}`;
    const denied = await request(["finance.view"], "PATCH", url, { zone: "Stage" });
    expect(denied.response.statusCode).toBe(403);
    expect(denied.updateProjectEstimateLineSchedule).not.toHaveBeenCalled();
    const invalid = await request(["finance.manage"], "PATCH", url, { priceEUR: 0 });
    expect(invalid.response.statusCode).toBe(400);
    const authorize = vi.fn(async () => {});
    const allowed = await request(["finance.manage"], "PATCH", url, { zone: null, isShared: false }, authorize);
    expect(allowed.response.statusCode).toBe(200);
    expect(authorize).toHaveBeenCalledWith(expect.anything(), projectId);
    expect(allowed.updateProjectEstimateLineSchedule).toHaveBeenCalledWith(projectId, assignmentId, { zone: null, isShared: false });
  });
  it("allows replacing estimate lines only for finance managers and forwards the editor snapshot", async () => {
    const replaceProjectEstimateLines = vi.fn(async () => []);
    const call = async (permissions: Permission[], payload: object) => {
      const app = Fastify();
      app.setErrorHandler((error, _req, reply) => reply.code((error as { status?: number }).status ?? 400).send({ message: error.message }));
      registerFinanceRoutes(app, { auth: async () => ({ permissions, userId: assignmentId } as AuthContext) }, { replaceProjectEstimateLines } as unknown as Finance.FinanceService);
      const response = await app.inject({ method: "PUT", url: `/api/projects/${projectId}/estimate-lines`, payload });
      await app.close();
      return response;
    };
    const body = { lines: [{ section: "Свет", name: "Прибор", qty: 2, priceEUR: 20, costEUR: 5 }], expectedLines: [{ id: assignmentId, updatedAt: "2026-06-01T10:00:00.000Z" }] };
    expect((await call(["finance.view"], body)).statusCode).toBe(403);
    expect(replaceProjectEstimateLines).not.toHaveBeenCalled();
    expect((await call(["finance.manage"], { ...body, expectedLines: [{ id: "bad", updatedAt: "x" }] })).statusCode).toBe(400);
    expect((await call(["finance.manage"], body)).statusCode).toBe(200);
    expect(replaceProjectEstimateLines).toHaveBeenCalledWith(projectId, expect.any(Array), undefined, body.expectedLines);
    const scheduled = { section: "Работы", zone: "Зал 2", dayKeys: ["2027-07-02"], isShared: true, name: "Работа", qty: 1, priceEUR: 200, costEUR: 80 };
    expect((await call(["finance.manage"], { lines: [scheduled] })).statusCode).toBe(200);
    expect(replaceProjectEstimateLines).toHaveBeenLastCalledWith(projectId, [scheduled], undefined, undefined);
  });
  it("restricts the paginated register and validates its filters", async () => {
    const denied = await request(["operations.finance.view"], "GET", "/api/backoffice/finance/transactions");
    expect(denied.response.statusCode).toBe(403);
    expect(denied.listTransactionsPage).not.toHaveBeenCalled();
    const invalid = await request(["finance.view"], "GET", "/api/backoffice/finance/transactions?limit=101");
    expect(invalid.response.statusCode).toBe(400);
    expect(invalid.listTransactionsPage).not.toHaveBeenCalled();
    const allowed = await request(["finance.view"], "GET", `/api/backoffice/finance/transactions?accountId=${accountId}&includeVoided=true&limit=5`);
    expect(allowed.response.statusCode).toBe(200);
    expect(allowed.listTransactionsPage).toHaveBeenCalledWith(expect.objectContaining({ accountId, includeVoided: true, limit: 5 }));
  });
  it("permits transfers only to finance managers and takes the actor from the session", async () => {
    const input = {requestKey:projectId,fromAccountId:accountId,toAccountId:assignmentId,amount:10,receivedAmount:1170,createdByUserId:accountId};
    const denied = await request(["operations.finance.manage"], "POST", "/api/finance/transfers", input);
    expect(denied.response.statusCode).toBe(403);
    expect(denied.createTransfer).not.toHaveBeenCalled();
    const allowed = await request(["finance.manage"], "POST", "/api/finance/transfers", input);
    expect(allowed.response.statusCode).toBe(200);
    expect(allowed.createTransfer).toHaveBeenCalledWith(expect.objectContaining({createdByUserId:assignmentId}));
  });
  it("checks access to a project before returning or writing transactions", async () => {
    const deny = vi.fn(async () => { throw Object.assign(new Error("Нет доступа"), { status: 403 }); });
    const read = await request(["operations.finance.view"], "GET", `/api/finance/transactions?projectId=${projectId}`, undefined, deny);
    expect(read.response.statusCode).toBe(403);
    expect(read.listTransactions).not.toHaveBeenCalled();
    const write = await request(["operations.finance.manage"], "POST", "/api/finance/transactions", payment, deny);
    expect(write.response.statusCode).toBe(403);
    expect(write.createTransaction).not.toHaveBeenCalled();
  });
  it("rejects client receipts from payroll-only managers before writing", async () => {
    const result = await request(["operations.payroll.manage"], "POST", "/api/finance/transactions", payment);
    expect(result.response.statusCode).toBe(403);
    expect(result.createTransaction).not.toHaveBeenCalled();
  });
  it("rejects payroll from client-payment managers", async () => {
    const result = await request(["operations.finance.manage"], "POST", "/api/finance/transactions", { ...payment, kind: "expense", category: "salary", assignmentId });
    expect(result.response.statusCode).toBe(403);
    expect(result.createTransaction).not.toHaveBeenCalled();
  });
  it("permits linked payroll and records the authenticated author", async () => {
    const result = await request(["operations.payroll.manage"], "POST", "/api/finance/transactions", { ...payment, kind: "expense", category: "salary", assignmentId, createdByUserId: accountId });
    expect(result.response.statusCode).toBe(200);
    expect(result.createTransaction).toHaveBeenCalledWith(expect.objectContaining({ createdByUserId: assignmentId }));
  });
  it("requires project scope for operations readers", async () => {
    const result = await request(["operations.finance.view"], "GET", "/api/finance/transactions");
    expect(result.response.statusCode).toBe(400);
    expect(result.listTransactions).not.toHaveBeenCalled();
  });
  it("hides treasury balances from operations account selectors", async () => {
    const limited = await request(["operations.finance.view"], "GET", "/api/finance/accounts");
    expect(limited.response.json()[0].balance).toBe(0);
    const full = await request(["finance.view"], "GET", "/api/finance/accounts");
    expect(full.response.json()[0].balance).toBe(500);
  });
  it.each([
    ["operations.finance.view", "client"], ["operations.payroll.view", "payroll"],
  ] as const)("limits %s to its transaction category", async (permission, id) => {
    const result = await request([permission], "GET", `/api/finance/transactions?projectId=${projectId}`);
    expect(result.response.json().map((row: { id: string }) => row.id)).toEqual([id]);
  });
  it("allows finance managers to read the complete register", async () => {
    const result = await request(["finance.manage"], "GET", "/api/finance/transactions");
    expect(result.response.statusCode).toBe(200);
    expect(result.response.json()).toHaveLength(2);
  });
  it("requires the dedicated permission for account adjustments", async () => {
    const denied = await request(["finance.manage"], "POST", `/api/finance/accounts/${accountId}/adjust`, { targetBalance: 475 });
    expect(denied.response.statusCode).toBe(403);
    expect(denied.adjustAccountBalance).not.toHaveBeenCalled();
    const allowed = await request(["finance.account.adjust"], "POST", `/api/finance/accounts/${accountId}/adjust`, { targetBalance: 475 });
    expect(allowed.response.statusCode).toBe(200);
    expect(allowed.adjustAccountBalance).toHaveBeenCalledWith(expect.objectContaining({ accountId, targetBalance: 475, createdByUserId: assignmentId }));
  });
});
