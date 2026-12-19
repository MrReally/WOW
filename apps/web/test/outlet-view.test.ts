import { describe, expect, it } from "vitest";
import { Plans } from "@sever/contracts";

// Reported Whiskerland coordinates and labels. Database ids and wiring are synthetic.
function sample() {
  const elements = ["3", "4"].flatMap((n, i) => [true, false].map(locked => ({
    id: (locked ? "base" : "P0") + n, locked, floorId: locked ? "base" + n : null,
    kind: "power", layer: "power", label: locked ? "0" + n : n,
    x: locked ? [1164.63, 1197.83][i] : [1034.82, 1068.97][i], y: locked ? 82 : 18.82,
    attrs: { availableOutlets: 1, voltage: 230, ...(locked ? { outletId: "base" + n, connector: "Schuko", note: "Постоянная розетка №" + n + ", 230 В." } : { fixed: true }) },
  })));
  return { stageW: 2000, stageH: 3200, version: 3, baseVersion: 1, elements } as unknown as Plans.PlanDTO;
}
function link(fromId: string, toId: string) {
  return { id: fromId + toId, kind: "cable", layer: "power", fromId, toId } as Plans.PlanElementDTO;
}

describe("stationary outlets", () => {
  it("resolves import ids to the floor before cables are inserted", () => {
    const plan = sample();
    const floor = Plans.pinnedFloor(plan).elements;
    const file = Plans.portablePlan({...plan, elements: plan.elements.filter(e => !e.locked)}).elements;
    expect([...Plans.outletAliases(floor, file)]).toEqual([["P03", "base3"], ["P04", "base4"]]);
    expect(Plans.outletAliases(floor, floor).size).toBe(0);
  });
  it("keeps every wire in both directions and does not mutate stored ids or export", () => {
    const plan = sample();
    plan.elements.push(link("P03","lamp"), link("lamp2","P03"), link("base4","lamp3"));
    const before = Plans.portablePlan(plan);
    const view = Plans.outletView(plan);
    expect(view.map(e => e.id)).toEqual(["base3","base4","P03lamp","lamp2P03","base4lamp3"]);
    expect(view.slice(2).map(e => [e.fromId,e.toId])).toEqual([["base3","lamp"],["lamp2","base3"],["base4","lamp3"]]);
    expect(Plans.portablePlan(plan)).toEqual(before);
  });
  it("translates the route rigidly and never mutates a saved vertex", () => {
    const plan = sample();
    const bend = { ...plan.elements[1]!, kind:"label" as const, id:"bend", attrs:{symbol:"waypoint"}, x:1040, y:50 };
    const lamp = { ...bend, kind:"fixture" as const, id:"lamp", x:1080, y:150 };
    plan.elements.push(bend, lamp, link("P03","bend"), link("bend","lamp"));
    const view = Plans.outletView(plan);
    const a = view.find(e=>e.id==="bend")!, b = view.find(e=>e.id==="lamp")!;
    expect(a.x).toBeCloseTo(1169.34,1);
    expect(a.y).toBeCloseTo(113.18);
    expect(b.x-a.x).toBeCloseTo(40);
    expect(b.y-a.y).toBeCloseTo(100);
    expect(bend.x).toBe(1040);
    lamp.x = plan.stageW;
    expect(Plans.outletView(plan)).toBe(plan.elements);
  });
  it("matches CEE only with the same connector and exclusive group", () => {
    const plan = sample();
    const floor = { ...plan.elements[0]!, id:"cee", floorId:"cee", label:"CEE 1 · G1", x:800,
      attrs:{ outletId:"cee", connector:"CEE", exclusiveGroup:"G1", availableOutlets:1 } };
    const project = { ...plan.elements[1]!, id:"source", label:"CEE1", x:670,
      attrs:{ fixed:true, exclusiveGroup:"G1" } };
    plan.elements.push(floor, project);
    expect(Plans.outletView(plan)).toHaveLength(3);
    project.attrs.exclusiveGroup = "G2";
    expect(Plans.outletView(plan).map(e => e.id)).toContain(project.id);
    project.attrs.exclusiveGroup = "G1";
    floor.attrs.connector = "Schuko";
    expect(Plans.outletView(plan).map(e => e.id)).toContain(project.id);
  });
  it("preserves separately connected outlets", () => {
    const plan = sample();
    plan.elements.push(link("P03","a"),link("b","base3"));
    expect(Plans.outletView(plan).map(e => e.id)).toContain("P03");
  });
  it("works with unrelated ids, numbers and coordinates", () => {
    const plan = sample();
    plan.elements.forEach((e,i) => {
      e.x += 500; e.y += 21; e.id = String(i);
      e.label = String(Number(e.label)+20);
      if (e.locked) e.attrs!.note = "Постоянная розетка №" + e.label + ", 230 В.";
    });
    expect(Plans.outletView(plan)).toHaveLength(2);
  });
  it("rejects a single match, conflicting geometry, metadata, provenance and ambiguous numbering", () => {
    for (const change of [
      (p: Plans.PlanDTO) => p.elements.pop(),
      (p: Plans.PlanDTO) => { p.elements[1]!.attrs!.fixed = false; },
      (p: Plans.PlanDTO) => { p.elements[1]!.attrs!.phase = "L2"; },
      (p: Plans.PlanDTO) => { p.elements[0]!.attrs!.outletId = "different"; },
      (p: Plans.PlanDTO) => p.elements[1]!.x += 5,
      (p: Plans.PlanDTO) => { p.elements[0]!.floorId = null; },
      (p: Plans.PlanDTO) => { p.elements[1]!.zoneId = "other"; },
      (p: Plans.PlanDTO) => { p.elements[1]!.attrs!.voltage = 380; },
      (p: Plans.PlanDTO) => { p.elements[1]!.attrs!.temporary = true; },
      (p: Plans.PlanDTO) => { p.elements[1]!.modelId = "strip"; },
      (p: Plans.PlanDTO) => { p.elements[1]!.attrs!.circuit = "B"; },
      (p: Plans.PlanDTO) => p.elements.push({...p.elements[0]!,id:"duplicate"}),
    ]) {
      const plan = sample();
      change(plan);
      expect(Plans.outletView(plan)).toBe(plan.elements);
    }
  });
});
