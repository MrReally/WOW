import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AuthContext } from "@sever/contracts";
import { CURRENCIES, Finance } from "@sever/contracts";
import type { RouteContext } from "../../core/module.js";
import { requirePermission } from "../../core/auth.js";
import { BadRequest, NotFound } from "../../core/errors.js";

const fullRead = (auth: AuthContext) => auth.permissions.some(p => p === "finance.view" || p === "finance.manage");
function requireTransactionWrite(auth: AuthContext, transaction: Pick<Finance.CreateTransactionInput, "category" | "kind" | "projectId" | "assignmentId" | "contractorId">) {
  if (transaction.category === "adjustment") {
    requirePermission(auth, "finance.account.adjust");
    return;
  }
  if (auth.permissions.includes("finance.manage")) return;
  if (!transaction.projectId) throw BadRequest("операция в Operations требует проекта");
  if (transaction.category === "salary" && transaction.kind === "expense" && transaction.assignmentId) {
    requirePermission(auth, "operations.payroll.manage");
  } else if ((transaction.kind === "income" && ["prepayment", "debt_settlement"].includes(transaction.category)) || (transaction.kind === "expense" && !!transaction.contractorId)) {
    requirePermission(auth, "operations.finance.manage");
  } else {
    requirePermission(auth, "finance.manage");
  }
}

