import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { buildCatalog, checkFile, exportCatalog } from "./catalog.js";
import { BadRequest, Forbidden, NotFound } from "../../core/errors.js";
import { Plans, type Equipment } from "@sever/contracts";
import { PLAN_LAYERS } from "@sever/contracts";
import type { RouteContext } from "../../core/module.js";
import { env } from "../../env.js";
import { sendTelegramDocument } from "../../core/telegram.js";
import { requirePermission, verifyTelegramInitData } from "../../core/auth.js";

const layerEnum = z.enum(PLAN_LAYERS as [string, ...string[]]);
const kindEnum = z.enum(["fixture", "truss", "power", "audio", "label", "cable"]);
const attrsSchema = z.object({
  plotRole:z.enum(["architecture","rig","foh","source"]).optional(),
  uv:z.boolean().optional(),
  dmxMode: z.string().max(100).optional(),
  modelName: z.string().max(160).optional(),
  symbol: z.enum(["bar", "par", "spot", "wash", "wall", "table", "chair", "column", "zone", "waypoint", "window", "stairs"]).optional(),
  note: z.string().max(2000).optional(),
  dmxUniverse: z.number().int().min(1).max(64).optional(),
  dmxAddress: z.number().int().min(1).max(512).optional(),
  dmxChannels: z.number().int().min(1).max(512).optional(),
  powerW: z.number().nonnegative().max(1_000_000).optional(),
  requiredOutlets: z.number().int().min(1).max(1000).optional(),
  availableOutlets: z.number().int().min(1).max(1000).optional(),
  voltage: z.number().positive().max(100_000).optional(),
  maxPowerW: z.number().positive().max(10_000_000).optional(),
  circuit: z.string().max(120).optional(),
  cableLengthM: z.number().positive().max(100_000).optional(),
  cableQuantity: z.number().int().min(1).max(1000).optional(),
}).passthrough().superRefine((attrs, ctx) => {
  if (attrs.dmxAddress != null && attrs.dmxChannels != null && attrs.dmxAddress + attrs.dmxChannels - 1 > 512) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["dmxChannels"], message: "диапазон DMX выходит за адрес 512" });
  }
});

const createPlanSchema = z.object({
  projectId: z.string().uuid(),
  name: z.string().min(1),
  venueId: z.string().uuid().nullable().optional(),
  stageW: z.number().int().positive().optional(),
  stageH: z.number().int().positive().optional(),
});
const updatePlanSchema = z.object({
  name: z.string().min(1).optional(),
  venueId: z.string().uuid().nullable().optional(),
  stageW: z.number().int().positive().optional(),
  stageH: z.number().int().positive().optional(),
});
const addElementSchema = z.object({
  zoneId:z.string().optional(),
  planId: z.string().uuid(),
  layer: layerEnum,
  kind: kindEnum,
  label: z.string().default(""),
  x: z.number(),
  y: z.number(),
  rotation: z.number().optional(),
  w: z.number().nullable().optional(),
  h: z.number().nullable().optional(),
  fromId: z.string().uuid().nullable().optional(),
  toId: z.string().uuid().nullable().optional(),
  modelId: z.string().uuid().nullable().optional(),
  unitId: z.string().uuid().nullable().optional(),
  attrs: attrsSchema.nullable().optional(),
});
const localId = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const coordinate = z.number().min(0).max(9999999.99).multipleOf(0.01);
export const planFileSchema = z.object({
  format: z.literal("sever.plan.v1"),
  instructions: z.string().max(4000).optional(),
  name: z.string().trim().min(1).max(120),
  stageW: z.number().int().positive().max(9999999),
  stageH: z.number().int().positive().max(9999999),
  elements: z.array(addElementSchema.omit({ planId: true, unitId: true, zoneId:true }).extend({
    id: localId,
    fromId: localId.optional(),
    toId: localId.optional(),
    x: coordinate, y: coordinate,
    w: coordinate.optional(), h: coordinate.optional(),
    rotation: z.number().min(-99999.99).max(99999.99).multipleOf(0.01).optional(),
  }).strict()).min(1).max(1000),
}).strict().superRefine(({ elements }, ctx) => {
  const ids = new Set<string>();
  const nodes = new Set(elements.filter(e => e.kind !== "cable").map(e => e.id));
  elements.forEach((e, i) => {
    const issue = (message: string) => ctx.addIssue({ code: "custom", path: ["elements", i], message });
    if (ids.has(e.id)) issue("Повторяется id " + e.id);
    ids.add(e.id);
    if (e.kind === "cable" && (!nodes.has(e.fromId ?? "") || !nodes.has(e.toId ?? ""))) {
      issue("Не найдены точки подключения " + e.id);
    }
  });
});
const updateElementSchema = z.object({
  layer: layerEnum.optional(),
  label: z.string().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  rotation: z.number().optional(),
  w: z.number().nullable().optional(),
  h: z.number().nullable().optional(),
  fromId: z.string().uuid().nullable().optional(),
  toId: z.string().uuid().nullable().optional(),
  modelId: z.string().uuid().nullable().optional(),
  unitId: z.string().uuid().nullable().optional(),
  attrs: attrsSchema.nullable().optional(),
});
const moveSchema = z.object({
  items: z.array(z.object({ id: z.string().uuid(), x: z.number(), y: z.number(), rotation: z.number().optional() })),
});

