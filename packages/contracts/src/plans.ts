import type { ID, ISODateTime } from "./common.js";

// Technical plans belong to a project, are versioned, and organize elements
// into layers. The Lightkey module (later) imports fixtures into a plan and
// links them to equipment units — this is the foundation it consumes.

// Devices live on the `light` / `sound` layers; dmx / power / audio are cable
// runs that connect them.
export type PlanLayer = "light" | "sound" | "dmx" | "power" | "audio";
export const PLAN_LAYERS: PlanLayer[] = ["light", "sound", "dmx", "power", "audio"];

// `cable` is an edge, not a point: DMX / power / audio runs are drawn as lines
// linking two devices (fromId → toId) rather than as standalone markers.
export type PlanElementKind = "fixture" | "truss" | "power" | "audio" | "label" | "cable";

/** All values are entered manually; totals in the UI are derived from them. */
export interface PlanElementAttrs extends Record<string, unknown> {
  plotRole?: "architecture"|"rig"|"foh"|"source";
  uv?: boolean;
  fixed?: boolean;
  temporary?: boolean;
  note?: string;
  dmxUniverse?: number;
  dmxAddress?: number;
  dmxChannels?: number;
  powerW?: number;
  requiredOutlets?: number;
  /** For a power source/distribution point. */
  availableOutlets?: number;
  voltage?: number;
  maxPowerW?: number;
  circuit?: string;
  /** Manual override when the selected cable model length is unsuitable. */
  cableLengthM?: number;
  cableQuantity?: number;
}

export interface Zone {
  id: string;
  name: string;
  stageW: number;
  stageH: number;
  baseVersion?: number | null;
}
export type ZoneChange = { action:"add"; name:string; stageW:number; stageH:number } |
  { action:"edit"; id:string; name:string; stageW:number; stageH:number } |
  { action:"delete"; id:string };

export function zonesOf(plan: PlanDTO): Zone[] {
  return plan.zones?.length ? plan.zones : [{id:"main",name:plan.name,stageW:plan.stageW,stageH:plan.stageH,baseVersion:plan.baseVersion}];
}
export function zoneView(plan:PlanDTO, id?:string): PlanDTO {
  const zones=zonesOf(plan);
  const zone=zones.find(z=>z.id===id) ?? zones[0]!;
  return {...plan,zoneId:zone.id,name:zone.name,stageW:zone.stageW,stageH:zone.stageH,baseVersion:zone.baseVersion,
    elements:plan.elements.filter(e=>(e.zoneId ?? "main")===zone.id)};
}
export interface PlanElementDTO {
  zoneId?: string;
  locked?: boolean;
  floorId?: string | null;
  mounted?: boolean;
  id: ID;
  planId: ID;
  layer: PlanLayer;
  kind: PlanElementKind;
  label: string;
  /** Position on the stage canvas (0..stageW / 0..stageH). For a cable this is
   *  the midpoint where the label sits; the line follows fromId/toId. */
  x: number;
  y: number;
  rotation: number;
  w: number | null;
  h: number | null;
  /** Cable endpoints — ids of other elements on this plan (null for points). */
  fromId: ID | null;
  toId: ID | null;
  /** Opaque equipment ids — what physical model/unit this represents. */
  modelId: ID | null;
  unitId: ID | null;
  attrs: PlanElementAttrs | null;
  createdAt: ISODateTime;
}

export interface PlanDTO {
  zones?: Zone[];
  zoneId?: string;
  baseVersion?: number | null;
  canMount?: boolean;
  id: ID;
  projectId: ID;
  venueId: ID | null;
  name: string;
  version: number;
  isCurrent: boolean;
  stageW: number;
  stageH: number;
  createdAt: ISODateTime;
  /** Present when fetching a single plan. */
  elements: PlanElementDTO[];
}

export interface PlanSummaryDTO {
  id: ID;
  projectId: ID;
  name: string;
  version: number;
  isCurrent: boolean;
  elementCount: number;
  createdAt: ISODateTime;
}

