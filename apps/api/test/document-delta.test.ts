import { describe, expect, it } from "vitest";
import { documentDelta } from "../src/modules/operations/documentDelta.js";

const previous = { kind: "issue" as const, projectId: "p", unitIds: ["a", "b"], quantityLines: [{ modelId: "m", warehouseId: "w", qty: 3 }] };
describe("warehouse document version delta", () => {
  it("identifies additions, removals and signed counted changes", () => {
    expect(documentDelta(previous, { ...previous, unitIds: ["b", "c"], quantityLines: [{ modelId: "m", warehouseId: "w", qty: 5 }] })).toEqual({ addedUnitIds: ["c"], removedUnitIds: ["a"], quantities: [{ modelId: "m", warehouseId: "w", delta: 2 }] });
    expect(documentDelta(previous, { ...previous, quantityLines: [] }).quantities[0]!.delta).toBe(-3);
  });
  it("does not repeat unchanged movements", () => {
    expect(documentDelta(previous, previous)).toEqual({ addedUnitIds: [], removedUnitIds: [], quantities: [] });
  });
  it("refuses ambiguous identity and duplicate units", () => {
    expect(() => documentDelta(previous, { ...previous, projectId: "other" })).toThrow();
    expect(() => documentDelta(previous, { ...previous, unitIds: ["a", "a"] })).toThrow();
  });
});

it("refuses changes to the expected return set", () => {
  const oldReturn = { kind: "return" as const, projectId: "p", expectedUnitIds: ["a", "b"], returnedUnitIds: ["a"] };
  expect(() => documentDelta(oldReturn, { ...oldReturn, expectedUnitIds: ["a"] })).toThrow();
  expect(() => documentDelta(oldReturn, { ...oldReturn, returnedUnitIds: ["c"] })).toThrow();
});
