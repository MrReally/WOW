import { createHmac, randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import Fastify from "fastify";
import type { Projects } from "@sever/contracts";
import { ALL_PERMISSIONS } from "@sever/contracts";
import { env } from "../src/env.js";
import { pool } from "../src/core/db.js";
import { SiteWritesDisabledError, assertSiteWriteDatabase } from "../src/core/siteWriteGate.js";
import { runMigrations } from "../src/core/migrate.js";
import { createModules } from "../src/registry.js";
import { createSiteIntegrationService } from "../src/modules/siteIntegration/service.js";
import { registerSiteIntegrationRoutes } from "../src/modules/siteIntegration/routes.js";
import { createSiteIntegrationWorker } from "../src/modules/siteIntegration/worker.js";
import { createProjectSiteConversion } from "../src/modules/projects/siteConversion.js";
import { importSiteDraft } from "../src/modules/projects/siteDraft.js";
import { writeSiteEstimate } from "../src/modules/finance/index.js";
import { caller, receive, siteOrder, siteTestApp } from "./siteOrderFixtures.js";

it("refuses production site writes despite valid signed test request, secret and all flags, leaving ordinary projects alone", async () => {
  await runMigrations();
  const wiring = createModules(), {app,request} = siteTestApp(wiring);
  const owner = await caller(wiring,[...ALL_PERMISSIONS]);
  const id = await receive(wiring), payload = siteOrder();
  await pool.query("UPDATE site_integration.inbox SET status='needs_review',last_error='unknown_product_mapping',review_reasons=ARRAY['unknown_product'] WHERE id=$1",[id]);
  const row = async()=> (await pool.query("SELECT to_jsonb(i) AS record FROM site_integration.inbox i WHERE id=$1",[id])).rows[0];
  const before = await row(), readBefore = await request(owner,"GET","/api/site-orders/"+id);
  expect(readBefore.statusCode).toBe(200);
  const version=readBefore.json().version;
  const counts=async()=> (await pool.query("SELECT (SELECT count(*)::int FROM site_integration.inbox) AS inbox,(SELECT count(*)::int FROM site_integration.review_actions) AS actions,(SELECT count(*)::int FROM projects.projects) AS projects,(SELECT count(*)::int FROM finance.project_estimate_lines) AS lines")).rows[0];
  const prior = await counts();
  const mode = env.nodeEnv, secret=env.siteWebhook.testSecret, flags={...env.siteWorker};
  env.nodeEnv="production"; env.siteWebhook.testSecret="synthetic-dark-test-key"; Object.assign(env.siteWorker,{enabled:true,importEnabled:true,conversionEnabled:true});
  const raw=Buffer.from(JSON.stringify(payload)), stamp=String(Math.floor(Date.now()/1000));
  const headers={"content-type":"application/json","x-sever-event":"order.created","x-sever-delivery":randomUUID(),"x-sever-timestamp":stamp,"x-sever-signature":"sha256="+createHmac("sha256",env.siteWebhook.testSecret).update(stamp).update(".").update(raw).digest("hex")};
  try {
    const rejected=await app.inject({method:"POST",url:"/api/integrations/site/webhook",headers,payload:raw});
    expect(rejected.statusCode).toBe(403); expect(rejected.json().error.code).toBe("site_webhook_environment_disabled");
    expect((await app.inject({method:"POST",url:"/api/integrations/site/webhook",headers:{...headers,"x-sever-signature":"sha256="+"0".repeat(64)},payload:raw})).statusCode).toBe(401);
    await expect(wiring.siteIntegration.service.receiveWebhook({deliveryId:randomUUID(),payload,rawBody:raw})).rejects.toBeInstanceOf(SiteWritesDisabledError);
    await expect(wiring.siteIntegration.service.createWorker().processOne()).rejects.toBeInstanceOf(SiteWritesDisabledError);
    await expect(wiring.siteIntegration.service.createImportWorker().processOne()).rejects.toBeInstanceOf(SiteWritesDisabledError);
    await expect(wiring.siteIntegration.service.importApprovedMappings({})).rejects.toBeInstanceOf(SiteWritesDisabledError);
    const draft={equipment:[{}]} as Projects.ImportSiteDraftInput;
    await expect(importSiteDraft(draft,"synthetic")).rejects.toBeInstanceOf(SiteWritesDisabledError);
    const never=vi.fn();
    const writer=createProjectSiteConversion({lockModels:never,availability:never,reserve:never,contractor:never});
    const input={projectId:randomUUID(),draft,prices:{}};
    await expect(writer.lockWrites(pool,input)).rejects.toBeInstanceOf(SiteWritesDisabledError);
    await expect(writer.save(pool,input,{lines:[],blockers:[]},[],{})).rejects.toBeInstanceOf(SiteWritesDisabledError);
    expect(never).not.toHaveBeenCalled();
    await expect(writeSiteEstimate(pool,randomUUID(),[],0,0)).rejects.toBeInstanceOf(SiteWritesDisabledError);
    expect((await request(owner,"GET","/api/site-orders/summary")).json()).toEqual({enabled:false,needsAttention:0});
    expect((await request(owner,"POST","/api/site-orders/"+id+"/retry",{version})).statusCode).toBe(404);
    expect((await request(owner,"POST","/api/site-orders/"+id+"/dismiss",{version,reason:"synthetic"})).statusCode).toBe(404);
    expect((await request(owner,"POST","/api/site-orders/"+id+"/convert",{version,fingerprint:"a".repeat(64),supplierCostsEUR:{},acknowledgeSupplierPlanning:true})).statusCode).toBe(404);
    expect(await row()).toEqual(before); expect(await counts()).toEqual(prior);
    // A normal client/project path must stay usable in the same production-mode wiring.
    const client=await wiring.projects.service.createClient({name:"ordinary dark QA"});
    const project=await wiring.projects.service.createProject({name:"ordinary dark QA",clientId:client.id});
    expect((await request(owner,"GET","/api/projects/"+project.id)).statusCode).toBe(200);
  } finally { env.nodeEnv=mode;env.siteWebhook.testSecret=secret;Object.assign(env.siteWorker,flags);await app.close(); }
}, 60_000);

it("checks actual connection identity for webhook and worker when node environment is not production",async()=>{
  const query=vi.fn(async(sql:string)=>sql==="SELECT current_database() AS name"?{rowCount:1,rows:[{name:"sever"}]}:{rowCount:0,rows:[]});
  const fake={query,connect:async()=>({query,release:()=>undefined})} as never;
  const payload=siteOrder(), rawBody=Buffer.from(JSON.stringify(payload));
  await expect(assertSiteWriteDatabase(fake)).rejects.toBeInstanceOf(SiteWritesDisabledError);
  await expect(createSiteIntegrationService(fake).receiveWebhook({deliveryId:randomUUID(),payload,rawBody})).rejects.toBeInstanceOf(SiteWritesDisabledError);
  const handler={preflight:vi.fn()};
  await expect(createSiteIntegrationWorker(fake,handler).processOne()).rejects.toBeInstanceOf(SiteWritesDisabledError);
  expect(handler.preflight).not.toHaveBeenCalled();
  const sql=query.mock.calls.map(x=>x[0]);expect(sql.every(x=>x==="SELECT current_database() AS name"||x==="BEGIN"||x==="ROLLBACK")).toBe(true);
  const app=Fastify();
  registerSiteIntegrationRoutes(app,createSiteIntegrationService(fake));
  const stamp=String(Math.floor(Date.now()/1000)), old=env.siteWebhook.testSecret;env.siteWebhook.testSecret="synthetic-dark-key";
  try{const res=await app.inject({method:"POST",url:"/api/integrations/site/webhook",payload:rawBody,headers:{"content-type":"application/json","x-sever-event":"order.created","x-sever-delivery":randomUUID(),"x-sever-timestamp":stamp,"x-sever-signature":"sha256="+createHmac("sha256",env.siteWebhook.testSecret).update(stamp).update(".").update(rawBody).digest("hex")}});expect(res.statusCode).toBe(403);expect(res.json().error.code).toBe("site_webhook_environment_disabled");}
  finally{env.siteWebhook.testSecret=old;await app.close();}
  // A failed identity query must stop before claim/insert, not fall back to the configured URL.
  const uncertainQueries:string[]=[];
  const uncertainQuery=async(sql:string)=>{uncertainQueries.push(sql);if(sql==="SELECT current_database() AS name")throw new Error("identity unavailable");return {rowCount:0,rows:[]};};
  const uncertain={query:uncertainQuery,connect:async()=>({query:uncertainQuery,release:()=>undefined})} as never;
  await expect(createSiteIntegrationWorker(uncertain,handler).processOne()).rejects.toThrow("identity unavailable");
  await expect(createSiteIntegrationService(uncertain).receiveWebhook({deliveryId:randomUUID(),payload,rawBody})).rejects.toThrow("identity unavailable");
  expect(uncertainQueries).toEqual(["BEGIN","SELECT current_database() AS name","ROLLBACK","BEGIN","SELECT current_database() AS name","ROLLBACK"]);
  expect(handler.preflight).not.toHaveBeenCalled();
});
