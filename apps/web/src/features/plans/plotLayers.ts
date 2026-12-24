import type { Plans } from "@sever/contracts";


type Element = Plans.PlanElementDTO;
const legacySymbols: Record<string, string> = {
  "стул": "chair", "стол": "table", "колонна": "column", "перегородка": "wall",
  "дальний торец": "wall", "окно": "window", "лестница": "stairs",
};

export function symbolFor(e: Element) {
  if (typeof e.attrs?.symbol === "string") return e.attrs.symbol;
  const title = e.label.toLowerCase().trim();
  if (e.kind === "label") {
    if (/точка трассы|waypoint/.test(title)) return "waypoint";
    if (/стена$/.test(title)) return "wall";
    return legacySymbols[title] ?? "zone";
  }
  if (/led bar/.test(title)) return "bar";
  if (/bee.eye/.test(title)) return "wash";
  if (/\bpar\b/.test(title)) return "par";
  if (/spot/.test(title)) return "spot";
  return "";
}


// Explicit roles win. Only recognize known legacy labels on the matching symbol.
export function plotRole(e: Element) {
  if(e.kind!=="label" && e.kind!=="truss") return;
  if(e.attrs?.plotRole) return e.attrs.plotRole;
  const name=e.label.trim();
  const symbol=symbolFor(e);
  if(e.kind==="truss" || (symbol==="zone" && /^кулиса.*подвес/iu.test(name))) return "rig";
  if(symbol==="waypoint" && /^dmx[- ]?(usb|out)(?:$|[ /])/i.test(name)) return "source";
  if(/^(?:light )?foh$/i.test(name) || (symbol==="zone" && /^(?:консоль|ноутбук(?: *\/ *контроллер)?|устройство) FOH$/iu.test(name))) return "foh";
  if(symbol==="zone" && /^(кулиса|AC|open space)$/iu.test(name)) return "architecture";
}

export function uvPar(e:Element){
  return symbolFor(e)==="par" && (typeof e.attrs?.uv==="boolean" ? e.attrs.uv :
    /uv\b|ультрафиолет/iu.test(String(e.attrs?.modelName??"")+" "+e.label));
}

export type PlotLayer = Plans.PlanLayer | "other" | "rig" | "foh";

export const plotFilters: { id: PlotLayer; label: string; layers: PlotLayer[] }[] = [
  { id: "light", label: "Свет", layers: ["light"] },
  { id: "dmx", label: "DMX", layers: ["dmx"] },
  { id: "sound", label: "Звук", layers: ["sound", "audio"] },
  { id: "power", label: "Питание", layers: ["power"] },
  { id: "rig", label: "Подвес", layers: ["rig"] },
  { id: "foh", label: "FOH", layers: ["foh"] },
  { id: "other", label: "Другое", layers: ["other"] },
];

export const defaultPlotLayers = () => new Set<PlotLayer>(["light", "dmx", "sound", "audio", "power", "rig", "foh"]);

export function togglePlotFilter(current: Set<PlotLayer>, layers: PlotLayer[]) {
  const next = new Set(current);
  const on = layers.every(layer => current.has(layer));
  for (const layer of layers) on ? next.delete(layer) : next.add(layer);
  return next;
}

const architecture = new Set(["wall", "column", "window", "stairs", "door", "entrance", "exit", "stage", "aisle"]);
const orientation = /^(?:стена|дверь|лестничный пролёт|основная сцена|главная сцена|main stage|stage|сцена|tech room|tech|backstage|б[эе]кстейдж|вход|выход|exit|entrance|проход|коридор|туалет|wc|reception|лестница|landing|ступени|танцпол|dancefloor|бар|bar)(?:$|\s|[_↑↓←→-])/iu;
// Legacy fair plans encode a seller's demand as a power node so the
// supply cable can end there. A real socket or distribution point wins.
export function sellerPlace(e: Element) {
  const a = e.attrs;
  if (e.kind !== "power" || !a || !positive(a.requiredOutlets) || e.modelId || e.unitId ||
      a.fixed || a.outletId || a.connector || a.modelName || a.symbol || a.powerType ||
      a.type || a.circuit || a.voltage || a.maxPowerW || a.availableOutlets ||
      a.socketCount || a.outletCount || a.cableLengthM) return;
  const match = /^(T\d+)_place([1-9]\d*)$/i.exec(e.label.trim());
  if (match) return { table: match[1]!, number: match[2]!, name: match[1] + " · место " + match[2] };
}