const fxSchema = z.object({
  currency: z.enum(CURRENCIES as [string, ...string[]]),
  rateToEUR: z.number().positive(),
});
const accountSchema = z.object({
  name: z.string().trim().min(1).max(120),
  currency: z.enum(CURRENCIES as [string, ...string[]]),
});
const accountUpdateSchema = z.object({ name: z.string().trim().min(1) });
const accountAdjustmentSchema = z.object({ requestKey: z.string().uuid().optional(), targetBalance: z.number(), note: z.string().trim().max(500).nullable().optional() });
const txSchema = z.object({
  requestKey: z.string().uuid().optional(),
  accountId: z.string().uuid(),
  projectId: z.string().uuid().nullable().optional(),
  unitId: z.string().uuid().nullable().optional(),
  assignmentId: z.string().uuid().nullable().optional(),
  contractorId: z.string().uuid().nullable().optional(),
  kind: z.enum(["income", "expense"]),
  category: z.enum([
    "rental_revenue",
    "prepayment",
    "debt_settlement",
    "purchase",
    "repair",
    "salary",
    "adjustment",
    "other",
  ]),
  categoryId: z.string().uuid().nullable().optional(),
  amount: z.number().positive(),
  currency: z.enum(CURRENCIES as [string, ...string[]]),
  note: z.string().nullable().optional(),
});
const backdatedTxSchema=txSchema.extend({requestKey:z.string().uuid(),effectiveDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),historicalFxRate:z.number().finite().positive().max(1e6).optional(),note:z.string().trim().min(1).max(500)}).strict();
const rejectDateOverride=(body:unknown)=>{if(body&&typeof body==="object"&&["effectiveDate","effectiveAt","backdated","dateOverride","createdAt","created_at","effective_at","historicalFxRate"].some(key=>key in body))throw BadRequest("Use the separately authorized Backoffice historical-date transaction workflow");};
const projectLinkSchema = z.object({
  projectId: z.string().uuid().nullable(),
  expectedProjectId: z.string().uuid().nullable(),
  expectedUpdatedAt: z.string().datetime().nullable(),
  includedInEstimate: z.boolean(),
}).strict();
const manualCostActionSchema = z.discriminatedUnion("action",[
  z.object({action:z.literal("post"),accountId:z.string().uuid(),currency:z.enum(CURRENCIES as [string,...string[]]),amount:z.number().positive(),final:z.boolean(),note:z.string().trim().max(500).optional()}).strict(),
  z.object({action:z.literal("link"),transactionId:z.string().uuid(),final:z.boolean()}).strict(),
  z.object({action:z.literal("unlink"),transactionId:z.string().uuid(),note:z.string().trim().min(1).max(500)}).strict(),
  z.object({action:z.literal("finish"),note:z.string().trim().max(500).optional()}).strict(),
  z.object({action:z.literal("no_cost"),note:z.string().trim().max(500).optional()}).strict(),
  z.object({action:z.literal("reopen"),note:z.string().trim().max(500).optional()}).strict(),
  z.object({action:z.literal("covered"),sourceLineIds:z.array(z.string().uuid()).min(1).max(100),note:z.string().trim().min(1).max(500)}).strict(),
  z.object({action:z.literal("transport_add"),fact:z.intersection(z.object({kind:z.enum(Finance.TRANSPORT_COST_KINDS),date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),direction:z.enum(Finance.TRANSPORT_COST_DIRECTIONS),payee:z.string().trim().max(200).optional(),note:z.string().trim().max(500).optional()}),z.discriminatedUnion("settlement",[
    z.object({settlement:z.literal("owed"),amount:z.number().positive(),currency:z.enum(CURRENCIES as [string,...string[]]),separateConfirmed:z.boolean().optional()}),
    z.object({settlement:z.literal("internal"),amount:z.number().positive(),currency:z.enum(CURRENCIES as [string,...string[]])}),
    z.object({settlement:z.literal("covered"),sourceLineId:z.string().uuid()}),z.object({settlement:z.literal("paid"),transactionId:z.string().uuid()})
  ]))}).strict(),
  z.object({action:z.literal("transport_pay"),factId:z.string().uuid(),payment:z.union([z.object({transactionId:z.string().uuid()}).strict(),z.object({accountId:z.string().uuid(),separateConfirmed:z.boolean().optional()}).strict()])}).strict(),
  z.object({action:z.literal("transport_remove"),factId:z.string().uuid(),note:z.string().trim().min(1).max(500)}).strict(),
]);
const manualCostRequestSchema=z.object({ requestKey:z.string().uuid(),expectedVersion:z.number().int().nonnegative(),expectedUpdatedAt:z.string().datetime(),operation:manualCostActionSchema }).strict();
const txUpdateSchema = z.object({ accountId: z.string().uuid(), amount: z.number().positive(), note: z.string().nullable().optional() });
const invoiceCompanySchema = z.object({
  name: z.string(),
  requisites: z.string(),
  phone: z.string(),
  email: z.string(),
  telegram: z.string(),
  website: z.string().optional().default("https://severbeo.rs"),
  logoDataUrl: z.string().max(3_000_000).regex(/^data:image\/(?:png|jpeg);base64,/).nullable().optional().default(null),
});
const invoiceVersionLineSchema = z.object({
  id: z.string(),
  section: z.string(),
  zone: z.string().trim().max(200).nullable().optional(),
  dayKeys: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(366).nullable().optional(),
  isShared: z.boolean().optional(),
  name: z.string(),
  count: z.string(),
  priceEUR: z.number().nonnegative(),
  originalPriceEUR: z.number().nonnegative().optional(),
  discountType: z.enum(["percent", "fixed_rsd", "fixed_eur"]).optional(),
  discountValue: z.number().nonnegative().optional(),
  costEUR: z.number().nonnegative(),
  comment: z.string(),
}).refine((line) => line.discountType !== "percent" || (line.discountValue ?? 0) <= 100, {
  message: "percentage discount cannot exceed 100",
  path: ["discountValue"],
});
const invoiceVersionSchema = z.object({
  number: z.string(),
  documentTitle: z.string().trim().max(240).optional().default(""),
  date: z.string(),
  place: z.string(),
  clientName: z.string(),
  totalEUR: z.number().nonnegative(),
  rateToEUR: z.number().positive().nullable().optional(),
  company: invoiceCompanySchema.nullable().optional(),
  currency: z.enum(CURRENCIES as [string, ...string[]]),
  lang: z.enum(["EN", "RU", "RS"]),
  lines: z.array(invoiceVersionLineSchema),
  totalDiscountType: z.enum(["percent", "fixed_rsd", "fixed_eur"]),
  totalDiscountValue: z.number().nonnegative(),
  note: z.string().optional(),
  rentalPeriodDays: z.number().int().positive().optional().default(1),
  templateId: z.enum(["legacy", "sever_a4"]).optional().default("legacy"),
  templateVersion: z.number().int().positive().optional().default(1),
});
const estimateLineSchema = z.object({
  id: z.string().uuid().optional(),
  source: z.enum(["equipment", "contractor", "labor", "manual"]).optional(),
  sourceRefId: z.string().uuid().nullable().optional(),
  section: z.string(),
  zone: z.string().trim().max(200).nullable().optional(),
  dayKeys: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(366).nullable().optional(),
  isShared: z.boolean().optional(),
  name: z.string().trim().min(1),
  qty: z.number().positive(),
  priceEUR: z.number().nonnegative(),
  costEUR: z.number().nonnegative(),
  discountType: z.enum(["percent", "fixed_rsd", "fixed_eur"]).optional(),
  discountValue: z.number().nonnegative().optional(),
  comment: z.string().optional(),
  hidden: z.boolean().optional(),
  clientExcluded: z.boolean().optional(),
}).refine((value) => (value.discountType ?? "percent") !== "percent" || (value.discountValue ?? 0) <= 100, {
  message: "percentage discount cannot exceed 100",
  path: ["discountValue"],
});
const estimateSettingsSchema = z.object({
  totalDiscountType: z.enum(["percent", "fixed_rsd", "fixed_eur"]),
  totalDiscountValue: z.number().nonnegative(),
}).refine((value) => value.totalDiscountType !== "percent" || value.totalDiscountValue <= 100, {
  message: "percentage discount cannot exceed 100",
  path: ["totalDiscountValue"],
});

