import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Plans } from "@sever/contracts";
import { StageCanvas } from "../src/features/plans/StageCanvas.tsx";
import { calculatePower } from "../src/features/plans/planUtils.ts";
import { plotLayer, powerConnections, type PlotLayer } from "../src/features/plans/plotLayers.ts";

const place = { id:"place", label:"T43_place1", kind:"power", layer:"power", x:100, y:80,
  rotation:0, attrs:{ requiredOutlets:1 } } as Plans.PlanElementDTO;
const table = { ...place, kind:"label" as const, id:"table", label:"T43", y:100, w:60, h:80,
  attrs:{ symbol:"table", sellerPlaces:2, zone:"Fair" } };
const strip = { ...place, id:"strip", label:"E42", x:50, attrs:{ availableOutlets:3, cableLengthM:5 } };
const socket = { ...place, id:"socket", label:"09", x:10, attrs:{ availableOutlets:1, fixed:true } };
const wire = (fromId:string, toId:string) => ({ ...place, id:fromId+"-"+toId,
  kind:"cable" as const, fromId, toId, attrs:{}, label:"" });
const elements = [table, place, strip, socket, wire("socket","strip"), wire("strip","place")];
const plan = { elements, stageW:200, stageH:200 } as Plans.PlanDTO;

describe("imported seller positions", () => {
  it("keeps demand downstream of the strip without changing the cable records", () => {
    const before = structuredClone(elements);
    expect(powerConnections(strip,elements)).toEqual({upstream:[socket],downstream:[place],unknown:[]});
    expect(powerConnections(place,elements).upstream).toEqual([strip]);
    const summary = calculatePower(elements,[]);
    expect(summary.requiredOutlets).toBe(1);
    expect(summary.sourceBreakdown.map(s=>s.sourceId)).toEqual(["strip","socket"]);
    expect(elements).toEqual(before);
  });
  it("preserves real sockets even when named after a table", () => {
    for (const attrs of [{}, {fixed:true}, {availableOutlets:1}, {connector:"Schuko"}, {outletId:"socket"}]) {
      expect(plotLayer({...place,attrs})).toBe("power");
      if (Object.keys(attrs).length) expect(plotLayer({...place,attrs:{requiredOutlets:1,...attrs}})).toBe("power");
    }
    expect(plotLayer({...place,label:"T43_supply"})).toBe("power");
  });
  it.each([false,true])("filters markers independently of supply lines, edit=%s", editable => {
    function canvas(...layers:PlotLayer[]) {
      return <StageCanvas plan={plan} elements={elements} editable={editable} visible={new Set(layers)}
        selectedId={null} models={[]} onSelect={()=>{}} onDrag={()=>{}} onDrop={()=>{}}/>;
    }
    const {container, rerender} = render(canvas("light"));
    const ids = () => Array.from(container.querySelectorAll("[data-plot-id]"), el=>el.getAttribute("data-plot-id")).sort();
    expect(ids()).toEqual([]);
    rerender(canvas("power"));
    expect(ids()).toEqual(["socket","socket-strip","strip","strip-place"]);
    const lines = () => container.querySelector('[data-plot-id="strip-place"]')?.innerHTML;
    const before = lines();
    rerender(canvas("other"));
    expect(ids()).toEqual(["place","table"]);
    expect(container.querySelector('[data-plot-id="place"] path')).toBeNull();
    rerender(canvas("other","power"));
    expect(ids()).toEqual(elements.map(e=>e.id).sort());
    expect(lines()).toBe(before);
  });
});
