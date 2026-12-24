import Fastify from "fastify";
import type {AuthContext} from "@sever/contracts";
import {AppError} from "../src/core/errors.js";
import {registerPlansRoutes} from "../src/modules/plans/routes.js";
import {randomUUID} from "node:crypto";
import {it,expect} from "vitest";
import {Plans} from "@sever/contracts";
import {pool} from "../src/core/db.js";
import {plansMigration} from "../src/modules/plans/migration.js";
import {createPlansService} from "../src/modules/plans/service.js";

if(process.env.ZONE_QA==="1" && !/^postgres(?:ql)?:\/\/[^/]+@(localhost|127\.0\.0\.1):[0-9]+\//.test(process.env.DATABASE_URL??"")){
  throw Error("Use a dedicated local PostgreSQL instance for the migration test");
}
it.skipIf(process.env.ZONE_QA!=="1")("legacy projection, four zones, revisions, cable isolation and pinned floors",async()=>{
  const service=createPlansService(pool);
  const projectId=randomUUID(),venueId=randomUUID();
  await pool.query(plansMigration.split("CREATE TABLE IF NOT EXISTS plans.zones")[0]!);
  const old=await pool.query("INSERT INTO plans.plans(project_id,name) VALUES ($1,'Legacy') RETURNING id",[randomUUID()]);
  await pool.query("INSERT INTO plans.elements(plan_id,layer,kind,x,y) VALUES ($1,'light','label',0,0)",[old.rows[0].id]);
  await pool.query(plansMigration);
  await pool.query(plansMigration);
  const legacy=await service.getPlan(old.rows[0].id);
  expect(legacy?.zones).toHaveLength(1);
  expect(legacy?.elements[0]?.zoneId).toBe("main");
  const legacyFile={...Plans.template,elements:Plans.template.elements.slice(0,4)};
  let p=await service.createPlan({...legacyFile,projectId});
  for(const name of ["B","C","D"]) p=await service.changeZone(p.id,{action:"add",name,stageW:1100,stageH:900});
  expect(p.zones).toHaveLength(4);
  const zoneId=p.zones![1]!.id;
  const e=await service.addElement({planId:p.id,zoneId,layer:"light",kind:"fixture",label:"K10",x:900,y:20});
  await service.setMounted(projectId,e.id,true);
  await service.moveElements(p.id,[{id:e.id,x:950,y:25}]);
  await service.updateElement(e.id,{label:"K10 B"});
  await expect(service.addElement({planId:p.id,zoneId,layer:"dmx",kind:"cable",label:"",x:0,y:0,fromId:e.id,toId:p.elements[0]!.id})).rejects.toThrow();
  const next=await service.createPlan({...legacyFile,projectId,planId:p.id,zoneId:p.zones![2]!.id});
  expect(next.version).toBe(2);
  expect(Plans.zoneView(next,zoneId).elements[0]).toMatchObject({mounted:true,label:"K10 B",x:950});
  expect(Plans.zoneView(next).elements).toHaveLength(4);
  expect((await pool.query("SELECT * FROM plans.elements WHERE plan_id=$1",[next.id])).rowCount).toBe(4);
  expect((await service.getPlan(p.id))?.elements).toHaveLength(5);
  await expect(service.createPlan({...Plans.template,projectId,planId:p.id,zoneId})).rejects.toMatchObject({status:409});
  await expect(service.setMounted(projectId,e.id,false)).rejects.toThrow();
  const v3=await service.newVersion(next.id);
  expect(v3.elements).toHaveLength(9);
  expect((await service.setCurrent(p.id)).elements).toHaveLength(5);
  await service.changeZone(p.id,{action:"delete",id:zoneId});
  const changed=await service.changeZone(p.id,{action:"add",name:"Last",stageW:800,stageH:600});
  expect(changed.zones?.map(z=>z.name)).toEqual([p.name,"C","D","Last"]);
  const file={...Plans.template,name:"Hall"};
  const saved=await service.saveVenue(venueId,file,[{...file,name:"Bar"}]);
  await service.saveVenue(venueId,{...file,name:"Other"});
  await service.defaultVenue(venueId,saved.version);
  const fresh=await service.createPlan({projectId:randomUUID(),venueId,name:"New"});
  expect(fresh.zones?.map(z=>z.name)).toEqual(["Hall","Bar"]);
  expect(fresh.elements.every(e=>e.locked && e.kind==="power")).toBe(true);
  await service.saveVenue(venueId,{...file,name:"Later"});
  const imported=await service.createPlan({...file,projectId:fresh.projectId,zoneId:fresh.zones![1]!.id,planId:fresh.id});
  expect(imported.zones?.map(z=>z.baseVersion)).toEqual([saved.version,saved.version]);
  const last=await service.changeZone(imported.id,{action:"delete",id:"main"});
  expect(last.name).toBe("Bar");
  await expect(service.changeZone(last.id,{action:"delete",id:"main"})).rejects.toThrow();
},30000);

it.skipIf(process.env.ZONE_QA!=="1")("imports v1 and replaces only the requested zone through HTTP",async()=>{
  const app=Fastify();
  const service=createPlansService(pool);
  const projectId=randomUUID();
  const auth={permissions:["plans.manage","venues.manage"]} as AuthContext;
  registerPlansRoutes(app,{auth:async()=>auth},service,async()=>false,async()=>[]);
  app.setErrorHandler((error,req,reply)=>reply.code(error instanceof AppError?error.status:500).send({message:error.message}));
  async function post(url:string,payload:object,expected=200){
    const res=await app.inject({method:"POST",url,payload});
    expect(res.statusCode,res.body).toBe(expected);
    return res.json();
  }
  try{
    const file={...Plans.template,elements:Plans.template.elements.filter(e=>e.kind==="power")};
    const first=await post("/api/plans/import",{projectId,file});
    const next=await post("/api/plans/"+first.id+"/zones",{action:"add",name:"B",stageW:800,stageH:600});
    const zoneId=next.zones[1].id;
    const payload={projectId,planId:first.id,zoneId,file};
    const second=await post("/api/plans/import",payload);
    expect(second.elements.map((e:Plans.PlanElementDTO)=>e.zoneId).sort()).toEqual([zoneId,"main"].sort());
    await post("/api/plans/import",payload,409);
    const venueId=randomUUID();
    const copy=await service.copyCurrentPlan(projectId,randomUUID());
    expect(copy?.zones).toHaveLength(2);
    expect(copy?.elements).toHaveLength(2);
    await post("/api/venues/"+venueId+"/plans",[file,file],400);
    expect(await service.venueHistory(venueId)).toEqual([]);
  }finally{await app.close()}
});
