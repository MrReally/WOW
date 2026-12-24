import { Plans } from "@sever/contracts";
import { checkFile } from "../src/modules/plans/catalog.js";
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

it("checks the example chain and reports duplicate IDs and DMX collisions without rotating fixtures",()=>{
  const plan=planFileSchema.parse(Plans.template) as Plans.PlanFile;
  const fixtures=plan.elements.filter(e=>e.kind==="fixture");
  expect(fixtures.map(e=>e.rotation)).toEqual([0,180]);
  expect(plan.elements.filter(e=>e.kind==="cable" && e.layer==="dmx").map(e=>[e.fromId,e.toId]))
    .toEqual([["USB","J"],["J","F1"],["F1","F2"]]);
  fixtures[0]!.rotation=90;
  Object.assign(fixtures[1]!.attrs!,{fixtureId:101,dmxAddress:16});
  const result=checkFile(plan,{format:"sever.catalog.v1",models:[]});
  expect(result.warnings.join(" ")).toContain("пересечение DMX");
  expect(result.warnings.join(" ")).toContain("fixtureId");
  expect(fixtures[0]!.rotation).toBe(90);
});
