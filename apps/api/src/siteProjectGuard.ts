import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Equipment, Operations, Plans, Projects } from "@sever/contracts";
import { projectViewer } from "./core/auth.js";
import { Forbidden, NotFound } from "./core/errors.js";
import type { RouteContext } from "./core/module.js";

export interface SiteGuardServices {
  projects: Projects.ProjectsService;
  plans: Plans.PlansService;
  operations: Operations.OperationsService;
  equipment: Equipment.EquipmentService;
}
type Values = Record<string, unknown>;

const PROJECT_ROUTE = /^\/api\/(?:(?:backoffice|finance|equipment)\/)?projects\/:(id|projectId)(?:\/|$)/;
const SERIES_ROUTE = /^\/api\/project-series\/:id(?:\/|$)/;
/** Series commands that compare or change every project of the series at once. */
const WHOLE_SERIES_ROUTE = /^\/api\/project-series\/:id\/(?:change-preview|apply-change)$/;
/** Documents that carry the client's real name, both stored and being issued. */
const CLIENT_DOCUMENT_ROUTE = /^\/api\/projects\/:id\/invoice\/(?:versions|pdf)/;

/** Routes that address a project's record by the record's own ID. */
const RECORD_ROUTE = /^\/api\/((?:operations|equipment)\/)?([a-z-]+)\/:(id|orderId)(?:\/|$)/;
const RECORD_KINDS: Record<string, Projects.ProjectRecordKind> = {
  "reservations": "reservation", "kit-reservations": "kitReservation", "timings": "timing", "project-tasks": "task",
  "project-checklist": "checklistItem", "project-roles": "role", "assignments": "assignment", "project-reminders": "reminder",
  "contractor-items": "contractorItem", "contractor-orders": "contractorOrder", "projects-problems": "problem",
};

/** PostgreSQL also accepts IDs without hyphens or in braces, so those must not slip past the check. */
function uuid(value: unknown): string | null {
  const hex = typeof value === "string" ? value.replace(/[{}-]/g, "").toLowerCase() : "";
  return /^[0-9a-f]{32}$/.test(hex) ? hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5") : null;
}
const uuids = (...values: unknown[]) => [...new Set(values.flat().map(uuid).filter((id): id is string => !!id))];
const fields = (value: unknown): Values => value && typeof value === "object" ? value as Values : {};

/** The project owning the record in the URL; null when the route or the record has none. */
async function recordProjectId(services: SiteGuardServices, url: string, params: Values): Promise<string | null> {
  const [, area, name, param] = RECORD_ROUTE.exec(url) ?? [];
  const id = param ? uuid(params[param]) : null;
  if (!id || !name) return null;
  if (area === "operations/") {
    const payload = name === "documents" ? (await services.operations.get(id))?.payload : undefined;
    return payload && "projectId" in payload ? payload.projectId : null;
  }
  if (area === "equipment/") {
    if (name !== "problems") return null;
    return (await services.equipment.listProblems({ includeResolved: true })).find(problem => problem.id === id)?.refs?.projectId ?? null;
  }
  if (name === "plans") return services.plans.findProjectId("plan", id);
  if (name === "plan-elements") return services.plans.findProjectId("element", id);
  const kind = RECORD_KINDS[name];
  return kind ? services.projects.findRecordProjectId(kind, id) : null;
}

/**
 * One rule for every module: a site-origin project the caller may not see, its
 * records and its client do not exist for them. Other data is unaffected.
 * Must run before the module routes are registered. Finance transactions are
 * covered by authorizeFinanceProject, which their routes already call.
 */