export interface CreatePlanInput {
  zoneId?: string;
  planId?: ID;
  elements?: PlanFile["elements"];
  projectId: ID;
  name: string;
  venueId?: ID | null;
  stageW?: number;
  stageH?: number;
}

export interface CatalogSources {
  project: import("./projects.js").ProjectsService["getProjectReadOnly"];
  capacity: import("./equipment.js").EquipmentService["planningCapacity"];
  availability: import("./projects.js").ProjectsService["catalogAvailability"];
}

export interface PlanCatalog {
  availabilityWindow?: {
    startsAt: ISODateTime|null; endsAt: ISODateTime|null; timeZone: string; asOf: ISODateTime;
    status: "forecast"|"missing_dates"|"historical"|"cancelled"|"invalid_dates";
  };
  format: "sever.catalog.v1";
  models: Array<{ modelId: ID; name: string; manufacturer: string | null;
    /** Minimum usable throughout the project, including its own reservations. */
    projectAvailableQuantity?: number;
    availabilityReason?: "unverified_handover";
    dmxModes: import("./equipment.js").DmxMode[]; dmxNote?: string }>;
}
export interface ImportCheck { errors: string[]; warnings: string[]; matched: number }

export interface PlanFile {
  format: "sever.plan.v1";
  name: string;
  stageW: number;
  stageH: number;
  instructions?: string;
  elements: Array<Omit<AddElementInput, "planId" | "unitId" | "zoneId"> & { id: string }>;
}

export interface AddElementInput {
  zoneId?: string;
  planId: ID;
  layer: PlanLayer;
  kind: PlanElementKind;
  label: string;
  x: number;
  y: number;
  rotation?: number;
  w?: number | null;
  h?: number | null;
  fromId?: ID | null;
  toId?: ID | null;
  modelId?: ID | null;
  unitId?: ID | null;
  attrs?: PlanElementAttrs | null;
}

export interface UpdateElementInput {
  layer?: PlanLayer;
  label?: string;
  x?: number;
  y?: number;
  rotation?: number;
  w?: number | null;
  h?: number | null;
  fromId?: ID | null;
  toId?: ID | null;
  modelId?: ID | null;
  unitId?: ID | null;
  attrs?: PlanElementAttrs | null;
}

export interface VenueVersion {
  extra?: PlanFile[];
  isDefault?: boolean;
  version: number;
  createdAt: string;
  file: PlanFile;
}

export interface PlansService {
  venueHistory(venueId: ID): Promise<VenueVersion[]>;
  changeZone(planId:ID, change:ZoneChange): Promise<PlanDTO>;
  defaultVenue(venueId:ID, version:number): Promise<void>;
  saveVenue(venueId: ID, file: PlanFile, extra?: PlanFile[]): Promise<VenueVersion>;
  deleteVenueVersion(venueId: ID, version: number): Promise<void>;
  setMounted(projectId: ID, elementId: ID, mounted: boolean): Promise<PlanElementDTO>;
  listPlans(projectId: ID): Promise<PlanSummaryDTO[]>;
  getPlan(id: ID): Promise<PlanDTO | null>;
  /** Owning project of a plan or of one plan element. */
  findProjectId(kind: "plan" | "element", id: ID): Promise<ID | null>;
  getCurrentPlan(projectId: ID): Promise<PlanDTO | null>;
  createPlan(input: CreatePlanInput): Promise<PlanDTO>;
  /** Copy the current plan, retaining model links but clearing physical unit assignments. */
  copyCurrentPlan(sourceProjectId: ID, projectId: ID): Promise<PlanDTO | null>;
  /** Snapshot the plan's elements into a new version and make it current. */
  newVersion(planId: ID): Promise<PlanDTO>;
  setCurrent(id: ID): Promise<PlanDTO>;
  updatePlan(id: ID, input: { name?: string; venueId?: ID | null; stageW?: number; stageH?: number }): Promise<PlanDTO>;
  deletePlan(id: ID): Promise<void>;
  previewOrphanedConnections(planId: ID): Promise<PlanOrphanDTO[]>;
  cleanupOrphanedConnections(planId: ID, elementIds: ID[]): Promise<{ removed: number }>;

