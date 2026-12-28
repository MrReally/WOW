import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll,beforeAll,describe,expect,it } from "vitest";
import type { AuthContext,Finance,Permission } from "@sever/contracts";
import { pool,closePool } from "../src/core/db.js";
import { EventBus } from "../src/core/eventBus.js";
import { runMigrations } from "../src/core/migrate.js";
import { createModules } from "../src/registry.js";
import { registerFinanceRoutes } from "../src/modules/finance/routes.js";

const wiring=createModules(new EventBus());
const {projects,finance,billing,equipment,people}=wiring;
const actor=randomUUID();
const app=Fastify();
let permissions:Permission[]=["finance.manage","finance.manual_cost.reconcile"];
const defaultPermissions=()=>{permissions=["finance.manage","finance.manual_cost.reconcile"];};
app.setErrorHandler((e,_req,reply)=>reply.code((e as {status?:number}).status??400).send({message:e.message}));
registerFinanceRoutes(app,{auth:async()=>({userId:actor,permissions,isOwner:false,operationsShowAllProjects:true} as AuthContext)},finance.service,wiring.authorizeFinanceProject);
beforeAll(async()=>{await runMigrations();await people.service.ensureDefaultRoles();});
afterAll(async()=>{await app.close();await closePool();});
async function createProject(name:string,price=100,cost=40){
  const client=await projects.service.createClient({name:"TEST "+randomUUID()});
  const p=await projects.service.createProject({name:"TEST "+name,clientId:client.id});
  const account=await finance.service.createAccount({name:"TEST EUR "+randomUUID(),currency:"EUR"});
  const [line]=await finance.service.replaceProjectEstimateLines(p.id,[{source:"manual",section:"Delivery",name:"Delivery",qty:1,priceEUR:price,costEUR:cost}]);
  return {p,account,line:line!};
}
const getLine=async(projectId:string,lineId:string)=>(await finance.service.listProjectEstimateLines(projectId)).find(l=>l.id===lineId)!;
const balance=async(id:string)=>(await finance.service.listAccounts()).find(a=>a.id===id)!.balance;
const status=async(id:string)=>(await projects.service.getProject(id))?.status;
const body=(line:Finance.ProjectEstimateLineDTO,operation:Finance.ManualCostAction)=>({requestKey:randomUUID(),expectedVersion:line.manualCost!.version,expectedUpdatedAt:line.updatedAt,operation});
const post=(project:string,line:string,payload:object)=>app.inject({method:"POST",url:`/api/projects/${project}/estimate-lines/${line}/cost-reconciliation`,payload});
const reconciled=async(p:string,l:string,operation:Finance.ManualCostAction)=>{
  const resp=await post(p,l,body(await getLine(p,l),operation));
  expect(resp.statusCode,resp.body).toBe(200);
  return resp.json<Finance.ManualCostDTO>();
};
const income=(p:string,accountId:string,amount:number)=>finance.service.createTransaction({accountId,projectId:p,kind:"income",category:"prepayment",amount,currency:"EUR"});
const close=async(id:string)=>{await projects.service.setOperationStage(id,"return");await projects.service.completeWarehouseTurnover(id);};
describe("manual expense reconciliation",()=>{
  it("a quote and close never debit cash; partial and final replace plan, retries, currency and audit",async()=>{
    defaultPermissions();
    const {p,account,line}=await createProject("manual");
    expect(p.startsAt).toBeNull();expect(p.endsAt).toBeNull();
    expect(await balance(account.id)).toBe(0);
    expect(await finance.service.listTransactions({projectId:p.id})).toHaveLength(0);
    expect(await billing.projectInvoice(p.id)).toMatchObject({invoiceEUR:100,costEUR:40,profitEUR:60});
    await income(p.id,account.id,100);await close(p.id);
    expect(await status(p.id)).toBe("awaiting_payouts");
    expect(await balance(account.id)).toBe(100);
    const partial=body(line,{action:"post",accountId:account.id,currency:"EUR",amount:10,final:false});
    permissions=["finance.manage"];
    expect((await post(p.id,line.id,partial)).statusCode).toBe(403);
    permissions=["finance.manual_cost.reconcile"];
    expect((await post(p.id,line.id,partial)).statusCode).toBe(403);
    defaultPermissions();
    const repeated=await Promise.all([post(p.id,line.id,partial),post(p.id,line.id,partial)]);
    expect(repeated.map(r=>r.statusCode)).toEqual([200,200]);
    expect((await post(p.id,line.id,{...partial,operation:{...partial.operation,amount:99}})).statusCode).toBe(409);
    expect(await balance(account.id)).toBe(90);
    permissions=["operations.finance.view","operations.finance.manage","operations.payroll.manage"];
    const opJournal=await app.inject({method:"GET",url:`/api/finance/transactions?projectId=${p.id}`});
    expect(opJournal.statusCode).toBe(200);expect(opJournal.json()).toHaveLength(1);
    expect((await app.inject({method:"GET",url:`/api/projects/${p.id}/estimate-lines`})).statusCode).toBe(403);
    expect((await post(p.id,line.id,partial)).statusCode).toBe(403);defaultPermissions();
    expect(await getLine(p.id,line.id)).toMatchObject({manualCost:{status:"partial",actualEUR:10,effectiveEUR:40,version:1}});
    expect(await billing.projectInvoice(p.id)).toMatchObject({invoiceEUR:100,costEUR:40,profitEUR:60});
    expect((await post(p.id,line.id,{...partial,requestKey:randomUUID()})).statusCode).toBe(409);
    const rsd=await finance.service.createAccount({name:"TEST RSD "+randomUUID(),currency:"RSD"});
    await finance.service.setFxRate("RSD",0.01);
    const latest=await getLine(p.id,line.id);
    expect((await post(p.id,line.id,body(latest,{action:"post",accountId:rsd.id,currency:"EUR",amount:15,final:true}))).statusCode).toBe(400);
    expect(await balance(rsd.id)).toBe(0);
    const final=await reconciled(p.id,line.id,{action:"post",accountId:rsd.id,currency:"RSD",amount:2000,final:true});
    expect(final).toMatchObject({status:"confirmed",actualEUR:30,effectiveEUR:30,version:2});
    expect(await balance(rsd.id)).toBe(-2000);
    expect(await status(p.id)).toBe("completed");
    expect(await billing.projectInvoice(p.id)).toMatchObject({invoiceEUR:100,costEUR:30,profitEUR:70});
    const afterSave=await finance.service.replaceProjectEstimateLines(p.id,[{source:"manual",section:"Other",name:"Additional price only",qty:1,priceEUR:0,costEUR:0},{...(await getLine(p.id,line.id)),comment:"Rename safely"}]);
    expect(afterSave[1]).toMatchObject({id:line.id,manualCost:{status:"confirmed",actualEUR:30,effectiveEUR:30}});
    expect(await billing.projectInvoice(p.id)).toMatchObject({costEUR:30,invoiceEUR:100});
    const journal=await finance.service.listTransactions({projectId:p.id});
    expect(journal.filter(t=>t.estimateLineId===line.id)).toHaveLength(2);
    const events=await pool.query("SELECT actor_id,input FROM finance.manual_cost_events WHERE line_id=$1",[line.id]);
    expect(events.rows).toHaveLength(2);expect(events.rows.every(e=>e.actor_id===actor)).toBe(true);
    await expect(finance.service.replaceProjectEstimateLines(p.id,[])).rejects.toThrow();
    const t=journal.find(t=>t.estimateLineId===line.id&&t.currency==="EUR")!;
    permissions=["finance.manage"];
    expect((await app.inject({method:"PATCH",url:`/api/finance/transactions/${t.id}`,payload:{accountId:account.id,amount:12}})).statusCode).toBe(403);
    defaultPermissions();
    const corrected=await app.inject({method:"PATCH",url:`/api/finance/transactions/${t.id}`,payload:{accountId:account.id,amount:12}});
    expect(corrected.statusCode,corrected.body).toBe(200);
    expect(corrected.json().estimateLineId).toBe(line.id);
    expect(await balance(account.id)).toBe(88);
    expect(await billing.projectInvoice(p.id)).toMatchObject({invoiceEUR:100,costEUR:40});
    expect(await status(p.id)).toBe("awaiting_payouts");
    expect(await reconciled(p.id,line.id,{action:"finish"})).toMatchObject({status:"confirmed",actualEUR:32,effectiveEUR:32});
    const correctedId=corrected.json().id;
    expect((await app.inject({method:"POST",url:`/api/finance/transactions/${correctedId}/void`,payload:{}})).statusCode).toBe(200);
    expect(await balance(account.id)).toBe(100);
    expect(await status(p.id)).toBe("awaiting_payouts");
    expect(await getLine(p.id,line.id)).toMatchObject({manualCost:{status:"partial",actualEUR:20,effectiveEUR:40}});
    expect(await reconciled(p.id,line.id,{action:"finish"})).toMatchObject({status:"confirmed",actualEUR:20,effectiveEUR:20});
    expect(await status(p.id)).toBe("completed");
  });
  it("explicit linking and unlinking existing expense never moves cash, no-cost is explicit",async()=>{
    defaultPermissions();
    const {p,account,line}=await createProject("link");
    await income(p.id,account.id,100);await close(p.id);
    const expense=await finance.service.createTransaction({accountId:account.id,projectId:p.id,kind:"expense",category:"other",amount:35,currency:"EUR",note:"Existing taxi",createdByUserId:actor});
    expect(await balance(account.id)).toBe(65);
    const generic=await finance.service.linkTransactionProject(expense.id,{projectId:p.id,expectedProjectId:p.id,expectedUpdatedAt:expense.updatedAt,includedInEstimate:true},actor);
    expect(generic.includedInEstimate).toBe(true);
    expect(await reconciled(p.id,line.id,{action:"link",transactionId:expense.id,final:false})).toMatchObject({status:"partial",actualEUR:35,effectiveEUR:40});
    expect(await balance(account.id)).toBe(65);
    expect(await reconciled(p.id,line.id,{action:"unlink",transactionId:expense.id,note:"Wrong row"})).toMatchObject({status:"pending",actualEUR:0});
    expect((await finance.service.listTransactions({projectId:p.id})).find(t=>t.id===expense.id)).toMatchObject({includedInEstimate:true,estimateLineId:null});
    expect(await balance(account.id)).toBe(65);
    expect(await reconciled(p.id,line.id,{action:"link",transactionId:expense.id,final:true})).toMatchObject({status:"confirmed",actualEUR:35,effectiveEUR:35});
    expect(await billing.projectInvoice(p.id)).toMatchObject({costEUR:35,invoiceEUR:100});
    expect(await balance(account.id)).toBe(65);
    await reconciled(p.id,line.id,{action:"reopen"});
    expect(await status(p.id)).toBe("awaiting_payouts");
    expect((await post(p.id,line.id,body(await getLine(p.id,line.id),{action:"no_cost"}))).statusCode).toBe(400);
    const second=await createProject("no actual");
    await income(second.p.id,second.account.id,100);await close(second.p.id);
    expect(await reconciled(second.p.id,second.line.id,{action:"no_cost"})).toMatchObject({status:"no_cost",effectiveEUR:0});
    expect(await balance(second.account.id)).toBe(100);
    expect(await status(second.p.id)).toBe("completed");
  });
  it("combined hidden roles keep planned combined cost, validate underlying payouts, not new expense",async()=>{
    defaultPermissions();
    const {p,account}=await createProject("combined");
    const role=await projects.service.createProjectRole({projectId:p.id,title:"Crew",requiredCount:1,rateEUR:30});
    const techRole=(await people.service.getRoleByName("Монтажник"))!;
    const tech=(await people.service.create({displayName:"TEST "+randomUUID(),roleId:techRole.id,telegramId:"tg-"+randomUUID()})).user;
    const a=await projects.service.addAssignment({projectId:p.id,roleId:role.id,userId:tech.id});
    const lines=await finance.service.replaceProjectEstimateLines(p.id,[
      {source:"labor",sourceRefId:role.id,section:"Crew",name:"Crew",qty:1,priceEUR:30,costEUR:30,hidden:true},
      {source:"manual",section:"Crew",name:"Combined",qty:1,priceEUR:50,costEUR:30},
      {source:"manual",section:"Delivery",name:"Taxi",qty:1,priceEUR:50,costEUR:20},
    ]);
    const hidden=lines[0]!,combined=lines[1]!,delivery=lines[2]!;
    expect(hidden.hidden).toBe(true);
    await income(p.id,account.id,100);await close(p.id);
    expect((await post(p.id,combined.id,body(combined,{action:"covered",note:"Crew role"}))).statusCode).toBe(400);
    await finance.service.createTransaction({accountId:account.id,projectId:p.id,assignmentId:a.id,kind:"expense",category:"salary",amount:30,currency:"EUR"});
    expect(await reconciled(p.id,combined.id,{action:"covered",note:"Hidden Crew fully paid"})).toMatchObject({status:"covered",effectiveEUR:30,actualEUR:0});
    expect(await status(p.id)).toBe("awaiting_payouts");
    await reconciled(p.id,delivery.id,{action:"post",accountId:account.id,currency:"EUR",amount:15,final:true});
    expect(await billing.projectInvoice(p.id)).toMatchObject({invoiceEUR:100,costEUR:45,profitEUR:55});
    expect(await balance(account.id)).toBe(55);
    expect(await status(p.id)).toBe("completed");
  });
});



