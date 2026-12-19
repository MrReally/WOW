import type { PlanFile, PlanDTO } from "./plans.js";

type Node = PlanFile["elements"][number] & { unitId?: string | null; zoneId?: string; floorId?: string | null };
type Pair = { source: Node; floor: Node };

function key(e: Node) {
  if (e.kind !== "power") return;
  const m = /^(CEE\s*)?0*([1-9]\d*)(?:\s*·\s*(L[123]|G\d+))?$/i.exec(e.label.trim());
  if (m) return (m[1] ? "CEE" : "Schuko") + m[2];
}

function compatible({ source, floor }: Pair) {
  const a = source.attrs, b = floor.attrs;
  if (!a || !b || a.fixed !== true || b.outletId !== (floor.floorId ?? floor.id) ||
      b.fixed === false || source.id === floor.id || (source.rotation ?? 0) !== (floor.rotation ?? 0) ||
      (source.w ?? null) !== (floor.w ?? null) || (source.h ?? null) !== (floor.h ?? null)) return false;
  if ([source, floor].some(e => e.layer !== "power" || e.modelId || e.unitId ||
      e.attrs?.modelName || e.attrs?.temporary || e.fromId || e.toId)) return false;
  const cee = key(source)?.startsWith("CEE");
  if (b.connector !== (cee ? "CEE" : "Schuko") || b.availableOutlets !== 1 ||
      a.phase !== b.phase || a.exclusiveGroup !== b.exclusiveGroup) return false;
  if (cee ? !a.exclusiveGroup : a.availableOutlets !== 1 || !a.voltage || a.voltage !== b.voltage) return false;
  // Reject conflicting or additional project metadata instead of dropping it.
  return Object.entries(a).every(([k, v]) => k === "fixed" || v == null || v === "" || v === b[k]);
}

function median(values: number[]) {
  const sorted = values.sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)]! + sorted[Math.floor(sorted.length / 2)]!) / 2;
}

/** Both lists must describe the same zone. Use the common translation between
 * drawings, never the outlet number alone. Keep uncertain records separate. */
export function outletAliases(base: Node[], project: Node[]) {
  const aliases = new Map<string, string>();
  if (new Set([...base, ...project].map(e => e.zoneId ?? "main")).size > 1) return aliases;
  const pairs: Pair[] = [];
  const used = new Set(base.map(e => e.id));
  const incoming = project.filter(e => !used.has(e.id));
  for (const source of incoming) {
    const n = key(source);
    if (!n) continue;
    const matches = base.filter(e => key(e) === n);
    if (matches.length !== 1 || incoming.filter(e => key(e) === n).length !== 1) continue;
    const pair = { source, floor: matches[0]! };
    if (compatible(pair)) pairs.push(pair);
  }
  if (pairs.length < 2) return aliases;
  const dx = median(pairs.map(p => p.floor.x - p.source.x));
  const dy = median(pairs.map(p => p.floor.y - p.source.y));
  // Bound rounding error to 4 drawing units and a small fraction of the
  // nearest outlet spacing. With only two anchors use a stricter tolerance.
  const aligned = pairs.filter(({ source, floor }) => {
    const spacing = Math.min(...base.filter(e => e !== floor && key(e))
      .map(e => Math.hypot(e.x - floor.x, e.y - floor.y)));
    return Math.hypot(floor.x - source.x - dx, floor.y - source.y - dy)
      <= Math.min(4, spacing * (pairs.length === 2 ? 0.015 : 0.15));
  });
  if (aligned.length < 2 || aligned.length <= pairs.length / 2) return aliases;
  const endpoints = new Set(project.flatMap(e => [e.fromId, e.toId]));
  for (const { source, floor } of aligned) {
    // Two wired nodes may represent distinct circuits. Never join them.
    if (endpoints.has(floor.id) && endpoints.has(source.id)) continue;
    aliases.set(source.id, floor.id);
  }
  return aliases;
}

export function outletView(plan: PlanDTO) {
  const { elements } = plan;
  if (!plan.baseVersion) return elements;
  if (elements.some(e => e.kind === "power" && !(e.locked && e.floorId) && !(e.locked === false && !e.floorId))) return elements;
  const base = elements.filter(e => e.locked && e.floorId);
  const project = elements.filter(e => e.kind === "cable" || (e.locked === false && !e.floorId));
  const aliases = outletAliases(base, project);
  if (!aliases.size) return elements;
  return elements.filter(e => !aliases.has(e.id)).map(e => e.kind !== "cable" ? e : {
    ...e, fromId: e.fromId && (aliases.get(e.fromId) ?? e.fromId),
    toId: e.toId && (aliases.get(e.toId) ?? e.toId),
  });
}