  addElement(input: AddElementInput): Promise<PlanElementDTO>;
  updateElement(id: ID, input: UpdateElementInput): Promise<PlanElementDTO>;
  /** Bulk position save after dragging. */
  moveElements(planId: ID, items: { id: ID; x: number; y: number; rotation?: number }[]): Promise<void>;
  deleteElement(id: ID): Promise<void>;
}

export interface PlanOrphanDTO {
  elementId: ID;
  zoneId: string;
  label: string;
  fromId: ID | null;
  toId: ID | null;
  reason: string;
}

// Shared by browser downloads and private bot documents.
export const template: PlanFile = {
  format: "sever.plan.v1",
  instructions: "Верни только JSON по образцу. 1 единица = 1 см. Начало сверху слева, X вправо, Y вниз. stageW и stageH целые. x,y — центр, w,h — размеры, rotation — градусы по часовой стрелке. Луч при 0° направлен вправо (+X), 90° вниз (+Y), 180° влево, 270° вверх. Для света внутрь зала слева ставь 0°, справа 180°. attrs.uv — наличие UV у PAR. Для label используй attrs.plotRole: architecture (архитектура), rig (подвес, для постоянного укажи attrs.fixed=true, для временного attrs.temporary=true), foh (пульт), source (источник DMX). Промежуточная точка — symbol waypoint без роли. Пример DMX: USB → J → F1 → F2. До 2 знаков после запятой. Уникальный id из латиницы, цифр, _ и -. Виды kind: fixture, truss, audio, power, label, cable. Слои layer: light, sound, power, audio, dmx. Только cable имеет fromId и toId со ссылками на узлы, слой power, audio или dmx. DMX: universe 1–64, адреса 1–512. На элементе указывай modelId из каталога (UUID модели). id — отдельный уникальный ID объекта схемы. Не передавай unitId. Для выбранного режима скопируй название и число каналов из dmxModes. Пустой массив означает, что режимы не указаны. В attrs прибора укажи modelName (точное имя в каталоге для фото), fixtureId, dmxMode, dmxChannels, dmxUniverse, dmxAddress. Для геометрии используй label с w,h и attrs.symbol (wall, window, column, table, chair, stairs, zone), для поворотов кабеля — waypoint, для света — bar, par, spot, wash. Укажи dmxUniverse также в attrs кабелей. Не выдумывай неизвестные параметры. До 1000 элементов.",
  name: "Сцена 8 × 6 м",
  stageW: 800,
  stageH: 600,
  elements: [
    { id: "T1", kind: "truss", layer: "light", label: "Ферма", x: 400, y: 60, w: 600, h: 24, attrs:{plotRole:"rig"} },
    { id: "F1", modelId: null, kind: "fixture", layer: "light", label: "PAR 101", x: 200, y: 120, rotation: 0,
      attrs: { modelName: "PAR", symbol: "par", uv:false, fixtureId: 101, dmxMode: "Standard", z: 500, dmxUniverse: 1, dmxAddress: 1, dmxChannels: 16, powerW: 200, requiredOutlets: 1 } },
    { id: "P1", kind: "power", layer: "power", label: "Питание", x: 100, y: 300,
      attrs: { availableOutlets: 4, maxPowerW: 3500, voltage: 230 } },
    { id: "C1", kind: "cable", layer: "power", label: "Линия", x: 0, y: 0, fromId: "P1", toId: "F1", attrs: { cableLengthM: 5 } },
    {id:"F2",kind:"fixture",layer:"light",label:"PAR UV",x:600,y:120,rotation:180,
      attrs:{symbol:"par",uv:true,fixtureId:102,dmxMode:"Standard",dmxUniverse:1,dmxAddress:17,dmxChannels:16}},
    {id:"FOH",kind:"label",layer:"light",label:"FOH",x:400,y:500,w:220,h:120,attrs:{symbol:"table",plotRole:"foh"}},
    {id:"USB",kind:"label",layer:"dmx",label:"DMX-USB",x:320,y:460,attrs:{symbol:"waypoint",plotRole:"source",dmxUniverse:1}},
    {id:"J",kind:"label",layer:"dmx",label:"",x:200,y:460,attrs:{symbol:"waypoint"}},
    {id:"D1",kind:"cable",layer:"dmx",label:"DMX",x:0,y:0,fromId:"USB",toId:"J",attrs:{dmxUniverse:1,cableLengthM:2}},
    {id:"D2",kind:"cable",layer:"dmx",label:"DMX",x:0,y:0,fromId:"J",toId:"F1",attrs:{dmxUniverse:1,cableLengthM:5}},
    {id:"D3",kind:"cable",layer:"dmx",label:"DMX",x:0,y:0,fromId:"F1",toId:"F2",attrs:{dmxUniverse:1,cableLengthM:5}},
  ],
};

