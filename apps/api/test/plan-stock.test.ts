import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import type { Equipment, Projects, Plans } from "@sever/contracts";
import { pool } from "../src/core/db.js";
import { planningCapacity } from "../src/modules/equipment/planningCapacity.js";
import { catalogAvailability } from "../src/modules/projects/catalogAvailability.js";
import { exportCatalog } from "../src/modules/plans/catalog.js";

const now=new Date("2030-01-01T09:00:00Z");
const at=(h:number)=>new Date(Date.UTC(2030,0,1,h)).toISOString();
const project={id:randomUUID(),startsAt:at(10),endsAt:at(15),status:"confirmed"} as Projects.ProjectDTO;

it("recognizes legacy cables, preserves DMX and distinguishes unknown from zero",async()=>{
  const modes=[{name:"Basic",channels:12}];
  const models=["E-5m6s IP44","E-50m 3×2.5","Schuko adapter","K10","XLR","wire","custom","archived","Extension cord"].map((name,i)=>({
    name,id:String(i),trackingMode:i===4?"cable":"serial",manufacturer:null,archivedAt:i===7?"2026":null,
    attrs:i===3?{dmxModes:modes}:i===5?{lengthM:3}:i===6||i===7?{cableType:"power"}:null
  })) as unknown as Equipment.EquipmentModelDTO[];
  const capacity=vi.fn(async(items:Pick<Equipment.EquipmentModelDTO,"id">[])=>new Map(items.map(m=>[m.id,{total:1,issues:[]}])));
  const sources:Plans.CatalogSources={project:async()=>project,capacity,
    availability:async(id,from,to,stock)=>new Map([...stock.keys()].map(k=>[k,k==="1"?null:0]))};
  const result=await exportCatalog(models,sources,project,now);
  expect(result.availabilityWindow).toEqual({startsAt:at(10),endsAt:at(15),timeZone:"Europe/Belgrade",asOf:now.toISOString(),status:"forecast"});
  expect(capacity.mock.calls[0]![0].map(m=>m.id)).toEqual(["0","1","4","5","6","8"]);
  const rows=result.models;
  expect(rows.filter(m=>m.projectAvailableQuantity===0)).toHaveLength(5);
  expect(rows[1]?.availabilityReason).toBe("unverified_handover");
  expect(rows[1]).not.toHaveProperty("projectAvailableQuantity");
  expect(rows[2]).not.toHaveProperty("projectAvailableQuantity");
  expect(rows[3]).toEqual({modelId:"3",name:"K10",manufacturer:null,dmxModes:modes});
  expect(rows).toHaveLength(8);
  for(const [dates,status] of [[{startsAt:null},"missing_dates"],[{startsAt:at(4),endsAt:at(8)},"historical"],[{status:"cancelled" as const},"cancelled"]] as const){
    const noWindow=await exportCatalog(models,sources,{...project,...dates},now);
    expect(noWindow.availabilityWindow?.status).toBe(status);
    expect(JSON.stringify(noWindow)).not.toContain("Quantity");
  }
  expect(capacity).toHaveBeenCalledTimes(1);
});

