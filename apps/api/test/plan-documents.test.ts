import Fastify from "fastify";
import { createHmac, randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { Plans, type Equipment, type People } from "@sever/contracts";
import { resolveAuth } from "../src/core/auth.js";
import { env } from "../src/env.js";
import { registerPlansRoutes } from "../src/modules/plans/routes.js";

const originalToken = env.auth.telegramBotToken;
afterEach(() => {
  env.auth.telegramBotToken = originalToken;
  vi.unstubAllGlobals();
});

function signed(id: number) {
  const data = new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)), user:JSON.stringify({id})});
  const key = createHmac("sha256","WebAppData").update(env.auth.telegramBotToken).digest();
  data.set("hash",createHmac("sha256",key).update([...data].map(([k,v])=>k+"="+v).sort().join("\n")).digest("hex"));
  return data.toString();
}

it("delivers only generated JSON to the private account matching the verified session", async () => {
  env.auth.telegramBotToken = "synthetic-token";
  const transport = vi.fn(async (_url:string, _opts:RequestInit) =>
    Response.json({ok:true,result:{message_id:1}}));
  vi.stubGlobal("fetch",transport);
  const app = Fastify();
  const projectId=randomUUID(), planId=randomUUID(), modelId=randomUUID();
  const plan = {...Plans.template, id:planId, projectId, baseVersion:7,
    elements:[{...Plans.template.elements[1],modelId,unitId:"private-unit"},{...Plans.template.elements[2],id:"db",locked:true,floorId:"original"}]} as unknown as Plans.PlanDTO;
  let telegramId="12345";
  let permissions=["plans.manage","projects.view"];
  const people={resolveSession:async()=>({user:{id:"owner",telegramId},permissions})} as unknown as People.PeopleService;
  registerPlansRoutes(app,{auth:req=>resolveAuth(req,{people})},
    {getCurrentPlan:async()=>plan,venueHistory:async()=>[{version:1,file:Plans.venueCopy(Plans.template)}]} as unknown as Plans.PlansService,async()=>false,
    async()=>[{id:modelId,name:"E-5m6s IP44",trackingMode:"serial",manufacturer:null,unitCostEUR:10,imageUrl:"secret",attrs:null}] as Equipment.EquipmentModelDTO[],undefined,undefined,{
      project:async(id,user)=>id===projectId && user==="owner"?{id,startsAt:"2090-01-01T12:00:00.000Z",endsAt:"2090-01-02T12:00:00.000Z",status:"confirmed"} as import("@sever/contracts").Projects.ProjectDTO:null,
      capacity:async()=>new Map([[modelId,{total:15,issues:[]}]]),
      availability:async()=>new Map([[modelId,15]])
    });
  const post=(document:object, extra:object={})=>app.inject({method:"POST",url:"/api/plans/document",
    headers:{authorization:"Bearer synthetic"},payload:{initData:signed(12345),document,...extra}});
  try {
    for (const kind of ["template","catalog","stage","venue"]) {
      const response=await post(kind==="catalog"?{kind,projectId}:kind==="stage"?{kind,projectId,planId}:kind==="venue"?{kind,venueId:projectId,version:1}:{kind});
      expect(response.statusCode).toBe(200);
      const [url,opts]=transport.mock.calls.at(-1)!;
      expect(url.endsWith("/sendDocument")).toBe(true);
      const data=opts.body as FormData;
      expect(data.get("chat_id")).toBe("12345");
      const file=data.get("document") as File;
      expect(file.name).toBe(kind+".sever.json");
      expect(file.type).toBe("application/json");
      const expected=kind==="venue"?Plans.venueCopy(Plans.template):kind==="stage"?Plans.portablePlan(plan):kind==="template"?Plans.template:
        {format:"sever.catalog.v1",models:[{modelId,name:"E-5m6s IP44",manufacturer:null,dmxModes:[],projectAvailableQuantity:15}]} as Plans.PlanCatalog;
      if(kind==="catalog"){
        const payload=JSON.parse(await file.text());
        expect(payload).toMatchObject(expected);
        expect(payload.availabilityWindow.status).toBe("forecast");
        const get=(query:string)=>app.inject({method:"GET",url:"/api/plans/catalog"+query,headers:{authorization:"Bearer synthetic"}});
        const browser=(await get("?projectId="+projectId)).json();
        expect(browser).toEqual({...payload,availabilityWindow:{...payload.availabilityWindow,asOf:expect.any(String)}});
        expect((await get("")).json()).toEqual({format:"sever.catalog.v1",models:[{modelId,name:"E-5m6s IP44",manufacturer:null,dmxModes:[]}]});
        expect((await get("?projectId="+randomUUID())).statusCode).not.toBe(200);
        await post({kind:"catalog",projectId:randomUUID()});
        permissions=["plans.manage"];
        expect((await get("?projectId="+projectId)).statusCode).not.toBe(200);
        permissions=["plans.manage","projects.view"];
      } else expect(await file.text()).toBe(Plans.serializeFile(expected));
    }
    plan.zones=[...Plans.zonesOf(plan),{id:"B",name:"Bar",stageW:700,stageH:500}];
    plan.elements.push({...plan.elements[0]!,id:"remote",zoneId:"B"});
    expect((await post({kind:"stage",projectId,planId,zoneId:"B"})).statusCode).toBe(200);
    const zoneFile=(transport.mock.calls.at(-1)![1].body as FormData).get("document") as File;
    expect(JSON.parse(await zoneFile.text())).toMatchObject({name:"Bar",elements:[{id:"remote"}]});
    await post({kind:"stage",projectId,planId,zoneId:"missing"});
    const pinned=await post({kind:"venue",projectId,planId});
    expect(pinned.statusCode).toBe(200);
    const attached=(transport.mock.calls.at(-1)![1].body as FormData).get("document") as File;
    expect(JSON.parse(await attached.text()).elements).toEqual([expect.objectContaining({id:"original",kind:"power"})]);
    await post({kind:"venue",projectId,planId:randomUUID()});
    const doc={kind:"template"};
    await post(doc,{chatId:"999"});
    await post({...doc,chat_id:"-1"});
    await post(doc,{initData:"invalid"});
    await post(doc,{initData:signed(999)});
    await post({kind:"stage",projectId,planId:randomUUID()});
    telegramId="-12345";
    await post(doc,{initData:signed(-12345)});
    telegramId="12345";
    permissions=["plans.view"];
    await post(doc);
    expect(transport).toHaveBeenCalledTimes(6);
    permissions=["plans.manage"];
    transport.mockResolvedValueOnce(Response.json({ok:false}));
    expect((await post(doc)).body).toContain("Не удалось отправить");
  } finally { await app.close(); }
});