export function registerSiteProjectGuard(app: FastifyInstance, ctx: RouteContext, services: SiteGuardServices): void {
  const { projects, plans } = services;
  app.addHook("preHandler", async (req: FastifyRequest) => {
    const url = req.routeOptions.url;
    if (!url?.startsWith("/api/")) return;
    // Buffers (webhook, restore) and arrays have none of these fields.
    const params = fields(req.params), query = fields(req.query), body = fields(req.body);
    const projectParam = PROJECT_ROUTE.exec(url)?.[1];
    const projectIds = uuids(projectParam && params[projectParam], query.projectId, body.projectId, body.sourceProjectId, fields(body.document).projectId);
    const planIds = uuids(body.planId, fields(body.document).planId);
    const clientIds = uuids(query.clientId, body.clientId, fields(body.projectPatch).clientId);
    const seriesId = SERIES_ROUTE.test(url) ? uuid(params.id) : null;
    if (!projectIds.length && !planIds.length && !clientIds.length && !seriesId && !RECORD_ROUTE.test(url)) return;

    const auth = await ctx.auth(req);
    const viewer = projectViewer(auth.userId, auth.permissions);
    if (!auth.permissions.includes("finance.view") && /^\/api\/(?:finance\/projects\/:id(?:\/|$)|projects\/:(?:id|projectId)\/(?:invoice|estimate-lines|estimate-settings|debt-writeoff|completion-check|complete-manually)(?:\/|$))/.test(url) && projectIds.length && (await projects.siteConvertedProjectIds(projectIds)).length) throw Forbidden("site project finance requires finance.view");
    if (viewer.siteOrders && viewer.seesAll) return;
    const hidden = async (projectId: string | null) => {
      const id = uuid(projectId);
      return !!id && (await projects.hiddenSiteProjectIds(viewer, id)).length > 0;
    };

    for (const id of projectIds) {
      if (await hidden(id)) throw NotFound("project", id);
      // Without the real name a document would be issued to "Клиент с сайта".
      if (CLIENT_DOCUMENT_ROUTE.test(url) && await projects.isSiteClientMasked(viewer, id)) throw Forbidden("documents for a site client require siteOrders.view");
    }
    for (const id of planIds) if (await hidden(await plans.findProjectId("plan", id))) throw NotFound("plan", id);
    for (const id of clientIds) if (await projects.isSiteClientHidden(viewer, id)) throw NotFound("client", id);
    if (seriesId) {
      const series = await projects.hiddenSiteSeries(viewer, seriesId);
      if (series.template || (series.any && WHOLE_SERIES_ROUTE.test(url))) throw NotFound("project series", seriesId);
    }
    // The answer names only the ID that was sent, never the project behind it.
    if (await hidden(await recordProjectId(services, url, params))) throw NotFound("record", String(params.id ?? params.orderId));
  });
}

/** Neighbours as one viewer sees them, for read-only aggregators such as Apex. */
export function forSiteViewer(
  viewer: Projects.ProjectViewer,
  deps: { projects: Projects.ProjectsService; equipment: Equipment.EquipmentService },
): { projects: Projects.ProjectsService; equipment: Equipment.EquipmentService } {
  const { projects, equipment } = deps;
  const hidden = projects.hiddenSiteProjectIds(viewer).then(ids => new Set(ids));
  // Awaited by every reader below; this only keeps an early failure from being reported as unhandled.
  hidden.catch(() => undefined);
  const visible = async <T>(items: Promise<T[]>, projectId: (item: T) => string | undefined): Promise<T[]> => {
    const [rows, skip] = await Promise.all([items, hidden]);
    return rows.filter(row => { const id = projectId(row); return !id || !skip.has(id); });
  };
  return {
    projects: {
      ...projects,
      listClients: () => projects.listClientsForViewer(viewer),
      listProjects: filter => visible(projects.listProjects(filter), project => project.id),
      listProjectsReadOnly: userId => visible(projects.listProjectsReadOnly(userId), project => project.id),
      listProblems: () => visible(projects.listProblems(), problem => problem.refs?.projectId),
      listProblemsReadOnly: () => visible(projects.listProblemsReadOnly(), problem => problem.refs?.projectId),
    },
    equipment: { ...equipment, listProblems: () => visible(equipment.listProblems(), problem => problem.refs?.projectId) },
  };
}
