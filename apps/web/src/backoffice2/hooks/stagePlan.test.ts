import { describe, expect, it } from "vitest";
import { planUnitCandidates, rotatedBy, unitCandidateLabel } from "./stagePlan.ts";

const unit = (id: string, over: Record<string, unknown> = {}) => ({ id, modelId: "m1", assetTag: `T-${id}`, currentProjectId: null, archivedAt: null, ...over }) as never;

describe("stage plan units", () => {
  it("offers units distributed by reservations before they are issued, plus units already on the project", () => {
    const result = planUnitCandidates(
      [{ isReserve: false, resolvedUnitIds: ["a", "b"] }, { isReserve: true, resolvedUnitIds: ["spare"] }],
      [unit("a"), unit("b", { currentProjectId: "p" }), unit("c", { currentProjectId: "p" }), unit("spare"), unit("other"), unit("x", { archivedAt: "2026-01-01" })],
      "p",
      [{ unitId: "b" }],
    );
    expect(result.map(item => [item.unit.id, item.source, item.placed])).toEqual([["a", "distributed", false], ["b", "on_project", true], ["c", "on_project", false], ["spare", "reserve", false]]);
    expect(unitCandidateLabel(result[1]!)).toBe("T-b · на проекте · уже на схеме");
    expect(unitCandidateLabel(result[0]!)).toBe("T-a · забронирована");
    expect(unitCandidateLabel(result[3]!)).toBe("T-spare · резерв проекта");
  });
  it("rotates in steps and keeps the angle in range", () => {
    expect(rotatedBy(0, 15)).toBe(15);
    expect(rotatedBy(170, 15)).toBe(-175);
    expect(rotatedBy(-15, 15)).toBe(0);
  });
});
