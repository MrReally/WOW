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

// The imported drawing may have its own origin. Translate it rigidly, including
// bends, rather than dragging individual cable ends across the room.
export function outletLayout(base: Node[], project: Node[], width: number, height: number) {
  const aliases = outletAliases(base, project);
  const unchanged = { aliases: new Map<string, string>(), dx: 0, dy: 0 };
  if (aliases.size < 2) return unchanged;
  const fixed = new Map(base.map(e => [e.id, e]));
  const anchors = project.filter(e => aliases.has(e.id));
  const offset = (axis: "x" | "y") => Math.round(100 * median(anchors.map(e =>
    fixed.get(aliases.get(e.id)!)![axis] - e[axis]))) / 100;
  const dx = offset("x"), dy = offset("y");
  const outside = project.some(e => e.kind !== "cable" && !fixed.has(e.id) && !aliases.has(e.id) &&
    (e.x + dx < 0 || e.y + dy < 0 || e.x + dx > width || e.y + dy > height));
  if (outside) return unchanged;
  return { aliases, dx, dy };
}

export function planLayout(plan: PlanDTO) {
  const { elements } = plan;
  if (!plan.baseVersion || elements.some(e => e.kind === "power" &&
    !(e.locked && e.floorId) && !(e.locked === false && !e.floorId))) {
    return { aliases: new Map<string, string>(), dx: 0, dy: 0 };
  }
  return outletLayout(elements.filter(e => e.locked && e.floorId),
    elements.filter(e => !e.locked), plan.stageW, plan.stageH);
}

export function outletView(plan: PlanDTO, layout = planLayout(plan)) {
  const { aliases, dx, dy } = layout;
  if (!aliases.size) return plan.elements;
  return plan.elements.filter(e => !aliases.has(e.id)).map(e => {
    if (e.locked) return e;
    if (e.kind !== "cable") return { ...e, x: e.x + dx, y: e.y + dy };
    return { ...e, fromId: e.fromId && (aliases.get(e.fromId) ?? e.fromId),
      toId: e.toId && (aliases.get(e.toId) ?? e.toId) };
  });
}