export function plotLayer(e: Element): PlotLayer | "base" | "waypoint" {
  const role=plotRole(e);
  if(role==="architecture") return "base";
  if(role==="rig" || role==="foh") return role;
  if(role==="source") return "dmx";
  if (sellerPlace(e)) return "other";
  if (e.kind !== "label") return e.kind === "power" ? "power" : e.layer;
  const symbol = symbolFor(e);
  if (symbol === "waypoint") return "waypoint";
  if (/^(?:стол(?:ы|ик)?|стул|декор|мебель|торгов|маркет|прилавок|витрина|барная стойка)/iu.test(e.label.trim())) return "other";
  if (architecture.has(symbol) || ((symbol === "zone" || symbol === "table") && orientation.test(e.label.trim()))) return "base";
  return "other";
}

export function isExtensionPoint(e: Element) {
  if (e.kind !== "power") return false;
  const marker = String(e.attrs?.symbol ?? e.attrs?.powerType ?? e.attrs?.type ?? "");
  return /^(?:E[-_ ]?\d+(?![\da-z])|удлинитель(?![а-яё])|extension\b)/iu.test(e.label.trim())
    || /^(?:extension|extension.?cord|power.?strip)$/i.test(marker);
}

export function extensionCode(e: Element) {
  const m = /^E[-_ ]?(\d+)(?![\da-z])/i.exec(e.label.trim());
  return m ? "E" + m[1] : e.label.trim();
}

// Imported wires may be drawn from either end. Orient chains by distance
// from fixed outlets, keeping ambiguous links separate.
export function powerConnections(target: Element, elements: Element[]) {
  const index = new Map(elements.map(e => [e.id, e]));
  const graph = new Map<string, string[]>();
  function connect(a: string, b: string) {
    const list = graph.get(a) ?? [];
    list.push(b);
    graph.set(a, list);
  }
  for (const e of elements) {
    if (e.kind !== "cable" || e.layer !== "power" || !e.fromId || !e.toId) continue;
    connect(e.fromId, e.toId);
    connect(e.toId, e.fromId);
  }
  function neighbors(start: Element) {
    const seen = new Set([start.id]);
    const queue = [start.id];
    const result: Element[] = [];
    for (const id of queue) {
      for (const next of graph.get(id) ?? []) {
        const point = index.get(next);
        if (!point || seen.has(next)) continue;
        seen.add(next);
        if (plotLayer(point) === "waypoint") queue.push(next);
        else result.push(point);
      }
    }
    return result;
  }
  const sources = elements.filter(e => e.kind === "power" && !sellerPlace(e) && !isExtensionPoint(e));
  const depth = new Map(sources.map(e => [e.id, 0]));
  for (const source of sources) {
    for (const next of neighbors(source)) {
      if (!isExtensionPoint(next) || depth.has(next.id)) continue;
      depth.set(next.id, depth.get(source.id)! + 1);
      sources.push(next);
    }
  }
  const upstream: Element[] = [], downstream: Element[] = [], unknown: Element[] = [];
  const level = depth.get(target.id);
  for (const point of neighbors(target)) {
    const other = depth.get(point.id);
    if (point.kind === "fixture" || point.kind === "audio" || sellerPlace(point)) downstream.push(point);
    else if (sellerPlace(target) && point.kind === "power") upstream.push(point);
    else if (other === undefined || level === undefined || level === other) unknown.push(point);
    else if (other < level) upstream.push(point);
    else downstream.push(point);
  }
  return { upstream, downstream, unknown };
}

export function positive(...values: unknown[]): number | undefined {
  for (const value of values) {
    if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) continue;
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) return n;
  }
}