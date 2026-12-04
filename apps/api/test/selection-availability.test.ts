import { describe, expect, it } from "vitest";
import { selectionAvailability } from "../src/modules/projects/selectionAvailability.js";

describe("fixed selection availability", () => {
  const models = [{ modelId: "a", available: 2 }, { modelId: "b", available: 3 }];
  it("requires one model to cover the request when mixing is disabled", () => {
    expect(selectionAvailability("any", 4, false, models).ok).toBe(false);
    expect(selectionAvailability("any", 3, false, models)).toEqual({ ok: true, fits: ["b"], blocking: [] });
  });
  it("combines fixed model quantities when mixing is enabled", () => {
    expect(selectionAvailability("any", 5, true, models)).toEqual({ ok: true, fits: ["a", "b"], blocking: [] });
    expect(selectionAvailability("any", 6, true, models).ok).toBe(false);
  });
  it("checks each required model in a kit", () => {
    expect(selectionAvailability("all", 1, false, [{ modelId: "a", available: 2, required: 2 }, { modelId: "b", available: 3, required: 4 }])).toEqual({ ok: false, fits: ["a"], blocking: ["b"] });
  });
  it("rejects duplicate models and invalid quantities", () => {
    expect(() => selectionAvailability("any", 0, true, models)).toThrow();
    expect(() => selectionAvailability("any", 1, true, [models[0]!, models[0]!])).toThrow();
  });
});

it("keeps availability unknown when repair counts are unavailable", () => {
  expect(selectionAvailability("any", 4, true, [{ modelId: "a", available: 2 }, { modelId: "b", available: null }]).ok).toBeNull();
  expect(selectionAvailability("any", 2, true, [{ modelId: "a", available: 2 }, { modelId: "b", available: null }]).ok).toBe(true);
  expect(selectionAvailability("all", 1, false, [{ modelId: "a", available: null }, { modelId: "b", available: 0 }]).ok).toBe(false);
});