export function pinnedFloor(plan: PlanDTO): PlanFile {
  return portablePlan({...plan,elements:plan.elements.filter(e=>e.locked)});
}

export function portablePlan({ name, stageW, stageH, elements }: PlanDTO): PlanFile {
  // Keep v1 compatible: use the floor's original local ids, including in cable references.
  const ids = new Map(elements.map(e=>[e.id,e.locked && e.floorId || e.id]));
  const local = (id:string) => ids.get(id) ?? id;
  return {
    format: "sever.plan.v1", name, stageW, stageH,
    elements: elements.map(({ id, modelId, label, kind, layer, x, y, rotation, w, h, fromId, toId, attrs }) => ({
      id:local(id), label, kind, layer, x, y, rotation, attrs, ...(modelId && {modelId}),
      ...(w != null && { w }), ...(h != null && { h }),
      ...(fromId && { fromId:local(fromId) }), ...(toId && { toId:local(toId) }),
    })),
  };
}

export function serializeFile(file: PlanFile | PlanCatalog) {
  return JSON.stringify(file, null, file.format === "sever.catalog.v1" ? 0 : 2);
}

export type DocumentRequest = { kind: "venue"; venueId: ID; version: number } | { kind:"catalog"; projectId?:ID } | { kind:"template" } | { kind: "stage" | "venue"; projectId: ID; planId: ID; zoneId?:string };

// Older files encode architecture as labels and route bends as named labels.
export function venueCopy(file: PlanFile): PlanFile {
  const elements = file.elements.filter(e => {
    if (e.attrs?.plotRole==="foh" || e.attrs?.plotRole==="source") return false;
    if (e.modelId || e.attrs?.modelName || e.attrs?.temporary || e.attrs?.symbol === "waypoint") return false;
    // Legacy drawings use furniture symbols for built-in counters.
    if (e.kind === "label" && e.attrs?.symbol === "table" && /^(бар|bar)$/i.test(e.label.trim())) return true;
    if (e.kind === "truss" || e.attrs?.plotRole==="rig") {
      return (e.kind==="truss" || e.kind==="label") &&
        (e.attrs?.plotRole==="architecture" || e.attrs?.fixed===true ||
         /^(подвесная балка|постоянная ферма)$/iu.test(e.label.trim()));
    }
    if (e.kind === "power") return !/удлинитель|разветвитель|дистрибьютор|power strip/i.test(e.label);
    return e.kind === "label" && !/точка трассы|waypoint|консоль FOH|ноутбук|устройство FOH|dmx out|проектор|микшер|пульт|кабель-канал|^(?:light )?FOH$/i.test(e.label) &&
      !["bar","par","spot","wash","table","chair"].includes(String(e.attrs?.symbol)) &&
      !/^(стол|стул)$/i.test(e.label.trim());
  }).map(({fromId, toId, ...node}) => node);
  return {format:file.format, name:file.name, stageW:file.stageW, stageH:file.stageH, elements: JSON.parse(JSON.stringify(elements))};
}
