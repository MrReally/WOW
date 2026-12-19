import { expect, it, vi } from "vitest";
import { createPlansService } from "../src/modules/plans/service.js";
import { one, query } from "../src/core/db.js";

vi.mock("../src/core/db.js", () => ({
  tx: (run: (client: unknown) => unknown) => run({}),
  one: vi.fn(),
  query: vi.fn(),
}));

it("imports both directions of power cables against the inserted pinned ids", async () => {
  const base = [3,4].map(n => ({
    id: "floor" + n, kind: "power" as const, layer: "power" as const, label: "0" + n,
    x: n === 3 ? 1164.63 : 1197.83, y: 82,
    attrs: { availableOutlets: 1, voltage:230, outletId:"floor"+n, connector:"Schuko", note: "Постоянная розетка №" + n + ", 230 В." },
  }));
  const inserted: unknown[][] = [];
  vi.mocked(one).mockImplementation(async (_db, sql, values = []) => {
    if (sql.includes("is_current")) {
      if (sql.includes("INSERT INTO plans.plans")) return { id:"plan", stage_w:1500, stage_h:500, created_at:new Date() };
      return null;
    }
    if (sql.includes("venue_versions")) return { version:1, file:{ name:"floor", stageW:1500, stageH:500, elements:base } };
    if (sql.includes("INSERT INTO plans.elements")) {
      inserted.push(values);
      return { id:"saved" + inserted.length, created_at:new Date() };
    }
    throw Error(sql);
  });
  vi.mocked(query).mockImplementation(async (_db, sql) =>
    sql.includes("id=ANY") ? [{id:"saved1",kind:"power"},{id:"saved2",kind:"power"}] : []);
  await createPlansService({} as Parameters<typeof createPlansService>[0]).createPlan({
    projectId:"project", venueId:"venue", name:"plot",
    elements:[
      { id:"wire", kind:"cable", layer:"power", label:"wire", fromId:"P04", toId:"P03", x:0, y:0 },
      ...base.map((e,i) => ({...e,id:"P0"+(i+3), label:String(i+3), x:i ? 1068.97 : 1034.82, y:18.82, attrs:{availableOutlets:1, fixed:true, voltage:230}})),
    ],
  });
  expect(inserted).toHaveLength(3);
  expect(inserted[2]?.slice(9,11)).toEqual(["saved2","saved1"]);
});
