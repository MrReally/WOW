import type { FastifyInstance } from "fastify";
import type { RouteContext } from "../../core/module.js";
import { requirePermission } from "../../core/auth.js";
import type { ApexService } from "./service.js";

export function registerApexRoutes(
  app: FastifyInstance,
  ctx: RouteContext,
  service: ApexService
): void {
  app.get("/api/backoffice/today", async req => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "apex.view");
    return service.dashboard(true);
  });
  app.get("/api/today", async req => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "apex.view");
    return service.today();
  });
  app.get("/api/today/quick-actions", async req => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "apex.view");
    return service.quickActions();
  });
  app.get("/api/activity", async req => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "apex.view");
    const limit = Math.min(50, Math.max(1, Number((req.query as { limit?: string }).limit ?? 10) || 10));
    return service.activity(limit);
  });
  // Management dashboard — owners / top management only.
  app.get("/api/apex/dashboard", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "apex.view");
    return service.dashboard();
  });
}