export function registerFinanceRoutes(
  app: FastifyInstance,
  ctx: RouteContext,
  service: Finance.FinanceService,
  authorizeProject?: (auth: AuthContext, projectId: string) => Promise<void>, excludedSiteFinanceProjects?: (auth: AuthContext) => Promise<string[]>, excludedSiteTransportProjects?: (auth: AuthContext) => Promise<string[]>
): void {
  // ── FX (admin only) ──
  app.get("/api/finance/fx", async (req) => {
    await ctx.auth(req);
    return service.listFxRates();
  });
  app.put("/api/finance/fx", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.manage");
    const body = fxSchema.parse(req.body);
    return service.setFxRate(body.currency as Finance.FxRateDTO["currency"], body.rateToEUR);
  });

  // ── Accounts ──
  app.get("/api/finance/accounts", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.view", "finance.manage", "operations.finance.view", "operations.finance.manage", "operations.payroll.view", "operations.payroll.manage");
    const accounts = await service.listAccounts();
    // Operations needs account identities for payment entry, not treasury balances.
    return fullRead(auth) ? accounts : accounts.map(account => ({ ...account, balance: 0 }));
  });
  app.post("/api/finance/accounts", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.manage");
    return service.createAccount(accountSchema.parse(req.body) as { name: string; currency: Finance.AccountDTO["currency"] });
  });
  app.patch<{ Params: { id: string } }>("/api/finance/accounts/:id", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.manage");
    return service.updateAccount(req.params.id, accountUpdateSchema.parse(req.body));
  });
  app.post<{ Params: { id: string } }>("/api/finance/accounts/:id/adjust", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.account.adjust");
    const body = accountAdjustmentSchema.parse(req.body);
    return service.adjustAccountBalance({ ...body, accountId: req.params.id, createdByUserId: auth.userId });
  });

  // ── Transactions ──
  app.get("/api/finance/transaction-categories", async req => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.view", "finance.manage");
    return service.listTransactionCategories();
  });
  app.post("/api/finance/transaction-categories", async req => {
    const auth = await ctx.auth(req); requirePermission(auth, "finance.manage");
    return service.createTransactionCategory(z.object({name:z.string().trim().min(1).max(120),kind:z.enum(["income","expense"])}).parse(req.body));
  });
  app.patch<{ Params: { id: string } }>("/api/finance/transaction-categories/:id", async req => {
    const auth = await ctx.auth(req); requirePermission(auth, "finance.manage");
    return service.updateTransactionCategory(z.string().uuid().parse(req.params.id),z.object({name:z.string().trim().min(1).max(120),active:z.boolean()}).parse(req.body));
  });
  app.post("/api/finance/transfers", async req => {
    const auth = await ctx.auth(req); requirePermission(auth, "finance.manage");
    const body = z.object({ requestKey:z.string().uuid(), fromAccountId:z.string().uuid(), toAccountId:z.string().uuid(), amount:z.number().positive(), receivedAmount:z.number().positive(), note:z.string().trim().max(500).nullable().optional() }).parse(req.body);
    return service.createTransfer({...body,createdByUserId:auth.userId});
  });
  app.get<{ Querystring: { projectId?: string; unitId?: string; includeVoided?: string } }>(
    "/api/finance/transactions",
    async (req) => {
      const auth = await ctx.auth(req);
      requirePermission(auth, "finance.view", "finance.manage", "operations.finance.view", "operations.finance.manage", "operations.payroll.view", "operations.payroll.manage");
      const filter = z.object({ projectId: z.string().uuid().optional(), unitId: z.string().uuid().optional(), includeVoided: z.enum(["true", "false"]).optional() }).parse(req.query);
      if (!fullRead(auth) && !filter.projectId) throw BadRequest("для просмотра операций укажите проект");
      if (filter.projectId) await authorizeProject?.(auth, filter.projectId);
      const rows = await service.listTransactions({ ...filter, includeVoided: filter.includeVoided === "true", excludedProjectIds: await excludedSiteFinanceProjects?.(auth) });
      if (fullRead(auth)) return rows;
      const payroll = auth.permissions.some(p => p === "operations.payroll.view" || p === "operations.payroll.manage");
      const client = auth.permissions.some(p => p === "operations.finance.view" || p === "operations.finance.manage");
      return rows.filter(row => row.category === "salary"
        ? payroll
        : client && (["prepayment", "debt_settlement"].includes(row.category) || !!row.contractorId));
    }
  );
  app.get("/api/backoffice/finance/transactions", async req => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.view", "finance.manage");
    const filter = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30), cursor: z.string().uuid().optional(), accountId: z.string().uuid().optional(), from: z.string().datetime({offset:true}).optional(), to: z.string().datetime({offset:true}).optional(), includeVoided: z.enum(["true","false"]).optional(), q: z.string().trim().max(200).optional() }).parse(req.query);
    if (filter.from && filter.to && Date.parse(filter.from) >= Date.parse(filter.to)) throw BadRequest("неверный период");
    return service.listTransactionsPage({ ...filter, includeVoided: filter.includeVoided === "true", excludedProjectIds: await excludedSiteFinanceProjects?.(auth) });
  });
  app.post("/api/backoffice/finance/transactions/backdated",async req=>{
    const auth=await ctx.auth(req);
    requirePermission(auth,"finance.manage");
    requirePermission(auth,"finance.transaction.backdate");
    const body=backdatedTxSchema.parse(req.body);
    requireTransactionWrite(auth,body);
    if(body.projectId)await authorizeProject?.(auth,body.projectId);
    return service.createBackdatedTransaction({...body,createdByUserId:auth.userId} as Finance.BackdatedTransactionInput);
  });
  app.post("/api/finance/transactions", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.manage", "operations.finance.manage", "operations.payroll.manage");
    rejectDateOverride(req.body);
    const body = txSchema.parse(req.body);
    requireTransactionWrite(auth, body);
    if (body.projectId) await authorizeProject?.(auth, body.projectId);
    return service.createTransaction({ ...body, createdByUserId: auth.userId } as Finance.CreateTransactionInput);
  });
  app.patch<{ Params: { id: string } }>("/api/finance/transactions/:id", async (req) => {
    const auth = await ctx.auth(req);
    const transaction = (await service.listTransactions({ includeVoided: true })).find(item => item.id === req.params.id);
    if (!transaction) throw NotFound("transaction", req.params.id);
    if (transaction.category === "adjustment") throw BadRequest("корректировку остатка нельзя редактировать; сторнируйте её и создайте новую");
    requireTransactionWrite(auth, transaction);
    if(transaction.backdated){requirePermission(auth,"finance.manage");requirePermission(auth,"finance.transaction.backdate");}
    if(transaction.estimateLineId) requirePermission(auth,"finance.manual_cost.reconcile");
    if (transaction.projectId) await authorizeProject?.(auth, transaction.projectId);
    rejectDateOverride(req.body);
    if (req.body && typeof req.body === "object" && "projectId" in req.body) {
      requirePermission(auth, "finance.manage");
      const input = projectLinkSchema.parse(req.body);
      if (input.projectId) await authorizeProject?.(auth, input.projectId);
      return service.linkTransactionProject(transaction.id, input, auth.userId);
    }
    return service.updateTransaction(req.params.id, txUpdateSchema.parse(req.body), auth.userId, auth.permissions.includes("finance.manual_cost.reconcile"),auth.permissions.includes("finance.manage")&&auth.permissions.includes("finance.transaction.backdate"));
  });
  app.post<{ Params: { id: string } }>("/api/finance/transactions/:id/void", async (req) => {
    const auth = await ctx.auth(req);
    const transaction = (await service.listTransactions({ includeVoided: true })).find(item => item.id === req.params.id);
    if (!transaction) throw NotFound("transaction", req.params.id);
    requireTransactionWrite(auth, transaction);
    if(transaction.backdated){requirePermission(auth,"finance.manage");requirePermission(auth,"finance.transaction.backdate");}
    if(transaction.estimateLineId) requirePermission(auth,"finance.manual_cost.reconcile");
    if (transaction.projectId) await authorizeProject?.(auth, transaction.projectId);
    return service.voidTransaction(req.params.id, auth.userId, auth.permissions.includes("finance.manual_cost.reconcile"),auth.permissions.includes("finance.manage")&&auth.permissions.includes("finance.transaction.backdate"));
  });

  // ── Aggregates ──
  app.get<{ Params: { id: string } }>("/api/finance/projects/:id", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.view", "finance.manage", "operations.finance.view", "operations.finance.manage");
    await authorizeProject?.(auth, req.params.id);
    return service.projectFinance(req.params.id);
  });
  app.get("/api/finance/profit-series", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.view", "finance.manage");
    const query = z.object({ from: z.string().datetime({ offset: true }), to: z.string().datetime({ offset: true }), bucket: z.enum(["day", "week", "month"]).default("day") }).parse(req.query);
    return service.profitSeries({...query, excludedProjectIds: await excludedSiteFinanceProjects?.(auth)});
  });
  app.get("/api/finance/debts", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.view", "finance.manage");
    const skip=await excludedSiteFinanceProjects?.(auth)??[]; return (await service.outstandingDebts()).filter(row=>!skip.includes(row.projectId));
  });
  app.get("/api/finance/transport-debts", async (req) => {
    const auth=await ctx.auth(req);
    requirePermission(auth,"finance.view","finance.manage");
    const hidden = new Set(await excludedSiteTransportProjects?.(auth) ?? []);
    return (await service.listTransportDebts()).filter(row => !hidden.has(row.projectId));
  });
  app.get<{ Params: { id: string } }>("/api/projects/:id/estimate-lines", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.view", "finance.manage");
    return service.listProjectEstimateLines(req.params.id);
  });
  app.put<{ Params: { id: string } }>("/api/projects/:id/estimate-lines", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.manage");
    await authorizeProject?.(auth, req.params.id);
    const body = z.object({ lines: z.array(estimateLineSchema), settings: estimateSettingsSchema.optional(), expectedLines: z.array(z.object({ id: z.string().uuid(), updatedAt: z.string() })).optional() }).parse(req.body);
    return service.replaceProjectEstimateLines(req.params.id, body.lines as Finance.SaveProjectEstimateLineInput[], body.settings, body.expectedLines);
  });
  app.post<{ Params: { id: string; lineId: string } }>("/api/projects/:id/estimate-lines/:lineId/cost-reconciliation", async req=>{
    const auth=await ctx.auth(req);
    requirePermission(auth,"finance.manage");
    requirePermission(auth,"finance.manual_cost.reconcile");
    const projectId=z.string().uuid().parse(req.params.id),lineId=z.string().uuid().parse(req.params.lineId);
    await authorizeProject?.(auth,projectId);
    const {operation,...input}=manualCostRequestSchema.parse(req.body);
    return service.reconcileManualCost(projectId,lineId,{...operation,...input} as Finance.ManualCostInput,auth.userId);
  });
  app.patch<{ Params: { id: string; lineId: string } }>("/api/projects/:id/estimate-lines/:lineId", async req => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.manage");
    await authorizeProject?.(auth, req.params.id);
    const input = z.object({
      zone: z.string().trim().max(200).nullable().optional(),
      dayKeys: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(366).nullable().optional(),
      isShared: z.boolean().optional(),
    }).strict().refine(value => Object.keys(value).length > 0).parse(req.body);
    return service.updateProjectEstimateLineSchedule(req.params.id, req.params.lineId, input);
  });
  app.get<{ Params: { id: string } }>("/api/projects/:id/estimate-settings", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.view", "finance.manage");
    return service.getProjectEstimateSettings(req.params.id);
  });
  app.put<{ Params: { id: string } }>("/api/projects/:id/estimate-settings", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.manage");
    await authorizeProject?.(auth, req.params.id);
    return service.setProjectEstimateSettings(req.params.id, estimateSettingsSchema.parse(req.body));
  });

  app.get("/api/finance/invoice-company", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.view", "finance.manage");
    return service.getInvoiceCompanySettings();
  });
  app.put("/api/finance/invoice-company", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.manage");
    return service.setInvoiceCompanySettings(invoiceCompanySchema.parse(req.body) as Finance.InvoiceCompanySettingsDTO);
  });
  app.get<{ Params: { id: string } }>("/api/projects/:id/invoice/versions", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.view", "finance.manage");
    return service.listInvoiceVersions(req.params.id);
  });
  app.post<{ Params: { id: string } }>("/api/projects/:id/invoice/versions", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.manage");
    await authorizeProject?.(auth, req.params.id);
    const body = invoiceVersionSchema.parse(req.body);
    return service.createInvoiceVersion({ ...body, projectId: req.params.id } as Finance.CreateInvoiceVersionInput);
  });
}
