import { describe, expect, it } from "vitest";
import { planFileSchema } from "../src/modules/plans/routes.js";

const fixture = { id: "A", kind: "fixture", layer: "light", x: 10.25, y: 40 };
const cable = { id: "C", kind: "cable", layer: "dmx", fromId: "A", toId: "B", x: 0, y: 0 };
const file = {
  format: "sever.plan.v1", name: "Test", stageW: 800, stageH: 600,
  elements: [cable, fixture, { ...fixture, id: "B" }],
};

describe("SEVER plan v1", () => {
  it("resolves forward references and accepts hundredths", () => {
    expect(planFileSchema.parse(file).elements[1]?.x).toBe(10.25);
  });
  it.each([
    { format: "sever.plan.v2" },
    { elements: [fixture, fixture] },
    { elements: [fixture, cable] },
    { elements: [{ ...fixture, x: 10.123 }] },
    { elements: [{ ...fixture, unitId: "external" }] },
    { elements: [{ ...fixture, attrs: { dmxAddress: 512, dmxChannels: 2 } }] },
  ])("rejects invalid plan %j", patch => {
    expect(planFileSchema.safeParse({ ...file, ...patch }).success).toBe(false);
  });
});
