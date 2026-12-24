import { expect, it } from "vitest";
import { Plans } from "@sever/contracts";

it("keeps Karbon outlet attributes and legacy architecture without sharing mutable objects", () => {
  const attrs = {availableOutlets:4,voltage:380,maxPowerW:11000,circuit:"QF-2",connector:{type:"CEE"}};
  const node = {layer:"light",kind:"label",x:10,y:20} as const;
  const file:Plans.PlanFile = {...Plans.template,elements:[
    {...node,id:"wall",label:"Стена",w:300,h:10},
    {...node,id:"door",label:"Вход"},
    {...node,id:"p",kind:"power",layer:"power",label:"16А",attrs},
    {...node,id:"desk",label:"Консоль FOH"},
    {...node,id:"bend",label:"Точка трассы"},
    {...node,id:"bend2",label:"",attrs:{symbol:"waypoint"}},
    {...node,id:"a",label:"Monitor",kind:"audio"},
    {...node,id:"line",label:"",kind:"cable",layer:"power",fromId:"p",toId:"a"},
    {...node,id:"lamp",label:"PAR",kind:"fixture"},
    {...node,id:"truss",label:"Ферма",kind:"truss"},
  ]};
  const copy = Plans.venueCopy(file);
  expect(copy.elements).toEqual(file.elements.slice(0,3));
  expect(copy.elements[2]!.attrs!.connector).not.toBe(attrs.connector);
  expect(copy).toEqual(Plans.venueCopy(copy));
  expect(file.elements).toHaveLength(10);
});

it("distinguishes built-in legacy structures from event furniture and fixtures",()=>{
  const node = {layer:"light",kind:"label",x:10,y:20} as const;
  const file:Plans.PlanFile={...Plans.template,elements:[
    {...node,id:"a",label:"БАР",attrs:{symbol:"table"}},
    {...node,id:"b",label:"Стол",attrs:{symbol:"table"}},
    {...node,id:"c",label:"LED Bar",kind:"fixture"},
    {...node,id:"d",label:"Аудиоразъёмы местной акустики"},
    {...node,id:"e",label:"HDMI"},
    {...node,id:"f",label:"Подвесная балка",kind:"truss"},
  ]};
  expect(Plans.venueCopy(file).elements.map(e=>e.id)).toEqual(["a","d","e","f"]);
});

it("round-trips permanent rigging without event trusses, desks or DMX sources",()=>{
  const truss={kind:"truss",layer:"light",x:80,y:60,label:"Ферма"} as const;
  const file:Plans.PlanFile={...Plans.template,elements:[
    {...truss,id:"a",label:"Постоянная ферма"},
    {...truss,id:"b",label:"Подвесная балка",attrs:{plotRole:"rig"}},
    {...truss,id:"c",attrs:{plotRole:"architecture"}},
    {...truss,id:"d",attrs:{plotRole:"rig",fixed:true}},
    {...truss,id:"e",attrs:{plotRole:"rig"}},
    {...truss,id:"f",label:"Постоянная ферма",attrs:{plotRole:"rig",temporary:true}},
    {...truss,id:"g",kind:"label",attrs:{plotRole:"foh"}},
    {...truss,id:"h",kind:"label",attrs:{plotRole:"source"}},
    {...truss,id:"i",kind:"label",label:"LIGHT FOH"},
  ]};
  const snapshot=Plans.venueCopy(file);
  expect(snapshot.elements.map(e=>e.id)).toEqual(["a","b","c","d"]);
  expect(Plans.venueCopy(JSON.parse(Plans.serializeFile(snapshot)))).toEqual(snapshot);
});
