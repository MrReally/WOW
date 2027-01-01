
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SiteWebhookPayloadDTO, SiteConversionPreviewDTO } from "@sever/contracts/site-integration";
import { ALL_PERMISSIONS } from "@sever/contracts";
import { pool } from "../src/core/db.js";
import { runMigrations } from "../src/core/migrate.js";
import { env } from "../src/env.js";
import { createModules } from "../src/registry.js";
import { caller, seedSiteCatalog, siteOrder, siteTestApp } from "./siteOrderFixtures.js";
import { buildSiteImportPlan, type PublishedMapping, SiteReviewError } from "../src/modules/siteIntegration/importPlan.js";
import { canonicalDigest } from "../src/modules/siteIntegration/canonicalJson.js";
import { STAGED_SITE_MAPPING_DIGESTS } from "../src/modules/siteIntegration/stagedCatalog.js";
import { assertSiteQaDb } from "./siteQaDatabaseGuard.js";

type DraftComponent = { targetKind:"own_model"|"contractor_catalog";targetId:string;contractorId?:string;qtyPerSiteUnit:number;countingUnit:"physical_unit"|"catalog_entry";representedPhysicalQtyPerCatalogUnit?:number;catalogEntryRepresentsBundle?:boolean };
type DraftMapping = { siteProductId:string;siteName:string;siteDailyPriceEUR:number;reviewStatus:string;siteHidden:boolean;components:DraftComponent[] };
const draft = JSON.parse(readFileSync(new URL("../../../docs/site-integration/staging/SYNTHETIC_site_mapping_55.json",import.meta.url),"utf8")) as {mappings:DraftMapping[]};
const legacy = JSON.parse(readFileSync(new URL("../../../docs/site-integration/source-materials/SEVER_site_mapping_FINAL_52_2026-11-18.json",import.meta.url),"utf8")) as {mappings:DraftMapping[]};

function mapping(m:DraftMapping,version:number):PublishedMapping {
 return {siteProductId:m.siteProductId,version,versionId:randomUUID(),sourceDocument:structuredClone(m),components:m.components.map((c,n)=>({
  componentKey: (n+1)+":"+c.targetKind+":"+c.targetId,targetKind:c.targetKind,targetId:c.targetId,contractorId:c.contractorId??null,qtyPerSiteUnit:c.qtyPerSiteUnit,
  countingUnit:c.countingUnit,representedPhysicalQtyPerCatalogUnit:c.representedPhysicalQtyPerCatalogUnit??null,catalogEntryRepresentsBundle:c.catalogEntryRepresentsBundle??false
 }))};
}
const asMap=(rows:DraftMapping[],v:number)=>new Map(rows.map(m=>[m.siteProductId,mapping(m,v)]));
const staged=()=>asMap(draft.mappings,2);
const old=()=>asMap(legacy.mappings,1);
const item=(id:string,qty:number,pricePerDay:number)=>({id,name:{sr:id,ru:id,en:id},qty,pricePerDay});
function quote(days:number,perDay:number,total:number,items:SiteWebhookPayloadDTO["items"],rule:boolean=true):SiteWebhookPayloadDTO {
 const start=new Date(Date.UTC(2030,0,1)),end=new Date(+start+days*86400000);
 return siteOrder({
  ...(rule?{quoteRule:"sever_checkout_v1" as const}:{}),items,rental:{start:start.toISOString().slice(0,10),end:end.toISOString().slice(0,10),pickupTime:"10:00",returnTime:"10:00",days,discountPercent:days>=28?25:days>=7?14:0},
  totals:{perDay,total,currency:"EUR"},
 });
}
const reason=(f:()=>unknown)=>{try{f();return null}catch(e){if(e instanceof SiteReviewError)return e.diagnostic;throw e}};

