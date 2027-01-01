import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AuthContext, Projects } from "@sever/contracts";
import { queryAvailability, type StockBreakdownLoader } from "./availabilityQuery.js";
import { OPERATION_UNIT_MARK_STATUSES, PROJECT_CHECKLIST_GROUPS, PROJECT_STATUSES, PROJECT_TASK_STATUSES } from "@sever/contracts";
import type { RouteContext } from "../../core/module.js";
import { requirePermission, canSeeAllOperationsProjects, projectViewer } from "../../core/auth.js";
import { BadRequest, Forbidden, NotFound } from "../../core/errors.js";

const clientSchema = z.object({
  name: z.string().min(1),
  contacts: z.string().nullable().optional(),
});
const projectSchema = z.object({
  name: z.string().min(1),
  clientId: z.string().uuid(),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
  rentalDays: z.number().int().positive().optional(),
  venueId: z.string().uuid().nullable().optional(),
  dressCodeOptionId: z.string().uuid().nullable().optional(),
  dressCodeLabel: z.string().nullable().optional(),
  dressCodeUniform: z.boolean().optional(),
  note: z.string().nullable().optional(),
  financeTracked: z.boolean().optional(),
  serviceMode: z.enum(["full_service", "dry_rental_pickup", "dry_rental_delivery"]).optional(),
  dryRental: z.boolean().optional(),
});
const statusSchema = z.object({ status: z.enum(PROJECT_STATUSES as [string, ...string[]]) });
const operationStageSchema = z.object({ stage: z.enum(PROJECT_CHECKLIST_GROUPS as [string, ...string[]]) });
const operationUnitMarkSchema = z.object({
  stage: z.enum(PROJECT_CHECKLIST_GROUPS as [string, ...string[]]),
  unitId: z.string().uuid(),
  status: z.enum(OPERATION_UNIT_MARK_STATUSES as [string, ...string[]]),
  note: z.string().nullable().optional(),
});
const bulkOperationUnitMarkSchema = z.object({
  stage: z.enum(["delivery", "mount", "dismantle"]),
  status: z.enum(OPERATION_UNIT_MARK_STATUSES as [string, ...string[]]),
  unitIds: z.array(z.string().uuid()).min(1).max(500),
  expectedCandidateUnitIds: z.array(z.string().uuid()).max(500).optional(),
  previewCandidateUnitIds: z.array(z.string().uuid()).max(500).optional(),
  confirm: z.boolean().default(false),
}).strict().superRefine((value, ctx) => {
  if (value.confirm && !value.expectedCandidateUnitIds) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["expectedCandidateUnitIds"], message: "для подтверждения нужен список выбранных приборов из предпросмотра" });
  if (value.confirm && !value.previewCandidateUnitIds) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["previewCandidateUnitIds"], message: "для подтверждения нужен полный снимок кандидатов из предпросмотра" });
});
const updateProjectSchema = z.object({
  name: z.string().min(1).optional(),
  clientId: z.string().uuid().optional(),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
  rentalDays: z.number().int().positive().optional(),
  venueId: z.string().uuid().nullable().optional(),
  dressCodeOptionId: z.string().uuid().nullable().optional(),
  dressCodeLabel: z.string().nullable().optional(),
  dressCodeUniform: z.boolean().optional(),
  note: z.string().nullable().optional(),
  financeTracked: z.boolean().optional(),
  serviceMode: z.enum(["full_service", "dry_rental_pickup", "dry_rental_delivery"]).optional(),
  dryRental: z.boolean().optional(),
});
const duplicateProjectSchema = z.object({
  name: z.string().trim().min(1),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
});
const projectSeriesScheduleSchema = z.object({
  frequency: z.enum(["daily", "weekly", "monthly"]),
  interval: z.number().int().positive(),
  weekdays: z.array(z.number().int().min(1).max(7)).default([]),
  endMode: z.enum(["never", "until", "count"]),
  until: z.string().datetime().nullable(),
  occurrenceCount: z.number().int().positive().nullable(),
  timeZone: z.string().min(1),
});
const createProjectSeriesSchema = z.object({
  name: z.string().trim().min(1).optional(),
  schedule: projectSeriesScheduleSchema,
  generateThrough: z.string().datetime().optional(),
});
const updateProjectSeriesSchema = z.object({
  name: z.string().trim().min(1).optional(),
  schedule: projectSeriesScheduleSchema.optional(),
  active: z.boolean().optional(),
});
const reservationSchema = z.object({
  projectId: z.string().uuid(),
  modelId: z.string().uuid(),
  qty: z.number().int().positive(),
  isReserve: z.boolean().optional(),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
});
const updateReservationSchema = z.object({ qty: z.number().int().positive() });
const kitReservationBodySchema = z.object({
  kitId: z.string().uuid(),
  qty: z.number().int().positive(),
  isReserve: z.boolean().optional(),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
});
const resolveSchema = z.object({ unitIds: z.array(z.string().uuid()), expectedUnitIds: z.array(z.string().uuid()).optional() });
const timingSchema = z.object({
  projectId: z.string().uuid(),
  title: z.string().min(1),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  assigneeIds: z.array(z.string().uuid()).optional(),
  roleIds: z.array(z.string().uuid()).optional(),
});
const timingAssigneesSchema = z.object({ userIds: z.array(z.string().uuid()) });
const timingRolesSchema = z.object({ roleIds: z.array(z.string().uuid()) });
const updateTimingSchema = z.object({
  title: z.string().min(1).optional(),
  startsAt: z.string().datetime().optional(),
  endsAt: z.string().datetime().optional(),
});
const taskSchema = z.object({
  projectId: z.string().uuid(),
  title: z.string().min(1),
  assigneeId: z.string().uuid().nullable().optional(),
  timingId: z.string().uuid().nullable().optional(),
});
const updateTaskSchema = z.object({
  title: z.string().min(1).optional(),
  status: z.enum(PROJECT_TASK_STATUSES as [string, ...string[]]).optional(),
  assigneeId: z.string().uuid().nullable().optional(),
  timingId: z.string().uuid().nullable().optional(),
});
const checklistSchema = z.object({
  projectId: z.string().uuid(),
  group: z.enum(PROJECT_CHECKLIST_GROUPS as [string, ...string[]]),
  title: z.string().min(1),
});
const updateChecklistSchema = z.object({
  group: z.enum(PROJECT_CHECKLIST_GROUPS as [string, ...string[]]).optional(),
  title: z.string().min(1).optional(),
  done: z.boolean().optional(),
});
const contractorItemSchema = z.object({
  projectId: z.string().uuid(),
  contractorId: z.string().uuid(),
  kind: z.enum(["equipment", "delivery", "setup"]).optional(),
  pricingMode: z.enum(["per_day", "flat_total"]).optional(),
  name: z.string().min(1),
  qty: z.number().int().positive(),
  priceEUR: z.number().nonnegative(),
  costEUR: z.number().nonnegative(),
  note: z.string().nullable().optional(),
});
const updateContractorItemSchema = contractorItemSchema.omit({ projectId: true }).partial().extend({ booked: z.boolean().optional() });
const contractorBookedSchema = z.object({ projectId: z.string().uuid(), contractorId: z.string().uuid(), booked: z.boolean() });
const contractorGroupSchema = z.object({ projectId: z.string().uuid(), contractorId: z.string().uuid() });
const contractorPaidSchema = contractorGroupSchema.extend({ paid: z.boolean() });
const contractorReceiptSchema = z.object({ received: z.boolean() });
const contractorOrderSchema = z.object({
  projectId:z.string().uuid(), contractorId:z.string().uuid(), warehouseId:z.string().uuid().nullable().optional(),
  name:z.string().trim().min(1), fulfillmentMode:z.enum(["dry_rental","contractor_delivery"]),
  supplierPriceEUR:z.number().nonnegative(), clientPriceEUR:z.number().nonnegative(),
  deliveryAt:z.string().datetime().nullable().optional(), pickupAt:z.string().datetime().nullable().optional(), booked:z.boolean().optional(),
  lines:z.array(z.object({catalogItemId:z.string().uuid(),name:z.string().trim().min(1),qty:z.number().int().positive()})).min(1),
});
const updateContractorOrderSchema = contractorOrderSchema.omit({ projectId: true });
const contractorOrderLineStateSchema = z.object({ active:z.boolean() });
const projectRoleSchema = z.object({
  dressCodeEnabled: z.boolean().optional(),
  projectId: z.string().uuid(),
  title: z.string().trim().min(1),
  comment: z.string().trim().max(2000).nullable().optional(),
  requiredCount: z.number().int().positive(),
  rateEUR: z.number().nonnegative().nullable().optional(),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
});
const updateProjectRoleSchema = z.object({
  dressCodeEnabled: z.boolean().optional(),
  title: z.string().trim().min(1).optional(),
  comment: z.string().trim().max(2000).nullable().optional(),
  requiredCount: z.number().int().positive().optional(),
  rateEUR: z.number().nonnegative().nullable().optional(),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
});
const assignmentSchema = z.object({
  projectId: z.string().uuid(),
  roleId: z.string().uuid().nullable().optional(),
  userId: z.string().uuid(),
  roleNote: z.string().nullable().optional(),
  rateEUR: z.number().nonnegative().nullable().optional(),
  invite: z.boolean().optional(),
  dressCodeEnabled: z.boolean().optional(),
});
const pingSchema = z.object({
  userId: z.string().uuid(),
  title: z.string().trim().min(1).nullable().optional(),
  message: z.string().nullable().optional(),
});
const reminderSchema = z.object({
  timingId: z.string().uuid().nullable().optional(),
  offsetMinutes: z.number().int().nonnegative(),
  recipientMode: z.enum(["project_team", "selected"]).optional(),
  userIds: z.array(z.string().uuid()).optional(),
  title: z.string().trim().min(1).nullable().optional(),
  note: z.string().nullable().optional(),
});

