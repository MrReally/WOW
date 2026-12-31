import type { FastifyInstance } from "fastify";
import type { AuthContext } from "@sever/contracts";
import type { RouteContext } from "../../core/module.js";
import { requirePermission } from "../../core/auth.js";
import type { ApexService } from "./service.js";

export function registerApexRoutes(
  app: FastifyInstance,
  ctx: RouteContext,
  /** Apex as this caller may see it: hidden site orders are left out. */
  serviceFor: (auth: AuthContext) => ApexService
): void {
  app.get("/api/backoffice/today", async req => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "apex.view");
    return serviceFor(auth).dashboard(true);
  });
  app.get("/api/today", async req => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "apex.view");
    return serviceFor(auth).today();
  });
  app.get("/api/today/quick-actions", async req => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "apex.view");
    return serviceFor(auth).quickActions();
  });
  app.get("/api/activity", async req => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "apex.view");
    const limit = Math.min(50, Math.max(1, Number((req.query as { limit?: string }).limit ?? 10) || 10));
    return serviceFor(auth).activity(limit);
  });
  // Management dashboard — owners / top management only.
  app.get("/api/apex/dashboard", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "apex.view");
    return serviceFor(auth).dashboard();
  });
}