export function registerPlansRoutes(app: FastifyInstance, ctx: RouteContext, service: Plans.PlansService,
  assigned: (projectId: string, userId: string) => Promise<boolean>,
  models: () => Promise<Equipment.EquipmentModelDTO[]>,
  projectVenue: (id:string)=>Promise<string|null> = async () => null,
  venueExists: (id:string)=>Promise<boolean> = async () => false,
  sources?:Plans.CatalogSources): void {
  const catalog=async(auth:Awaited<ReturnType<RouteContext["auth"]>>,projectId?:string)=>{
    if(!projectId) return buildCatalog(await models());
    requirePermission(auth,"projects.view","operations.view");
    const all=auth.permissions.includes("projects.manage") || auth.permissions.includes("projects.reservation.manage");
    const project=await sources?.project(projectId,all?undefined:auth.userId);
    if(!sources || !project) throw NotFound("project",projectId);
    return exportCatalog(await models(),sources,project);
  };
  const venueParams = z.object({venueId:z.string().uuid()});
  const version = z.number().int().positive();
  app.get("/api/projects/:projectId/venue-plan", async req => {
    requirePermission(await ctx.auth(req),"plans.manage");
    const {projectId} = z.object({projectId:z.string().uuid()}).parse(req.params);
    const venueId = await projectVenue(projectId);
    return {venueId, current: venueId ? (await service.venueHistory(venueId))[0] ?? null : null};
  });
  app.post("/api/plans/:id/zones",async req=>{
    requirePermission(await ctx.auth(req),"plans.manage");
    const {id}=z.object({id:z.string().uuid()}).parse(req.params);
    const size=z.number().int().positive().max(9999999);
    const fields={name:z.string().trim().min(1).max(120),stageW:size,stageH:size};
    const change=z.discriminatedUnion("action",[
      z.object({action:z.literal("add"),...fields}),
      z.object({action:z.literal("edit"),id:z.string(),...fields}),
      z.object({action:z.literal("delete"),id:z.string()})
    ]).parse(req.body);
    return service.changeZone(id,change);
  });
  app.post("/api/venues/:venueId/plans/:version/default",async req=>{
    requirePermission(await ctx.auth(req),"venues.manage");
    const {venueId,version}=venueParams.extend({version:z.coerce.number().int().positive()}).parse(req.params);
    await service.defaultVenue(venueId,version);
    return {ok:true};
  });
  app.post("/api/plans/venue-preview", async req => {
    requirePermission(await ctx.auth(req),"venues.manage");
    return Plans.venueCopy(planFileSchema.parse(req.body) as Plans.PlanFile);
  });
  app.get("/api/venues/:venueId/plans", async req => {
    requirePermission(await ctx.auth(req),"venues.view","venues.manage");
    return service.venueHistory(venueParams.parse(req.params).venueId);
  });
  app.post("/api/venues/:venueId/plans", async req => {
    requirePermission(await ctx.auth(req),"venues.manage");
    const {venueId} = venueParams.parse(req.params);
    if (!await venueExists(venueId)) throw BadRequest("Площадка не найдена");
    if(Array.isArray(req.body)){
      const files=z.array(planFileSchema).min(1).parse(req.body) as Plans.PlanFile[];
      return service.saveVenue(venueId,files[0]!,files.slice(1));
    }
    return service.saveVenue(venueId, planFileSchema.parse(req.body) as Plans.PlanFile);
  });
  app.delete("/api/venues/:venueId/plans/:version", async req => {
    requirePermission(await ctx.auth(req),"venues.manage");
    const p = venueParams.extend({version:z.coerce.number().int().positive()}).parse(req.params);
    await service.deleteVenueVersion(p.venueId,p.version);
    return {ok:true};
  });
  const canMount = async (auth: Awaited<ReturnType<RouteContext["auth"]>>, projectId: string) =>
    auth.permissions.includes("plans.manage") ||
    (auth.permissions.includes("operations.view") && await assigned(projectId, auth.userId));

  app.post("/api/projects/:projectId/plan/mounted", async req => {
    const auth = await ctx.auth(req);
    const { projectId } = z.object({ projectId: z.string().uuid() }).parse(req.params);
    if (!await canMount(auth, projectId)) throw Forbidden("Нужна роль монтажника на этом проекте");
    const { elementId, mounted } = z.object({ elementId: z.string().uuid(), mounted: z.boolean() }).strict().parse(req.body);
    return service.setMounted(projectId, elementId, mounted);
  });
  app.get<{ Params: { projectId: string } }>("/api/projects/:projectId/plans", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "plans.view", "plans.manage", "operations.view");
    return service.listPlans(req.params.projectId);
  });
  app.get<{ Params: { projectId: string } }>("/api/projects/:projectId/plan", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "plans.view", "plans.manage", "operations.view");
    const plan = await service.getCurrentPlan(req.params.projectId);
    return plan && { ...plan, canMount: await canMount(auth, req.params.projectId) };
  });
  app.get<{ Params: { id: string } }>("/api/plans/:id", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "plans.view", "plans.manage", "operations.view");
    return service.getPlan(req.params.id);
  });
  app.get<{ Params: { id: string } }>("/api/plans/:id/orphans", async (req) => {
    requirePermission(await ctx.auth(req), "plans.view", "plans.manage", "operations.view");
    return service.previewOrphanedConnections(req.params.id);
  });
  app.post<{ Params: { id: string } }>("/api/plans/:id/orphans/cleanup", async (req) => {
    requirePermission(await ctx.auth(req), "plans.manage");
    const body = z.object({ elementIds: z.array(z.string().uuid()).max(500) }).strict().parse(req.body);
    return service.cleanupOrphanedConnections(req.params.id, body.elementIds);
  });
  app.post("/api/plans/document", async req => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "plans.manage");
    const { initData, document } = z.object({
      initData: z.string().min(1).max(16384),
      document: z.union([
        z.object({kind:z.literal("template")}).strict(),
        z.object({kind:z.literal("catalog"),projectId:z.string().uuid().optional()}).strict(),
        venueParams.extend({kind:z.literal("venue"),version}).strict(),
        z.object({ kind: z.enum(["stage","venue"]), projectId: z.string().uuid(), planId: z.string().uuid(), zoneId:z.string().optional() }).strict(),
      ]),
    }).strict().parse(req.body);
    // A stale bearer session must never route a document to another Telegram account.
    const recipient = auth.telegramId;
    const token = env.auth.telegramBotToken;
    if (!token) throw BadRequest("Бот не настроен для отправки документов");
    const tg = verifyTelegramInitData(initData, token);
    const date = Number(new URLSearchParams(initData).get("auth_date"));
    if (!Number.isSafeInteger(date) || date <= 0 || date > Date.now()/1000 + 60 ||
        !recipient || !/^[1-9]\d*$/.test(recipient) || !tg || String(tg.id) !== recipient)
      throw Forbidden("Откройте SEVER заново из личного чата с ботом");
    let file: Plans.PlanFile | Plans.PlanCatalog;
    if(document.kind==="catalog"){
      file=await catalog(auth,document.projectId);
    } else if ("venueId" in document) {
      const saved = (await service.venueHistory(document.venueId)).find(v=>v.version===document.version);
      if (!saved) throw BadRequest("Версия не найдена");
      file = saved.file;
    } else if ("projectId" in document) {
      const snapshot = await service.getCurrentPlan(document.projectId);
      const current = snapshot && Plans.zoneView(snapshot,document.zoneId);
      if(document.zoneId && document.zoneId!==current?.zoneId) throw BadRequest("Зона не найдена");
      if (!current?.elements.length || current.id !== document.planId)
        throw BadRequest("Схема изменилась или пуста. Обновите страницу");
      if (document.kind === "venue" && !current.baseVersion) throw BadRequest("Нет закреплённой основы");
      file = document.kind === "venue" ? Plans.pinnedFloor(current) : Plans.portablePlan(current);
    } else {
      file = Plans.template;
    }
    const filename = document.kind + ".sever.json";
    const sent = await sendTelegramDocument(recipient, Buffer.from(Plans.serializeFile(file)), filename, undefined, "application/json");
    if (!sent) throw BadRequest("Не удалось отправить документ. Откройте личный чат с ботом и нажмите «Старт»");
    return { filename, ...("availabilityWindow" in file && {availabilityWindow:file.availabilityWindow}) };
  });
  app.get("/api/plans/catalog", async req => {
    const auth=await ctx.auth(req);
    requirePermission(auth,"plans.manage");
    const {projectId}=z.object({projectId:z.string().uuid().optional()}).parse(req.query);
    return catalog(auth,projectId);
  });
  app.post("/api/plans/preview", async req => {
    requirePermission(await ctx.auth(req), "plans.manage");
    const file = planFileSchema.parse(req.body) as Plans.PlanFile;
    return checkFile(file, buildCatalog(await models()));
  });
  app.post("/api/plans/import", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "plans.manage");
    const { projectId, file, zoneId, planId } = z.object({ projectId: z.string().uuid(), file: planFileSchema, zoneId:z.string().optional(),planId:z.string().uuid().optional() }).parse(req.body);
    const checked = checkFile(file as Plans.PlanFile, buildCatalog(await models()));
    if (checked.errors.length) throw BadRequest(checked.errors.join("; "));
    return service.createPlan({ projectId, ...file, zoneId, planId, venueId:await projectVenue(projectId) } as Plans.CreatePlanInput);
  });
  app.post("/api/plans", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "plans.manage");
    const input = createPlanSchema.parse(req.body);
    return service.createPlan({...input,venueId:await projectVenue(input.projectId) ?? input.venueId});
  });
  app.post<{ Params: { id: string } }>("/api/plans/:id/new-version", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "plans.manage");
    return service.newVersion(req.params.id);
  });
  app.post<{ Params: { id: string } }>("/api/plans/:id/set-current", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "plans.manage");
    return service.setCurrent(req.params.id);
  });
  app.patch<{ Params: { id: string } }>("/api/plans/:id", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "plans.manage");
    return service.updatePlan(req.params.id, updatePlanSchema.parse(req.body));
  });
  app.delete<{ Params: { id: string } }>("/api/plans/:id", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "plans.manage");
    await service.deletePlan(req.params.id);
    return { ok: true };
  });

  // Elements
  app.post("/api/plan-elements", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "plans.manage");
    return service.addElement(addElementSchema.parse(req.body) as Plans.AddElementInput);
  });
  app.patch<{ Params: { id: string } }>("/api/plan-elements/:id", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "plans.manage");
    return service.updateElement(req.params.id, updateElementSchema.parse(req.body) as Plans.UpdateElementInput);
  });
  app.delete<{ Params: { id: string } }>("/api/plan-elements/:id", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "plans.manage");
    await service.deleteElement(req.params.id);
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>("/api/plans/:id/move", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "plans.manage");
    await service.moveElements(req.params.id, moveSchema.parse(req.body).items);
    return { ok: true };
  });
}