describe("proposed v2 mappings and actual signed checkout rule (test only)",()=>{
 it("pins 39 synthetic eligible rows, excludes all 16 synthetic pending rows, preserves all 52 old IDs",()=>{
  expect(draft.mappings).toHaveLength(55);
  expect(draft.mappings.flatMap(m=>m.components)).toHaveLength(56);
  expect([...STAGED_SITE_MAPPING_DIGESTS]).toEqual(draft.mappings.filter(m=>m.reviewStatus==="synthetic_ready").map(m=>[m.siteProductId,canonicalDigest(m)]));
  expect(STAGED_SITE_MAPPING_DIGESTS.size).toBe(39);
  expect(draft.mappings.filter(m=>m.siteHidden).every(m=>!STAGED_SITE_MAPPING_DIGESTS.has(m.siteProductId))).toBe(true);
  expect(legacy.mappings.every(m=>draft.mappings.some(x=>x.siteProductId===m.siteProductId))).toBe(true);
  for(const m of draft.mappings.filter(x=>x.reviewStatus==="synthetic_pending"))expect(reason(()=>buildSiteImportPlan(quote(1,1,1,[item(m.siteProductId,1,1)]),staged()))).toBe("unknown_product_mapping");
  const live=quote(1,35,35,[item("ngl-1200-haze-machine",1,35)]);live.source="live";
  expect(reason(()=>buildSiteImportPlan(live,staged()))).toBe("unknown_product_mapping");
 });
 it("expands 2 Invotone site pairs to 4 physical units; keeps 3 site prices, no component duplicate",()=>{
  const payload=quote(7,215,1290,[item("invotone-dva2000",2,75),item("ngl-1200-haze-machine",1,35),item("peavey-classic-112",1,30)]);
  const plan=buildSiteImportPlan(payload,staged());
  expect(plan.draft.equipment.map(x=>x.requestedQuantity)).toEqual([4,1,1]);
  expect(plan.quote.subtotal).toBe("1505.00");expect(plan.quote.quotedTotal).toBe("1290.00");
  expect(plan.quote.lines.map(x=>x.dailyTotal)).toEqual(["150.00","35.00","30.00"]);
  const tampered=staged();tampered.get("invotone-dva2000")!.components[0]!.qtyPerSiteUnit=1;
  expect(reason(()=>buildSiteImportPlan(payload,tampered))).toBe("mapping_differs_from_approved");
 });
 it("uses signed rate 120, not historical XDJ price 100; legacy quote rule still exact percent",()=>{
  expect(buildSiteImportPlan(quote(7,120,720,[item("xdj-xz",1,120)]),old()).quote.quotedTotal).toBe("720.00");
  expect(reason(()=>buildSiteImportPlan(quote(7,120,720,[item("xdj-xz",1,120)],false),old()))).toBe("total_mismatch");
  expect(buildSiteImportPlan(quote(7,120,722.4,[item("xdj-xz",1,120)],false),old()).quote.quotedTotal).toBe("722.40");
 });
 it("preserves 6/7/27/28-day boundaries, whole EUR rounding and exact daily cents",()=>{
  for(const [days,total] of [[6,540],[7,540],[27,2083],[28,1890]] as const)expect(buildSiteImportPlan(quote(days,90,total,[item("invotone-dva2000",1,75),item("shure-sm58",1,15)]),staged()).quote.quotedTotal).toBe(total.toFixed(2));
  const plan=buildSiteImportPlan(quote(6,12.35,74,[item("shure-sm58",1,12.35)]),old());
  expect(plan.quote.subtotal).toBe("74.10");expect(plan.quote.quotedTotal).toBe("74.00");
  expect(reason(()=>buildSiteImportPlan(quote(1,12.99,13,[item("shure-sm58",1,12.99)]),old()))).toBe("rounded_total_exceeds_subtotal");
  const forged=quote(7,90,540,[item("shure-sm58",1,90)]);forged.rental.discountPercent=13;
  expect(reason(()=>buildSiteImportPlan(forged,old()))).toBe("discount_rule_mismatch");
 });
});