export function registerProjectsRoutes(
  app: FastifyInstance,
  ctx: RouteContext,
  service: Projects.ProjectsService,
  loadStock?: StockBreakdownLoader
): void {
  const financeView = (auth: AuthContext) => auth.permissions.includes("finance.view");
  async function commercialItems(auth: AuthContext, items: Projects.ContractorItemDTO[]) {
    if (!items.length) return items;
    const hiddenIds = new Set(await service.hiddenSiteProjectIds(projectViewer(auth.userId, auth.permissions)));
    items = items.filter(item => !hiddenIds.has(item.projectId));
    const protectedIds = new Set(await service.siteConvertedContractorItemIds(items.map(item => item.id)));
    return items.map(item => protectedIds.has(item.id) ? { ...item, siteConverted: true, ...(!financeView(auth) ? { priceEUR: 0, costEUR: 0, financialsHidden: true } : {}) } : item);
  }
  async function commercialOrders(auth: AuthContext, orders: Projects.ContractorOrderDTO[]) {
    if (!orders.length) return orders;
    const protectedIds = new Set(await service.siteConvertedContractorOrderIds(orders.map(order => order.id)));
    return orders.map(order => protectedIds.has(order.id) ? { ...order, siteConverted: true, ...(!financeView(auth) || !auth.permissions.includes("finance.manage") ? { financialEditRestricted: true } : {}), ...(!financeView(auth) ? { supplierPriceEUR: 0, clientPriceEUR: 0, financialsHidden: true } : {}) } : order);
  }
  const commercialItem = async (auth: AuthContext, item: Projects.ContractorItemDTO) => (await commercialItems(auth, [item]))[0]!;
  const commercialOrder = async (auth: AuthContext, order: Projects.ContractorOrderDTO) => (await commercialOrders(auth, [order]))[0]!;
  const visibleProjectNote = (project: Projects.ProjectDTO | null, canView: boolean) =>
    project && !canView ? { ...project, note: null } : project;
  const visibleProjectNotes = (projects: Projects.ProjectDTO[], canView: boolean) =>
    canView ? projects : projects.map((project) => ({ ...project, note: null }));
  // Unscoped lists drop site-origin projects the caller may not see; lists of the
  // caller's own assignments contain only visible ones already.
  const withoutHidden = async (auth: AuthContext, projects: Projects.ProjectDTO[]) => {
    const hidden = new Set(await service.hiddenSiteProjectIds(projectViewer(auth.userId, auth.permissions)));
    return hidden.size ? projects.filter(project => !hidden.has(project.id)) : projects;
  };
  // ── Clients ──
  app.get("/api/clients", async (req) => {
    const auth = await ctx.auth(req);
    return service.listClientsForViewer(projectViewer(auth.userId, auth.permissions));
  });
  app.post("/api/clients", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "clients.manage");
    return service.createClient(clientSchema.parse(req.body));
  });

  // ── Projects ──
    app.get("/api/backoffice/projects/page", async req => {
      const auth = await ctx.auth(req);
      requirePermission(auth, "projects.view", "operations.view");
      const filter = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30), cursor: z.string().uuid().optional(), status: z.enum(PROJECT_STATUSES as [string, ...string[]]).optional(), statuses: z.string().max(200).transform(value => value.split(",")).pipe(z.array(z.enum(PROJECT_STATUSES as [string, ...string[]])).min(1).max(PROJECT_STATUSES.length)).optional(), from: z.string().datetime({ offset: true }).optional(), to: z.string().datetime({ offset: true }).optional(), q: z.string().trim().max(200).optional(), sort: z.enum(["dateDesc", "dateAsc", "nameAsc", "nameDesc"]).optional(), venueIds: z.string().max(3700).transform(value => value.split(",")).pipe(z.array(z.string().uuid()).max(100)).optional(), mine: z.enum(["true", "false"]).optional() }).parse(req.query);
      if (filter.from && filter.to && Date.parse(filter.from) >= Date.parse(filter.to)) throw BadRequest("неверный период");
      const seesAll = auth.permissions.includes("projects.manage") || auth.permissions.includes("projects.reservation.manage");
      const allMine = filter.mine === "true" && auth.isOwner && auth.operationsShowAllProjects;
      const scoped = !allMine && (filter.mine === "true" || !seesAll);
      const result = await service.listProjectsPageReadOnly({ ...filter, viewer: projectViewer(auth.userId, auth.permissions), ...(scoped ? { userId: auth.userId } : {}) } as Parameters<typeof service.listProjectsPageReadOnly>[0]);
      return { ...result, items: visibleProjectNotes(result.items, auth.permissions.includes("projects.note.view")) };
    });
    app.get<{ Params: { id: string } }>("/api/backoffice/projects/:id", async req => {
      const auth = await ctx.auth(req);
      requirePermission(auth, "projects.view", "operations.view");
      const id = z.string().uuid().parse(req.params.id);
      const seesAll = auth.permissions.includes("projects.manage") || auth.permissions.includes("projects.reservation.manage");
      const project = await service.getProjectReadOnly(id, seesAll ? undefined : auth.userId);
      if (!project) throw NotFound("project", id);
      return visibleProjectNotes([project], auth.permissions.includes("projects.note.view"))[0];
    });
    app.get<{ Querystring: { mine?: string } }>("/api/backoffice/projects", async req => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.view", "operations.view");
    const seesAll = auth.permissions.includes("projects.manage") || auth.permissions.includes("projects.reservation.manage");
    const allMine = req.query.mine === "true" && auth.isOwner && auth.operationsShowAllProjects;
    const scoped = !allMine && (req.query.mine === "true" || !seesAll);
    const projects = scoped ? await service.listProjectsReadOnly(auth.userId) : await withoutHidden(auth, await service.listProjectsReadOnly());
    return visibleProjectNotes(projects, auth.permissions.includes("projects.note.view"));
  });
  app.get<{ Querystring: { status?: Projects.ProjectStatus; mine?: string } }>(
    "/api/projects",
    async (req) => {
      const auth = await ctx.auth(req);
      // Field techs see only their own projects; managers and warehouse staff
      // (who issue/return gear and manage reservations) see all of them.
      const seesAll = auth.permissions.includes("projects.manage") || auth.permissions.includes("projects.reservation.manage");
      if (req.query.mine === "true" && auth.isOwner && auth.operationsShowAllProjects) {
        return visibleProjectNotes(await withoutHidden(auth, await service.listProjects({ status: req.query.status })), auth.permissions.includes("projects.note.view"));
      }
      if (req.query.mine === "true" || !seesAll) {
        return visibleProjectNotes(await service.listProjectsForUser(auth.userId), auth.permissions.includes("projects.note.view"));
      }
      return visibleProjectNotes(await withoutHidden(auth, await service.listProjects({ status: req.query.status })), auth.permissions.includes("projects.note.view"));
    }
  );
  app.get<{ Params: { id: string } }>("/api/projects/:id", async (req) => {
    const auth = await ctx.auth(req);
    return visibleProjectNote(await service.getProject(req.params.id), auth.permissions.includes("projects.note.view"));
  });
  app.post("/api/projects", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.manage");
    const body = projectSchema.parse(req.body);
    if (body.note !== undefined) requirePermission(auth, "projects.note.view");
    return service.createProject(body as Projects.CreateProjectInput);
  });
  app.post<{ Params: { id: string } }>("/api/projects/:id/duplicate", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.manage");
    return service.duplicateProject(req.params.id, duplicateProjectSchema.parse(req.body));
  });
  app.post<{ Params: { id: string } }>("/api/projects/:id/series", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.manage");
    return service.createProjectSeries(req.params.id, createProjectSeriesSchema.parse(req.body) as Projects.CreateProjectSeriesInput);
  });
  app.post<{ Params: { id: string } }>("/api/projects/:id/detach-from-series", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.manage");
    return service.detachProjectFromSeries(req.params.id);
  });
  app.get<{ Params: { id: string } }>("/api/project-series/:id", async (req) => {
    await ctx.auth(req);
    return service.getProjectSeries(req.params.id);
  });
  app.get<{ Params: { id: string } }>("/api/project-series/:id/projects", async (req) => {
    const auth = await ctx.auth(req);
    return withoutHidden(auth, await service.listProjectSeriesOccurrences(req.params.id));
  });
  app.patch<{ Params: { id: string } }>("/api/project-series/:id", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.manage");
    return service.updateProjectSeries(req.params.id, updateProjectSeriesSchema.parse(req.body) as Projects.UpdateProjectSeriesInput);
  });
  app.post<{ Params: { id: string }; Querystring: { through?: string } }>("/api/project-series/:id/generate", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.manage");
    const through = req.query.through ? z.string().datetime().parse(req.query.through) : undefined;
    return withoutHidden(auth, await service.generateProjectSeries(req.params.id, through));
  });
  app.post<{ Params: { id: string } }>("/api/project-series/:id/change-preview", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.manage");
    const body = z.object({
      sourceProjectId: z.string().uuid(),
      scope: z.enum(["this_and_future", "all"]),
      projectPatch: updateProjectSchema,
    }).parse(req.body);
    return service.previewProjectSeriesChange(req.params.id, body as Projects.PreviewProjectSeriesChangeInput);
  });
  app.post<{ Params: { id: string } }>("/api/project-series/:id/apply-change", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.manage");
    const body = z.object({
      changeSetId: z.string().uuid(),
      resolutions: z.record(z.enum(["keep_local", "use_series"])).optional(),
    }).parse(req.body);
    return service.applyProjectSeriesChange(req.params.id, body as Projects.ApplyProjectSeriesChangeInput);
  });
  app.patch<{ Params: { id: string } }>("/api/projects/:id/status", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.manage");
    const body = statusSchema.parse(req.body);
    if (body.status === "awaiting_payouts") throw BadRequest("Статус назначается автоматически после оплаты клиента и закрытия оборота");
    if (body.status === "completed") throw BadRequest("завершайте проект через проверку обязательств");
    return service.setStatus(req.params.id, body.status as Projects.ProjectStatus, auth.userId);
  });
  app.post<{ Params: { id: string } }>("/api/projects/:id/status/personnel-announcement", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.manage");
    return service.announceStatusToPersonnel(req.params.id, auth.userId);
  });
  app.patch<{ Params: { id: string } }>("/api/projects/:id/operation-stage", async (req) => {
    const auth = await ctx.auth(req);
    const body = operationStageSchema.parse(req.body);
    const current = await service.getProject(req.params.id);
    if (!current) return current;
    const currentIndex = PROJECT_CHECKLIST_GROUPS.indexOf(current.operationStage);
    const nextIndex = PROJECT_CHECKLIST_GROUPS.indexOf(body.stage as Projects.ProjectChecklistGroup);
    if (nextIndex < currentIndex) {
      if (current.warehouseTurnoverCompletedAt) {
        requirePermission(auth, "operations.stage.back.after.warehouse.turnover", "projects.timing.manage", "projects.manage");
      } else {
        requirePermission(auth, "operations.stage.back", "projects.timing.manage", "projects.manage");
      }
    } else {
      requirePermission(auth, "operations.view", "projects.timing.manage", "projects.manage");
    }
    return service.setOperationStage(req.params.id, body.stage as Projects.ProjectChecklistGroup, auth.userId);
  });
  app.post<{ Params: { id: string } }>("/api/projects/:id/warehouse-turnover/complete", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "warehouse.issue", "projects.manage", "projects.timing.manage");
    return service.completeWarehouseTurnover(req.params.id, auth.userId);
  });
  app.patch<{ Params: { id: string } }>("/api/projects/:id", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.manage");
    const body = updateProjectSchema.parse(req.body);
    if (body.note !== undefined) requirePermission(auth, "projects.note.view");
    return service.updateProject(req.params.id, body as Projects.UpdateProjectInput);
  });
  app.patch<{ Params: { id: string } }>("/api/projects/:id/finance-tracking", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.manage", "operations.finance.manage");
    const body = z.object({ financeTracked: z.boolean() }).parse(req.body);
    return service.updateProject(req.params.id, body);
  });

  // ── Reservations ──
  app.get<{ Params: { id: string } }>("/api/projects/:id/reservations", async (req) => {
    await ctx.auth(req);
    return service.listReservations(req.params.id);
  });
  app.get<{ Params: { id: string } }>("/api/projects/:id/kit-reservations", async req=>{await ctx.auth(req);return service.listKitReservations(req.params.id);});
  app.post<{ Params: { id: string } }>("/api/projects/:id/kit-reservations", async req=>{const auth=await ctx.auth(req);requirePermission(auth,"projects.reservation.manage");const body=kitReservationBodySchema.parse(req.body);return service.createKitReservation({...body,projectId:req.params.id});});
  app.patch<{ Params: { id: string } }>("/api/kit-reservations/:id", async req=>{const auth=await ctx.auth(req);requirePermission(auth,"projects.reservation.manage");return service.updateKitReservation(req.params.id,updateReservationSchema.parse(req.body));});
  app.delete<{ Params: { id: string } }>("/api/kit-reservations/:id", async req=>{const auth=await ctx.auth(req);requirePermission(auth,"projects.reservation.manage");await service.deleteKitReservation(req.params.id);return {ok:true};});
  app.get<{ Querystring: { modelId: string; startsAt: string; endsAt: string } }>("/api/reservations/overlap", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.reservation.manage", "warehouse.issue", "apex.view");
    const q = z.object({ modelId: z.string().uuid(), startsAt: z.string(), endsAt: z.string() }).parse(req.query);
    return service.findOverlapping(q.modelId, q.startsAt, q.endsAt);
  });
  app.post("/api/reservations/availability/query", async req => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.view", "projects.reservation.manage", "warehouse.issue", "apex.view");
    const model = z.object({ modelId: z.string().uuid(), qty: z.number().int().positive().optional() });
    const line = z.object({ mode: z.enum(["any", "all"]), qty: z.number().int().positive().optional(), mixAllowed: z.boolean().optional(), models: z.array(model).min(1).max(40) }).superRefine((value, ctx) => {
      if (value.mode === "any" && value.qty === undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Укажите количество" });
      if (new Set(value.models.map(entry => entry.modelId)).size !== value.models.length) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Модель повторяется" });
    });
    const body = z.object({ from: z.string().datetime({ offset: true }), to: z.string().datetime({ offset: true }), lines: z.array(line).min(1).max(40) }).parse(req.body);
    const duration = Date.parse(body.to) - Date.parse(body.from);
    if (duration <= 0 || duration > 366 * 86400_000) throw BadRequest("Период должен быть положительным и не превышать 366 дней");
    if (new Set(body.lines.flatMap(entry => entry.models.map(model => model.modelId))).size > 40) throw BadRequest("Не более 40 моделей");
    if (!loadStock) throw new Error("Availability stock loader is unavailable");
    const seesAll = auth.permissions.includes("projects.manage") || auth.permissions.includes("projects.reservation.manage");
    return queryAvailability(body, { availability: service.reservationAvailability, overlaps: service.findOverlapping, stock: loadStock, project: id => service.getAvailabilityProjectContext(id, auth.userId) }, seesAll);
  });
  app.get<{ Querystring: { modelId: string; startsAt: string; endsAt: string } }>("/api/reservations/availability", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.reservation.manage", "warehouse.issue", "apex.view");
    const q = z.object({ modelId: z.string().uuid(), startsAt: z.string(), endsAt: z.string() }).parse(req.query);
    return service.reservationAvailability(q.modelId, q.startsAt, q.endsAt);
  });
  app.post("/api/reservations/from-plan", async req => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.reservation.manage");
    return service.addPlanBooking(z.object({
      projectId: z.string().uuid(), modelId: z.string().uuid(), reservationId: z.string().uuid().nullable(),
      startsAt: z.string().datetime({ offset: true }), endsAt: z.string().datetime({ offset: true }),
      expectedTotal: z.number().int().nonnegative(), expectedQty: z.number().int().nonnegative(),
      add: z.number().int().positive(),
    }).strict().parse(req.body));
  });
  app.post("/api/reservations", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.reservation.manage");
    return service.createReservation(reservationSchema.parse(req.body) as Projects.CreateReservationInput);
  });
  app.patch<{ Params: { id: string } }>("/api/reservations/:id", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.reservation.manage");
    return service.updateReservation(req.params.id, updateReservationSchema.parse(req.body));
  });
  app.post<{ Params: { id: string } }>("/api/reservations/:id/resolve", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.reservation.manage");
    const { unitIds, expectedUnitIds } = resolveSchema.parse(req.body);
    return service.resolveReservation(req.params.id, unitIds, expectedUnitIds);
  });
  app.delete<{ Params: { id: string } }>("/api/reservations/:id", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.reservation.manage");
    await service.deleteReservation(req.params.id);
    return { ok: true };
  });

  // ── Timings + assignments ──
  app.get<{ Params: { id: string } }>("/api/projects/:id/timings", async (req) => {
    const auth = await ctx.auth(req);
    // Whoever can see the whole timing (or manage it) gets every block;
    // everyone else sees only the blocks they're personally on.
    const seesAll = auth.operationsShowAllProjects ||
      auth.permissions.includes("projects.timing.viewAll") || auth.permissions.includes("projects.timing.manage");
    return service.listTimings(req.params.id, seesAll ? undefined : { forUserId: auth.userId });
  });
  app.post("/api/timings", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.timing.manage");
    return service.addTiming(timingSchema.parse(req.body));
  });
  app.put<{ Params: { id: string } }>("/api/timings/:id/assignees", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.timing.manage");
    return service.setTimingAssignees(req.params.id, timingAssigneesSchema.parse(req.body).userIds);
  });
  app.put<{ Params: { id: string } }>("/api/timings/:id/roles", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.timing.manage");
    return service.setTimingRoles(req.params.id, timingRolesSchema.parse(req.body).roleIds);
  });
  app.patch<{ Params: { id: string } }>("/api/timings/:id", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.timing.manage");
    return service.updateTiming(req.params.id, updateTimingSchema.parse(req.body));
  });
  app.delete<{ Params: { id: string } }>("/api/timings/:id", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.timing.manage");
    await service.deleteTiming(req.params.id);
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>("/api/projects/:id/tasks", async (req) => {
    const auth = await ctx.auth(req);
    const seesAll =
      auth.permissions.includes("projects.timing.viewAll") ||
      auth.permissions.includes("projects.timing.manage") ||
      auth.permissions.includes("projects.manage");
    return service.listTasks(req.params.id, seesAll ? undefined : { forUserId: auth.userId });
  });
  app.post<{ Params: { id: string } }>("/api/projects/:id/tasks", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.timing.manage", "projects.manage");
    const raw = req.body && typeof req.body === "object" ? req.body : {};
    const body = taskSchema.parse({ ...raw, projectId: req.params.id });
    return service.createTask(body as Projects.CreateProjectTaskInput);
  });
  app.patch<{ Params: { id: string } }>("/api/project-tasks/:id", async (req) => {
    const auth = await ctx.auth(req);
    const body = updateTaskSchema.parse(req.body);
    if (body.status && Object.keys(body).length === 1) {
      requirePermission(auth, "operations.view", "projects.timing.manage", "projects.manage");
    } else {
      requirePermission(auth, "projects.timing.manage", "projects.manage");
    }
    return service.updateTask(req.params.id, body as Projects.UpdateProjectTaskInput);
  });
  app.delete<{ Params: { id: string } }>("/api/project-tasks/:id", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.timing.manage", "projects.manage");
    await service.deleteTask(req.params.id);
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>("/api/projects/:id/checklist", async (req) => {
    await ctx.auth(req);
    return service.listChecklist(req.params.id);
  });
  app.get<{ Params: { id: string } }>("/api/projects/:id/operation-events", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "operations.view", "projects.timing.viewAll", "projects.manage");
    return service.listOperationEvents(req.params.id);
  });
  app.get<{ Params: { id: string } }>("/api/projects/:id/operation-bulk-mark-events", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "operations.view", "projects.timing.viewAll", "projects.manage");
    return service.listOperationBulkMarkEvents(req.params.id);
  });
  app.get<{ Params: { id: string } }>("/api/projects/:id/operation-unit-marks", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "operations.view", "projects.timing.viewAll", "projects.manage");
    return service.listOperationUnitMarks(req.params.id);
  });
  app.put<{ Params: { id: string; reservationId: string } }>("/api/projects/:id/operation-quantity-marks/:reservationId", async req => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "operations.view", "projects.timing.manage", "projects.manage");
    const { id, reservationId } = z.object({ id: z.string().uuid(), reservationId: z.string().uuid() }).parse(req.params);
    const { qty } = z.object({ qty: z.number().int().nonnegative() }).parse(req.body);
    return service.setReservationPackedQuantity(id, reservationId, qty);
  });
  app.post<{ Params: { id: string } }>("/api/projects/:id/replace-issued-repair",async req=>{
    const auth=await ctx.auth(req);
    requirePermission(auth,"operations.view"); requirePermission(auth,"warehouse.issue");
    requirePermission(auth,"warehouse.unit.status"); requirePermission(auth,"projects.reservation.manage");
    const body=z.object({reservationId:z.string().uuid(),modelId:z.string().uuid(),oldUnitId:z.string().uuid(),newUnitId:z.string().uuid(),requestId:z.string().uuid(),expectedStage:z.enum(PROJECT_CHECKLIST_GROUPS as [string,...string[]]),expectedAssignedIds:z.array(z.string().uuid()).min(1),reason:z.string().trim().min(1).max(1000),confirmed:z.object({checked:z.boolean(),packed:z.boolean(),picked:z.boolean(),delivered:z.boolean(),mounted:z.boolean(),heldInReserve:z.boolean()})}).parse(req.body);
    return service.replaceIssuedRepair({...body,expectedStage:body.expectedStage as Projects.ProjectChecklistGroup,projectId:z.string().uuid().parse(req.params.id),actorId:auth.userId,seesAll:canSeeAllOperationsProjects(auth)});
  });
  app.post<{ Params: { id: string } }>("/api/projects/:id/reconcile-quantity-issue",async req=>{
    const auth=await ctx.auth(req);
    requirePermission(auth,"operations.view"); requirePermission(auth,"warehouse.issue"); requirePermission(auth,"operations.quantity_reconcile");
    const body=z.object({modelId:z.string().uuid(),warehouseId:z.string().uuid(),qty:z.number().int().positive(),expectedTotal:z.number().int().nonnegative(),expectedAvailable:z.number().int().nonnegative(),confirmedPhysicalQuantity:z.number().int().positive(),reason:z.string().trim().min(1).max(1000),requestId:z.string().uuid()}).parse(req.body);
    return service.reconcileAndIssueQuantity({...body,projectId:z.string().uuid().parse(req.params.id),actorId:auth.userId,seesAll:canSeeAllOperationsProjects(auth)});
  });
  app.put<{ Params: { id: string } }>("/api/projects/:id/operation-unit-marks", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "operations.view", "projects.timing.manage", "projects.manage");
    const body = operationUnitMarkSchema.parse(req.body);
    if (body.stage === "pickup" && body.status === "picked") requirePermission(auth, "warehouse.issue");
    return service.setOperationUnitMark({
      projectId: req.params.id,
      stage: body.stage as Projects.ProjectChecklistGroup,
      unitId: body.unitId,
      status: body.status as Projects.OperationUnitMarkStatus,
      actorId: auth.userId,
      note: body.note ?? null,
    }, {seesAll:canSeeAllOperationsProjects(auth)});
  });
  app.delete<{ Params: { id: string } }>("/api/projects/:id/operation-unit-marks", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "operations.view", "projects.timing.manage", "projects.manage");
    const body = operationUnitMarkSchema.parse(req.body);
    if (body.stage === "pickup" && body.status === "picked") requirePermission(auth, "warehouse.issue");
    await service.clearOperationUnitMark({
      actorId: auth.userId,
      projectId: req.params.id,
      stage: body.stage as Projects.ProjectChecklistGroup,
      unitId: body.unitId,
      status: body.status as Projects.OperationUnitMarkStatus,
    }, {seesAll:canSeeAllOperationsProjects(auth)});
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>("/api/projects/:id/operation-unit-marks/bulk", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "operations.view");
    requirePermission(auth, "operations.bulk_mark");
    const body = bulkOperationUnitMarkSchema.parse(req.body);
    return service.bulkOperationUnitMark({ projectId: req.params.id, ...body, stage: body.stage as "delivery" | "mount" | "dismantle", status: body.status as Projects.OperationUnitMarkStatus, actorId: auth.userId });
  });
  app.post<{ Params: { id: string } }>("/api/projects/:id/checklist", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.timing.manage", "projects.manage");
    const raw = req.body && typeof req.body === "object" ? req.body : {};
    const body = checklistSchema.parse({ ...raw, projectId: req.params.id });
    return service.createChecklistItem(body as Projects.CreateProjectChecklistItemInput);
  });
  app.patch<{ Params: { id: string } }>("/api/project-checklist/:id", async (req) => {
    const auth = await ctx.auth(req);
    const body = updateChecklistSchema.parse(req.body);
    if (body.done !== undefined && Object.keys(body).length === 1) {
      requirePermission(auth, "operations.view", "projects.timing.manage", "projects.manage");
    } else {
      requirePermission(auth, "projects.timing.manage", "projects.manage");
    }
    return service.updateChecklistItem(req.params.id, { ...body, actorId: auth.userId } as Projects.UpdateProjectChecklistItemInput);
  });
  app.delete<{ Params: { id: string } }>("/api/project-checklist/:id", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.timing.manage", "projects.manage");
    await service.deleteChecklistItem(req.params.id);
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>("/api/projects/:id/assignments", async (req) => {
    const auth = await ctx.auth(req);
    const rows = await service.listAssignments(req.params.id);
    const compensationPermissions = ["projects.assignment.manage", "finance.view", "finance.manage", "operations.payroll.view", "operations.payroll.manage"] as const;
    const canSeeCompensation = auth.isOwner || compensationPermissions.some(permission => auth.permissions.includes(permission));
    return canSeeCompensation ? rows : rows.map(row => ({ ...row, rateEUR: null, paidEUR: 0 }));
  });
  app.get<{ Params: { id: string } }>("/api/projects/:id/roles", async (req) => {
    await ctx.auth(req);
    return service.listProjectRoles(req.params.id);
  });
  app.post<{ Params: { id: string } }>("/api/projects/:id/roles", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.assignment.manage");
    const raw = req.body && typeof req.body === "object" ? req.body : {};
    const body = projectRoleSchema.parse({ ...raw, projectId: req.params.id });
    return service.createProjectRole(body as Projects.CreateProjectRoleInput);
  });
  app.patch<{ Params: { id: string } }>("/api/project-roles/:id", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.assignment.manage");
    return service.updateProjectRole(req.params.id, updateProjectRoleSchema.parse(req.body) as Projects.UpdateProjectRoleInput);
  });
  app.delete<{ Params: { id: string } }>("/api/project-roles/:id", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.assignment.manage");
    await service.deleteProjectRole(req.params.id);
    return { ok: true };
  });
  app.post("/api/assignments", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.assignment.manage");
    const body = assignmentSchema.parse(req.body);
    return service.addAssignment({ ...body, invitedByUserId: auth.userId } as Projects.AddAssignmentInput);
  });
  app.patch<{ Params: { id: string } }>("/api/assignments/:id", async (req) => {
    const auth = await ctx.auth(req);
    const body = z.object({ dressCodeEnabled: z.boolean().optional(), paidEUR: z.number().nonnegative().optional() }).parse(req.body);
    if (body.paidEUR !== undefined) throw BadRequest("Выплаты проводятся через финансовые транзакции с указанием счёта");
    else requirePermission(auth, "projects.assignment.manage");
    return service.updateAssignment(req.params.id, body);
  });
  app.delete<{ Params: { id: string } }>("/api/assignments/:id", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.assignment.manage");
    await service.removeAssignment(req.params.id);
    return { ok: true };
  });
  app.get<{ Params: { id: string } }>("/api/projects/:id/pings", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.assignment.manage", "projects.manage");
    return service.listPings(req.params.id);
  });
  app.post<{ Params: { id: string } }>("/api/projects/:id/pings", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.assignment.manage", "projects.manage");
    const body = pingSchema.parse(req.body);
    return service.createPing({ projectId: req.params.id, userId: body.userId, title: body.title ?? null, message: body.message ?? null, createdByUserId: auth.userId });
  });
  app.get<{ Params: { id: string } }>("/api/projects/:id/reminders", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.assignment.manage", "projects.manage");
    return service.listReminders(req.params.id);
  });
  app.post<{ Params: { id: string } }>("/api/projects/:id/reminders", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.assignment.manage", "projects.manage");
    const body = reminderSchema.parse(req.body);
    return service.createReminder({ ...body, projectId: req.params.id, createdByUserId: auth.userId } as Projects.CreateProjectReminderInput);
  });
  app.delete<{ Params: { id: string } }>("/api/project-reminders/:id", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.assignment.manage", "projects.manage");
    await service.deleteReminder(req.params.id);
    return { ok: true };
  });

  // ── Contractor equipment (subrent) ──
  app.get<{ Params: { id: string } }>("/api/projects/:id/contractor-items", async (req) => {
    const auth = await ctx.auth(req);
    return commercialItems(auth, await service.listContractorItems(req.params.id));
  });
  app.get<{ Params: { id: string } }>("/api/contractors/:id/items", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.reservation.manage", "finance.view");
    return commercialItems(auth, await service.listContractorItemsByContractor(req.params.id));
  });
  app.get("/api/contractor-items/open", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.reservation.manage", "finance.view", "apex.view");
    return commercialItems(auth, await service.listOpenContractorItems());
  });
  app.post("/api/contractor-items", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.reservation.manage");
    return service.addContractorItem(contractorItemSchema.parse(req.body) as Projects.AddContractorItemInput);
  });
  app.patch<{ Params: { id: string } }>("/api/contractor-items/:id", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.reservation.manage");
    return commercialItem(auth, await service.updateContractorItem(req.params.id, updateContractorItemSchema.parse(req.body)));
  });
  app.put("/api/contractor-items/booked", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.reservation.manage");
    const body = contractorBookedSchema.parse(req.body);
    return commercialItems(auth, await service.setContractorItemsBooked(body.projectId, body.contractorId, body.booked));
  });
  app.put<{ Params: { id: string } }>("/api/contractor-items/:id/received", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "operations.contractor_turnover.manage");
    return commercialItem(auth, await service.setContractorItemReceived(req.params.id, contractorReceiptSchema.parse(req.body).received));
  });
  app.post("/api/contractor-items/return-all", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "operations.contractor_turnover.manage");
    const body = contractorGroupSchema.parse(req.body);
    return commercialItems(auth, await service.returnContractorItems(body.projectId, body.contractorId));
  });
  app.put("/api/contractor-items/paid", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.manage");
    const body = contractorPaidSchema.parse(req.body);
    throw BadRequest(`Оплату подрядчику ${body.contractorId} проводите через финансовые транзакции с указанием счёта`);
  });
  app.delete<{ Params: { id: string } }>("/api/contractor-items/:id", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.reservation.manage");
    await service.removeContractorItem(req.params.id);
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>("/api/contractor-items/:id/return", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "operations.contractor_turnover.manage");
    return commercialItem(auth, await service.returnContractorItem(req.params.id));
  });
  app.get<{Params:{id:string}}>("/api/projects/:id/contractor-orders", async req => { const auth=await ctx.auth(req); requirePermission(auth,"projects.view","projects.reservation.manage","operations.contractor_turnover.view","operations.contractor_turnover.manage"); return commercialOrders(auth, await service.listContractorOrders(req.params.id)); });
  app.post("/api/contractor-orders", async req => { const auth=await ctx.auth(req); requirePermission(auth,"projects.reservation.manage"); return service.createContractorOrder(contractorOrderSchema.parse(req.body) as Projects.CreateContractorOrderInput); });
  app.patch<{Params:{id:string}}>("/api/contractor-orders/:id", async req => { const auth=await ctx.auth(req); requirePermission(auth,"projects.reservation.manage"); if ((!financeView(auth) || !auth.permissions.includes("finance.manage")) && (await service.siteConvertedContractorOrderIds([req.params.id])).length) throw Forbidden("Изменение принятого заказа с сайта требует доступа к финансам"); return commercialOrder(auth, await service.updateContractorOrder(req.params.id, updateContractorOrderSchema.parse(req.body) as Projects.UpdateContractorOrderInput)); });
  app.put<{Params:{id:string}}>("/api/contractor-orders/:id/site-booked", async req => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.reservation.manage");
    requirePermission(auth, "finance.view");
    requirePermission(auth, "finance.manage");
    const body = z.object({ booked: z.boolean() }).strict().parse(req.body);
    return commercialOrder(auth, await service.setSiteContractorOrderBooked(req.params.id, body.booked));
  });
  app.put<{Params:{orderId:string;lineId:string}}>("/api/contractor-orders/:orderId/lines/:lineId/received", async req => { const auth=await ctx.auth(req); requirePermission(auth,"operations.contractor_turnover.manage"); const body=contractorOrderLineStateSchema.parse(req.body); return commercialOrder(auth, await service.setContractorOrderLineReceived(req.params.orderId,req.params.lineId,body.active)); });
  app.post<{Params:{id:string}}>("/api/contractor-orders/:id/receipt/complete", async req => { const auth=await ctx.auth(req); requirePermission(auth,"operations.contractor_turnover.manage"); return commercialOrder(auth, await service.completeContractorOrderReceipt(req.params.id)); });
  app.put<{Params:{orderId:string;lineId:string}}>("/api/contractor-orders/:orderId/lines/:lineId/returned", async req => { const auth=await ctx.auth(req); requirePermission(auth,"operations.contractor_turnover.manage"); const body=contractorOrderLineStateSchema.parse(req.body); return commercialOrder(auth, await service.setContractorOrderLineReturned(req.params.orderId,req.params.lineId,body.active)); });
  app.post<{Params:{id:string}}>("/api/contractor-orders/:id/return/complete", async req => { const auth=await ctx.auth(req); requirePermission(auth,"operations.contractor_turnover.manage"); return commercialOrder(auth, await service.completeContractorOrderReturn(req.params.id)); });

  // ── Problems ──
  app.get<{ Querystring: { includeResolved?: string } }>("/api/projects-problems", async (req) => {
    await ctx.auth(req);
    return service.listProblems({ includeResolved: req.query.includeResolved === "true" });
  });
  app.post<{ Params: { id: string } }>("/api/projects-problems/:id/resolve", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "projects.reservation.manage");
    await service.resolveProblem(req.params.id);
    return { ok: true };
  });
}
