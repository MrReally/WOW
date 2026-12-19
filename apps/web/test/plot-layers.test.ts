import { describe, expect, it } from "vitest";
import type { Plans } from "@sever/contracts";
import { defaultPlotLayers, isExtensionPoint, plotLayer, powerConnections } from "../src/features/plans/plotLayers.ts";

function point(label: string, kind: Plans.PlanElementDTO["kind"] = "power") {
  return { id: label, label, kind, locked: true, layer: "power" } as Plans.PlanElementDTO;
}

describe("imported plot", () => {
  it("separates locked furniture from the floor and power", () => {
    expect(defaultPlotLayers().has("other")).toBe(false);
    for (const label of ["Стол", "Мебель", "Декор", "Торговое место", "Стул"]) {
      expect(plotLayer(point(label, "label"))).toBe("other");
    }
    for (const label of ["Стена", "Сцена", "Проход 2"]) {
      expect(plotLayer(point(label, "label"))).toBe("base");
    }
  });

  it("follows reversed wires through route points and stops at the adjacent strip", () => {
    const source = point("16А"), strip = point("Удлинитель 1"), next = point("E02");
    const bend = point("Точка трассы", "label"), lamp = point("PAR", "fixture");
    const wire = (fromId: string, toId: string) => ({ ...point(fromId + toId, "cable"), fromId, toId });
    expect(isExtensionPoint(strip)).toBe(true);
    const elements = [source, strip, next, bend, lamp, wire(strip.id, bend.id), wire(source.id, bend.id),
      wire(next.id, strip.id), wire(lamp.id, next.id)];
    expect(powerConnections(strip, elements)).toEqual({ upstream: [source], downstream: [next], unknown: [] });
    expect(powerConnections(next, elements.slice(1))).toEqual({ upstream: [], downstream: [lamp], unknown: [strip] });
  });
});