describe.skipIf(process.env.SEVER_SITE_STAGING_TEST!=="1")("actual loopback HTTP site sender -> signed receiver -> R3/R4 draft -> R6 preview",()=>{
 const wiring=createModules();
 const {app,request}=siteTestApp(wiring);
 const secret="synthetic-staging-only-bridge-key";
 const savedFlag=env.siteWorker.conversionEnabled,savedSecret=env.siteWebhook.testSecret;
 const warehouse=randomUUID(),type=randomUUID();
 const modelIds=["invotone-dva2000","ngl-1200-haze-machine","peavey-classic-112"];
 let appUrl:string;
 let senderModule: typeof import("../../../docs/site-integration/staging/sender.mjs");
 beforeAll(async()=>{
  // Only the explicitly enabled Node22+ staging job loads the SQLite module.
  // Loading failures are failures, never a reason to skip this test.
  senderModule = await import("../../../docs/site-integration/staging/sender.mjs");
  // The test runner validates TEST_DATABASE_URL/data directory; assert again before fixture writes.
  await assertSiteQaDb(pool, "bridge");
  await runMigrations();await seedSiteCatalog(wiring);
  env.siteWorker.conversionEnabled=true;env.siteWebhook.testSecret=secret;
  await pool.query("INSERT INTO equipment.types(id,name,tracking_mode) VALUES ($1,'staging synthetic','quantity')",[type]);
  await pool.query("INSERT INTO equipment.warehouses(id,name) VALUES ($1,'staging synthetic warehouse')",[warehouse]);
  for(const productId of modelIds){
   const m=draft.mappings.find(x=>x.siteProductId===productId)!;
   const result=await pool.query<{id:string}>("INSERT INTO site_integration.product_mappings(source,site_product_id) VALUES ('sever-site',$1) ON CONFLICT(source,site_product_id) DO UPDATE SET site_product_id=EXCLUDED.site_product_id RETURNING id",[productId]);
   const mappingId=result.rows[0]!.id;
   await pool.query("UPDATE site_integration.product_mapping_versions SET status='superseded' WHERE mapping_id=$1 AND status='published'",[mappingId]);
   const v=await pool.query<{id:string}>("INSERT INTO site_integration.product_mapping_versions(mapping_id,version,accounting_unit,status,source_document) VALUES ($1,2,'catalog_unit','published',$2::jsonb) RETURNING id",[mappingId,JSON.stringify(m)]);
   for(const c of mapping(m,2).components){
    await pool.query("INSERT INTO site_integration.product_mapping_components(mapping_version_id,component_key,target_kind,target_id,contractor_id,qty_per_site_unit,counting_unit,represented_physical_qty_per_catalog_unit,catalog_entry_represents_bundle) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",[v.rows[0]!.id,c.componentKey,c.targetKind,c.targetId,c.contractorId,c.qtyPerSiteUnit,c.countingUnit,c.representedPhysicalQtyPerCatalogUnit,c.catalogEntryRepresentsBundle]);
    await pool.query("INSERT INTO equipment.models(id,type_id,name) VALUES ($1,$2,'staging synthetic') ON CONFLICT DO NOTHING",[c.targetId,type]);
    await pool.query("INSERT INTO equipment.model_stock(model_id,warehouse_id,total_qty) VALUES ($1,$2,10) ON CONFLICT(model_id,warehouse_id) DO UPDATE SET total_qty=10",[c.targetId,warehouse]);
   }
  }
  appUrl=await app.listen({host:"127.0.0.1",port:0});
 },60000);
 afterAll(async()=>{env.siteWorker.conversionEnabled=savedFlag;env.siteWebhook.testSecret=savedSecret;await app.close();});
 it("durable browser intake, ambiguous transport failure after app receipt, same bytes retry; single draft and exact signed total",async()=>{
  const { StagingSender, stagingHttp } = senderModule;
  const dir=mkdtempSync(join(tmpdir(),"sever-site-bridge-"));
  let now=Date.now(),attempts=0;
  const bodies:Buffer[]=[];const deliveries:string[]=[];
  const params={dbFile:join(dir,"outbox.sqlite"),catalog:modelIds.map(id=>{const m=draft.mappings.find(x=>x.siteProductId===id)!;return {id:m.siteProductId,name:m.siteName,price:m.siteDailyPriceEUR,hidden:false}}),endpoint:appUrl+"/api/integrations/site/webhook",secret,now:()=>now,
   transport:async(url:string,init:RequestInit)=>{
    bodies.push(Buffer.from(init.body as Uint8Array));deliveries.push((init.headers as Record<string,string>)["x-sever-delivery"]!);
    const r=await fetch(url,init);expect(r.status).toBe(200);
    if(++attempts===1)throw Error("synthetic lost response after receiver committed");return r;
   }};
  let sender=new StagingSender(params);
  const origin="http://127.0.0.1";
  const http=stagingHttp(sender,origin);
  await new Promise<void>(resolve=>http.listen(0,"127.0.0.1",resolve));
  const input={checkoutId:randomUUID(),lang:"en",cart:[{id:"invotone-dva2000",qty:2},{id:"ngl-1200-haze-machine",qty:1},{id:"peavey-classic-112",qty:1}],rental:{start:"2030-01-01",end:"2030-01-08",pickupTime:"10:00",returnTime:"10:00"},delivery:{type:"pickup",address:""},customer:{name:"Staging synthetic",phone:"",telegram:"",instagram:"",other:"only synthetic test",preferred:[]},display:{perDay:215,total:1290,days:7}};
  try {
   const ui="http://127.0.0.1:"+(http.address() as AddressInfo).port+"/api/order-intake";
   const sendCheckout=(x:unknown)=>fetch(ui,{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(x)});
   const first=await sendCheckout(input);expect(first.status).toBe(202);
   const result=await first.json() as {orderId:string;total:number};expect(result.total).toBe(1290);
   const dup=await sendCheckout(input);expect(dup.status).toBe(200);expect(await dup.json()).toMatchObject({orderId:result.orderId,duplicate:true});
   expect((await sendCheckout({...input,display:{...input.display,total:1}})).status).toBe(409);
   expect(await sender.sendOne()).toBe("queued");expect(sender.readStatus(result.orderId).attempts).toBe(1);
   sender.close();sender=new StagingSender(params);now+=60000;
   expect(await sender.sendOne()).toBe("delivered");expect(sender.readStatus(result.orderId).attempts).toBe(2);
   expect(bodies[0]).toEqual(bodies[1]);expect(deliveries[0]).not.toBe(deliveries[1]);
   const inbox=await pool.query("SELECT id, status, payload_digest, raw_body FROM site_integration.inbox WHERE external_order_id=$1",[result.orderId]);
   expect(inbox.rowCount).toBe(1);expect(inbox.rows[0].status).toBe("received");expect(inbox.rows[0].payload_digest).toBe(createHash("sha256").update(bodies[0]!).digest("hex"));
   const id=inbox.rows[0].id;
   expect(await wiring.siteIntegration.service.createWorker().processOne()).toBe("ready_for_import");
   expect(await wiring.siteIntegration.service.createImportWorker().processOne()).toBe("imported");
   expect(await wiring.siteIntegration.service.createImportWorker().processOne()).toBe("idle");
   const projectId=(await wiring.projects.service.findProjectIdBySiteImport(id))!;
   expect((await wiring.projects.service.getProject(projectId))?.status).toBe("draft");
   expect((await pool.query("SELECT count(*)::int AS n FROM projects.projects WHERE source_import_id=$1",[id])).rows[0].n).toBe(1);
   const requested=await wiring.projects.service.listRequestedEquipment(projectId);
   expect(requested.map(x=>x.requestedQuantity).sort((a,b)=>a-b)).toEqual([1,1,4]);
   const signed=(await pool.query("SELECT subtotal,quoted_total,lines FROM site_integration.quote_snapshots WHERE inbox_id=$1",[id])).rows[0];
   expect(signed.subtotal).toBe("1505.00");expect(signed.quoted_total).toBe("1290.00");expect(signed.lines).toHaveLength(3);
   const counts=await pool.query("SELECT (SELECT count(*)::int FROM projects.reservations WHERE project_id=$1) AS bookings,(SELECT count(*)::int FROM finance.project_estimate_lines WHERE project_id=$1) AS estimate",[projectId]);
   expect(counts.rows[0]).toEqual({bookings:0,estimate:0});
   const owner=await caller(wiring,[...ALL_PERMISSIONS]);
   const res=await request(owner,"GET","/api/site-orders/"+id+"/conversion");expect(res.statusCode,res.body).toBe(200);
   const preview=res.json() as SiteConversionPreviewDTO;
   expect(preview.canConvert).toBe(true);expect(preview.quoteTotalEUR).toBe(1290);expect(preview.lines.map(x=>x.quantity).sort((a,b)=>a-b)).toEqual([1,1,4]);
   expect(preview.lines.reduce((a,x)=>a+x.priceEUR,0)).toBe(1505);
   const confirmed=await request(owner,"POST","/api/site-orders/"+id+"/convert",{version:preview.version,fingerprint:preview.fingerprint,supplierCostsEUR:{},acknowledgeSupplierPlanning:false});
   expect(confirmed.statusCode,confirmed.body).toBe(200);
   const invoice=await request(owner,"GET","/api/projects/"+projectId+"/invoice");
   expect(invoice.statusCode,invoice.body).toBe(200);expect(invoice.json()).toMatchObject({invoiceEUR:1290});
  }finally{await new Promise<void>(resolve=>http.close(()=>resolve()));sender.close();rmSync(dir,{recursive:true,force:true})}
 },60000);
});
