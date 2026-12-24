import {it,expect} from "vitest";
import type {Plans} from "@sever/contracts";
import {plotLayer,plotRole,uvPar} from "../src/features/plans/plotLayers.ts";

// Original symbols and labels, without project or inventory identifiers.
const sample=[{"id":"W01","layer":"light","kind":"label","label":"Задняя стена сцены","x":300,"y":22.58,"w":600,"h":45.16,"symbol":"wall"},
{"id":"W02","layer":"light","kind":"label","label":"Правая стена","x":585,"y":1000,"w":30,"h":1909.68,"symbol":"wall"},
{"id":"W03","layer":"light","kind":"label","label":"Задняя стена зала","x":300,"y":1977.42,"w":600,"h":45.16,"symbol":"wall"},
{"id":"W04","layer":"light","kind":"label","label":"Левая стена","x":15,"y":743.55,"w":30,"h":1396.77,"symbol":"wall"},
{"id":"W05","layer":"light","kind":"label","label":"Левая стена","x":15,"y":1803.23,"w":30,"h":303.23,"symbol":"wall"},
{"id":"STAGE","layer":"light","kind":"label","label":"STAGE","x":300,"y":293.55,"w":540,"h":496.77,"symbol":"zone"},
{"id":"CURT_STAGE_L","layer":"light","kind":"label","label":"Кулиса","x":64.29,"y":261.29,"w":23.57,"h":329.03,"symbol":"zone"},
{"id":"CURT_STAGE_R","layer":"light","kind":"label","label":"Кулиса","x":535.71,"y":261.29,"w":23.57,"h":329.03,"symbol":"zone"},
{"id":"CURT_L_1","layer":"light","kind":"label","label":"Кулиса / боковая зона подвеса","x":41.79,"y":743.55,"w":23.57,"h":293.55,"symbol":"zone"},
{"id":"CURT_R_1","layer":"light","kind":"label","label":"Кулиса / боковая зона подвеса","x":558.21,"y":743.55,"w":23.57,"h":293.55,"symbol":"zone"},
{"id":"CURT_L_2","layer":"light","kind":"label","label":"Кулиса / боковая зона подвеса","x":41.79,"y":1288.71,"w":23.57,"h":293.55,"symbol":"zone"},
{"id":"CURT_R_2","layer":"light","kind":"label","label":"Кулиса / боковая зона подвеса","x":558.21,"y":1288.71,"w":23.57,"h":293.55,"symbol":"zone"},
{"id":"COL_L","layer":"light","kind":"label","label":"Колонна","x":39.64,"y":1011.29,"w":62.14,"h":183.87,"symbol":"column"},
{"id":"COL_R","layer":"light","kind":"label","label":"Колонна","x":560.36,"y":1030.65,"w":62.14,"h":183.87,"symbol":"column"},
{"id":"AC","layer":"light","kind":"label","label":"AC","x":514.29,"y":1029.03,"w":30,"h":135.48,"symbol":"zone"},
{"id":"OPEN","layer":"light","kind":"label","label":"Open space","x":300,"y":1022.58,"w":450,"h":961.29,"symbol":"zone"},
{"id":"TIER_1","layer":"light","kind":"label","label":"Audience tier 1","x":300,"y":1577.42,"w":540,"h":148.39,"symbol":"stairs"},
{"id":"TIER_2","layer":"light","kind":"label","label":"Audience tier 2","x":300,"y":1725.81,"w":540,"h":148.39,"symbol":"stairs"},
{"id":"TIER_3","layer":"light","kind":"label","label":"Audience tier 3","x":300,"y":1877.42,"w":540,"h":154.84,"symbol":"stairs"},
{"id":"FOH","layer":"light","kind":"label","label":"LIGHT FOH","x":151.07,"y":1854.84,"w":207.86,"h":154.84,"symbol":"table"},
{"id":"DMX_USB","layer":"dmx","kind":"label","label":"DMX-USB / Universe 1","x":150,"y":1796.77,"symbol":"waypoint"},
{"id":"P01","layer":"light","kind":"fixture","label":"P01","x":105,"y":151.61,"symbol":"par","model":"LED PAR 18×10W RGBW"},
{"id":"P02","layer":"light","kind":"fixture","label":"P02","x":495,"y":151.61,"symbol":"par","model":"LED PAR 18×10W RGBW"},
{"id":"P03","layer":"light","kind":"fixture","label":"P03","x":64.29,"y":370.97,"rotation":90,"symbol":"par","model":"LED PAR 18×10W RGBWAUV"},
{"id":"P04","layer":"light","kind":"fixture","label":"P04","x":535.71,"y":370.97,"rotation":270,"symbol":"par","model":"LED PAR 18×10W RGBWAUV"},
{"id":"P05","layer":"light","kind":"fixture","label":"P05","x":64.29,"y":767.74,"rotation":90,"symbol":"par","model":"LED PAR 18×10W RGBWAUV"},
{"id":"P06","layer":"light","kind":"fixture","label":"P06","x":535.71,"y":767.74,"rotation":270,"symbol":"par","model":"LED PAR 18×10W RGBWAUV"},
{"id":"P07","layer":"light","kind":"fixture","label":"P07","x":64.29,"y":1277.42,"rotation":90,"symbol":"par","model":"LED PAR 18×10W RGBWAUV"},
{"id":"P08","layer":"light","kind":"fixture","label":"P08","x":535.71,"y":1277.42,"rotation":270,"symbol":"par","model":"LED PAR 18×10W RGBWAUV"},
{"id":"J01","layer":"dmx","kind":"label","label":"DMX join","x":64.29,"y":1570.97,"symbol":"waypoint"},
{"id":"J02","layer":"dmx","kind":"label","label":"DMX join","x":64.29,"y":1022.58,"symbol":"waypoint"},
{"id":"J03","layer":"dmx","kind":"label","label":"DMX join","x":535.71,"y":1022.58,"symbol":"waypoint"}];
const points=sample.map(({symbol,model,...point})=>({...point,attrs:{symbol,modelName:model}} as Plans.PlanElementDTO));
it("keeps the Alice floor, rig, FOH and DMX source visible without exposing bends",()=>{
  expect(points.filter(p=>plotLayer(p)==="other")).toHaveLength(0);
  expect(points.filter(p=>plotRole(p)==="rig")).toHaveLength(4);
  expect(points.filter(p=>plotRole(p)==="source")).toHaveLength(1);
  expect(points.filter(p=>plotRole(p)==="foh")).toHaveLength(1);
  expect(points.filter(p=>plotLayer(p)==="waypoint")).toHaveLength(3);
  expect(points.filter(uvPar)).toHaveLength(6);
  expect(points.filter(p=>p.kind==="fixture")).toHaveLength(8);
  expect(plotLayer({...points[0]!,attrs:{symbol:"table",plotRole:"source"}})).toBe("dmx");
});
