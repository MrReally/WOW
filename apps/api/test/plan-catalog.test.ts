import {describe,expect,it} from "vitest";
import type {Equipment,Plans} from "@sever/contracts";
import {modeListSchema} from "../src/modules/equipment/routes.js";
import {planFileSchema} from "../src/modules/plans/routes.js";
import {buildCatalog,checkFile} from "../src/modules/plans/catalog.js";

const pair={name:"Standard",channels:16};
const id="00000000-0000-4000-8000-000000000001";
const second="00000000-0000-4000-8000-000000000002";
const model:Equipment.EquipmentModelDTO={id,typeId:"type",trackingMode:"serial",unitCostEUR:1,requiredComponentModelIds:[],createdAt:"2026-01-01",name:"K10",manufacturer:"Clay Paky",imageUrl:"secret",dailyPriceEUR:5,
  attrs:{dmxModes:[pair],dmxChannels:"3/7",unknown:"private"}};
const catalog=buildCatalog([model]);
function plan(extra:Partial<Plans.PlanFile["elements"][number]>={}):Plans.PlanFile{
  return {format:"sever.plan.v1",name:"test",stageW:400,stageH:300,elements:[
    {id:"F",kind:"fixture",layer:"light",x:30,y:30,label:"K10",...extra}]};
}
describe("plan catalogue",()=>{
  it("exports only active models and explicit pairs",()=>{
    expect(catalog.models).toEqual([{modelId:id,name:"K10",manufacturer:"Clay Paky",dmxModes:[pair]}]);
    expect(buildCatalog([{...model,archivedAt:"yesterday"}]).models).toEqual([]);
    for(const dmxChannels of [16,"3/7"]) expect(buildCatalog([{...model,attrs:{dmxChannels}}]).models[0])
      .toMatchObject({dmxModes:[],dmxNote:"Режимы не указаны"});
    expect(buildCatalog([{...model,attrs:null}]).models[0]).not.toHaveProperty("dmxNote");
  });
  it("checks names and channel bounds",()=>{
    expect(modeListSchema.parse([pair,{name:"Full",channels:512}])).toHaveLength(2);
    for(const row of [{name:" standard ",channels:2},{name:" ",channels:2},
      ...[0,1.5,513].map(channels=>({name:"Full",channels}))])
      expect(modeListSchema.safeParse([pair,row]).success).toBe(false);
  });
  it("prioritises UUID, snapshots mode and preserves label",()=>{
    const file=plan({modelId:id,label:"Front",attrs:{dmxMode:"standard",dmxUniverse:3}});
    expect(planFileSchema.safeParse(file).success).toBe(true);
    expect(checkFile(file,catalog).errors).toEqual([]);
    expect(file.elements[0]).toMatchObject({label:"Front",modelId:id,attrs:{dmxMode:"Standard",dmxChannels:16,dmxUniverse:3}});
    expect(file.elements[0]?.attrs).not.toHaveProperty("dmxAddress");
  });
  it("blocks inactive ids, duplicate names, and channel discrepancies",()=>{
    for(const models of [[model],[model,{...model,id:second,archivedAt:"yesterday"}]])
      expect(checkFile(plan({modelId:second}),buildCatalog(models)).errors.length).toBe(1);
    expect(checkFile(plan(),buildCatalog([model,{...model,id:second}])).errors.length).toBe(1);
    const conflict=plan({attrs:{dmxMode:"Standard",dmxChannels:5}});
    expect(checkFile(conflict,catalog).errors[0]).toContain("конфликт");
    expect(conflict.elements[0]?.attrs?.dmxChannels).toBe(5);
    expect(checkFile(plan({attrs:{dmxMode:"Standard",dmxAddress:510}}),catalog).errors.length).toBe(1);
  });
  it("matches old equipment names but never infers mode from legacy channels or attaches scenery",()=>{
    const old=plan({attrs:{modelName:" CLAY   PAKY K10 ",dmxMode:"Custom"}});
    expect(checkFile(old,catalog).warnings[0]).toContain("не проверен");
    expect(old.elements[0]?.modelId).toBe(id);
    expect(old.elements[0]?.attrs?.dmxChannels).toBeUndefined();
    expect(checkFile(plan(),catalog).matched).toBe(1);
    for(const kind of ["label","cable"] as const)expect(checkFile(plan({kind}),catalog).matched).toBe(0);
  });
});