it.skipIf(!process.env.TEST_DATABASE_URL)("projects full-window capacity across warehouses, issues and overlapping reservations",async()=>{
  expect(process.env.DATABASE_URL).toBe(process.env.TEST_DATABASE_URL);
  const db=await pool.connect();
  try{
    await db.query("BEGIN");
    const a=randomUUID(),b=randomUUID();
    await db.query("INSERT INTO equipment.warehouses(id,name) VALUES ($1::uuid,$1::uuid::text),($2::uuid,$2::uuid::text)",[a,b]);
    const models:Pick<Equipment.EquipmentModelDTO,"id"|"trackingMode">[]=[];
    for(const mode of ["serial","cable","quantity"] as const){
      const id=randomUUID(), type=randomUUID();
      await db.query("INSERT INTO equipment.types(id,name,tracking_mode) VALUES ($1,$2,$3)",[type,type,mode]);
      await db.query("INSERT INTO equipment.models(id,name,type_id) VALUES ($1,$2,$3)",[id,id,type]);
      models.push({id,trackingMode:mode});
    }
    const serial=models[0]!.id, cable=models[1]!.id, repair=models[2]!.id;
    const own=project.id,other=randomUUID(),next=randomUUID(),cancelled=randomUUID(),client=randomUUID(),unit=randomUUID();
    await db.query("INSERT INTO projects.clients(id,name) VALUES ($1,'QA')",[client]);
    for(const id of [own,other,next,cancelled]){
      await db.query(`INSERT INTO projects.projects(id,name,base_name,client_id,status,starts_at,ends_at)
        VALUES ($1,'QA','QA',$2,$3,$4,$5)`,[id,client,id===cancelled?"cancelled":"confirmed",at(10),at(15)]);
    }
    const book=async(id:string,m:string,q:number,start:number,end:number,ids:string[]=[])=>db.query(
      "INSERT INTO projects.reservations(project_id,model_id,qty,starts_at,ends_at,resolved_unit_ids) VALUES ($1,$2,$3,$4,$5,$6)",
      [id,m,q,at(start),at(end),ids]);
    await db.query(`INSERT INTO equipment.model_stock(model_id,warehouse_id,total_qty)
      VALUES ($1,$4,100),($2,$4,10),($2,$5,3),($3,$5,1)`,[serial,cable,repair,a,b]);
    await db.query(`INSERT INTO equipment.journal(model_id,action,qty,warehouse_id,project_id)
      VALUES ($1,'issued',5,$3,$5),($1,'returned',1,$3,$5),($1,'return_incomplete',1,$3,$5),
      ($1,'sent_to_contractor',3,$4,NULL),($1,'back_from_contractor',1,$4,NULL),
      ($2,'sent_to_repair',2,$4,NULL),($2,'back_from_repair',1,$4,NULL)`,[cable,repair,a,b,other]);
    await db.query(`INSERT INTO equipment.units(model_id,warehouse_id,status,asset_tag)
      SELECT $1,$2,'in_stock',gen_random_uuid()::text FROM generate_series(1,14)`,[serial,a]);
    await db.query(`INSERT INTO equipment.units(model_id,warehouse_id,status,asset_tag)
      SELECT $1,$2,s,gen_random_uuid()::text FROM unnest(ARRAY['in_repair','installed','at_contractor','lost']) s`,[serial,b]);
    await db.query(`INSERT INTO equipment.units(id,model_id,status,asset_tag,current_project_id)
      VALUES ($1,$2,'on_project',gen_random_uuid()::text,$3)`,[unit,serial,other]);
    await db.query(`INSERT INTO equipment.units(model_id,warehouse_id,status,asset_tag,archived_at)
      VALUES ($1,NULL,'in_stock',gen_random_uuid()::text,NULL),($1,NULL,'reserved',gen_random_uuid()::text,NULL),
      ($1,$2,'in_stock',gen_random_uuid()::text,now()),($3,$2,'in_stock',gen_random_uuid()::text,NULL)`,[serial,a,cable]);
    const forecast=async(start=10,end=15,asOf=9)=>catalogAvailability(db,own,at(start),at(end),await planningCapacity(db,models),at(asOf));
    expect(await forecast()).toEqual(new Map([[serial,null],[cable,null],[repair,0]]));
    await book(other,serial,1,8,12,[unit]);
    await book(other,cable,3,8,12);
    await book(next,cable,5,12,15);
    await book(cancelled,cable,13,9,18);
    await book(next,serial,15,15,17);
    const before=await forecast();
    expect(before).toEqual(new Map([[serial,14],[cable,6],[repair,0]]));
    await book(own,cable,4,10,15);
    await book(own,serial,2,10,15);
    expect(await forecast()).toEqual(before);
    expect(await forecast(15,17)).toEqual(new Map([[serial,0],[cable,11],[repair,0]]));
    expect(await forecast(17,18)).toEqual(new Map([[serial,15],[cable,11],[repair,0]]));
    expect(await forecast(15,17,13)).toEqual(new Map([[serial,null],[cable,null],[repair,0]]));
    await db.query("INSERT INTO equipment.journal(model_id,action,qty,project_id) VALUES ($1,'issued',2,$2)",[cable,own]);
    expect((await forecast(10,15,11)).get(cable)).toBe(6);
    await db.query("INSERT INTO equipment.journal(model_id,action,qty,project_id) VALUES ($1,'returned',2,$2)",[cable,own]);
    await book(next,cable,2,11,13);
    expect((await forecast()).get(cable)).toBe(4);
    await db.query("INSERT INTO equipment.journal(model_id,action,qty,project_id) VALUES ($1,'returned',3,$2)",[cable,other]);
    expect((await forecast(17,18,16)).get(cable)).toBe(11);
  }finally{
    await db.query("ROLLBACK");
    db.release();
  }
});
