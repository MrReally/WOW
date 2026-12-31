import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AuthContext, Projects } from "@sever/contracts";
import { SITE_ORDER_LIST_STATES } from "@sever/contracts/site-integration";
import { projectViewer, requirePermission } from "../../core/auth.js";
import { Forbidden, NotFound } from "../../core/errors.js";
import type { RouteContext } from "../../core/module.js";
import type { createSiteOrderReview } from "./review.js";
import type { createSiteConversion } from "./conversion.js";

const listSchema = z.object({
  state: z.enum(SITE_ORDER_LIST_STATES).optional(),
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
const version = z.string().min(1).max(64);
const retrySchema = z.object({ version }).strict();
const dismissSchema = z.object({ version, reason: z.string().trim().min(3).max(1_000) }).strict();
const idSchema = z.string().uuid();
const confirmSchema = z.object({ version, fingerprint: z.string().regex(/^[0-9a-f]{64}$/), supplierCostsEUR: z.record(z.string().uuid(), z.number().finite().nonnegative()), acknowledgeSupplierPlanning: z.boolean() }).strict();

/** Reads a project within the user's own projects, or any project when no user is given. */
export type SiteOrderProjectReader = (projectId: string, userId?: string) => Promise<Pick<Projects.ProjectDTO, "sourceImportId"> | null>;

const seesAll = (auth: AuthContext) => projectViewer(auth.userId, auth.permissions).seesAll;

/** The queue holds the customers of every order, so it also needs the existing "sees every project" rule. */
function requireQueue(auth: AuthContext): void {
  requirePermission(auth, "siteOrders.view");
  if (!seesAll(auth)) throw Forbidden("site order queue requires access to every project");
}
/** requirePermission treats several keys as alternatives, so each required key is a separate call. */
function requireQueueManagement(auth: AuthContext): void {
  requireQueue(auth);
  requirePermission(auth, "siteOrders.manage");
}
function requireConversion(auth: AuthContext): void {
  requireQueueManagement(auth);
  requirePermission(auth, "projects.view");
  requirePermission(auth, "finance.view");
  requirePermission(auth, "finance.manage");
}
const access = (auth: AuthContext) => ({
  finance: auth.permissions.includes("finance.view"),
  manage: auth.permissions.includes("siteOrders.manage") && seesAll(auth),
  convert: ["siteOrders.manage", "siteOrders.view", "projects.view", "finance.view", "finance.manage"].every(permission => auth.permissions.includes(permission as AuthContext["permissions"][number])) && seesAll(auth),
});

export function registerSiteOrderRoutes(app: FastifyInstance, ctx: RouteContext, review: ReturnType<typeof createSiteOrderReview>, readProject: SiteOrderProjectReader, conversion?: ReturnType<typeof createSiteConversion>): void {
  app.get("/api/site-orders/summary", async req => {
    requireQueue(await ctx.auth(req));
    return review.summary();
  });
  app.get("/api/site-orders", async req => {
    requireQueue(await ctx.auth(req));
    return review.list(listSchema.parse(req.query));
  });
  app.get<{ Params: { id: string } }>("/api/site-orders/:id", async req => {
    const auth = await ctx.auth(req);
    requireQueue(auth);
    return review.detail(idSchema.parse(req.params.id), access(auth));
  });
  app.get<{ Params: { id: string } }>("/api/projects/:id/site-order", async req => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "siteOrders.view");
    requirePermission(auth, "projects.view");
    const id = idSchema.parse(req.params.id);
    const project = await readProject(id, seesAll(auth) ? undefined : auth.userId);
    if (!project?.sourceImportId) throw NotFound("site order", id);
    return review.detail(project.sourceImportId, access(auth));
  });
  app.post<{ Params: { id: string } }>("/api/site-orders/:id/retry", async req => {
    const auth = await ctx.auth(req);
    requireQueueManagement(auth);
    const id = idSchema.parse(req.params.id);
    await review.retry(id, { ...retrySchema.parse(req.body), actorId: auth.userId });
    return review.detail(id, access(auth));
  });
  app.post<{ Params: { id: string } }>("/api/site-orders/:id/dismiss", async req => {
    const auth = await ctx.auth(req);
    requireQueueManagement(auth);
    const id = idSchema.parse(req.params.id);
    await review.dismiss(id, { ...dismissSchema.parse(req.body), actorId: auth.userId });
    return review.detail(id, access(auth));
  });
  if (conversion) {
    app.get<{ Params: { id: string } }>("/api/site-orders/:id/conversion", async req => {
      requireConversion(await ctx.auth(req));
      return conversion.preview(idSchema.parse(req.params.id));
    });
    app.post<{ Params: { id: string } }>("/api/site-orders/:id/convert", async req => {
      const auth = await ctx.auth(req);
      requireConversion(auth);
      return conversion.confirm(idSchema.parse(req.params.id), auth.userId, confirmSchema.parse(req.body));
    });
  }
}
