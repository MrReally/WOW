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
  it("uses untouched decor and delivery plans without fictitious payments or blocking old awaiting projects",async()=>{
    defaultPermissions();
    const {p,account}=await createProject("untracked plan");
    const [decor,delivery]=await finance.service.replaceProjectEstimateLines(p.id,[
      {source:"manual",section:"Decor",name:"Decor",qty:1,priceEUR:400,costEUR:200},
      {source:"manual",section:"Delivery",name:"Delivery",qty:1,priceEUR:100,costEUR:40},
    ]);
    expect(decor!.manualCost).toMatchObject({status:"planned",actualEUR:0,actualCount:0,effectiveEUR:200,version:0});
    expect(delivery!.manualCost).toMatchObject({status:"planned",actualEUR:0,actualCount:0,effectiveEUR:40});
    expect(await finance.service.listTransactions({projectId:p.id})).toHaveLength(0);
    expect(await billing.projectInvoice(p.id)).toMatchObject({invoiceEUR:500,costEUR:240,profitEUR:260,dueEUR:500});
    await income(p.id,account.id,500);await close(p.id);
    expect(await status(p.id)).toBe("completed");
    expect(await balance(account.id)).toBe(500);
    expect(await finance.service.listTransactions({projectId:p.id})).toHaveLength(1);
    expect(await finance.service.listTransportDebts()).not.toContainEqual(expect.objectContaining({projectId:p.id}));
    // Simulate old status under the previous calculation, in the test DB only.
    await pool.query("UPDATE projects.projects SET status='awaiting_payouts' WHERE id=$1",[p.id]);
    await wiring.reconcileSettledProjects();
    expect(await status(p.id)).toBe("completed");
    expect(await balance(account.id)).toBe(500);
    expect((await pool.query("SELECT 1 FROM finance.manual_cost_states WHERE project_id=$1",[p.id])).rowCount).toBe(0);
    expect((await pool.query("SELECT 1 FROM finance.manual_cost_events WHERE project_id=$1",[p.id])).rowCount).toBe(0);
  });
  it("keeps a started manual expense tracked after the last linked cash is voided, until explicitly finalized",async()=>{
    defaultPermissions();
    const {p,account,line}=await createProject("void last fact");
    await income(p.id,account.id,100);await close(p.id);
    expect(await status(p.id)).toBe("completed");
    expect(await reconciled(p.id,line.id,{action:"post",accountId:account.id,currency:"EUR",amount:15,final:true})).toMatchObject({status:"confirmed",effectiveEUR:15});
    const fact=(await finance.service.listTransactions({projectId:p.id})).find(t=>t.estimateLineId===line.id)!;
    expect(await balance(account.id)).toBe(85);
    const voided=await app.inject({method:"POST",url:`/api/finance/transactions/${fact.id}/void`,payload:{}});
    expect(voided.statusCode,voided.body).toBe(200);
    expect(await getLine(p.id,line.id)).toMatchObject({manualCost:{status:"pending",actualEUR:0,effectiveEUR:40}});
    expect(await status(p.id)).toBe("awaiting_payouts");
    expect(await balance(account.id)).toBe(100);
    expect(await reconciled(p.id,line.id,{action:"no_cost"})).toMatchObject({status:"no_cost",effectiveEUR:0});
    expect(await status(p.id)).toBe("completed");
    await reconciled(p.id,line.id,{action:"reopen",note:"Review reopened"});
    expect(await status(p.id)).toBe("awaiting_payouts");
    expect(await getLine(p.id,line.id)).toMatchObject({manualCost:{status:"pending",actualEUR:0,effectiveEUR:40}});
  });
  it("tracks only delivery with actual trips, retaining decor plan and explicit review after last trip removal",async()=>{
    defaultPermissions();
    const {p,account}=await createProject("mixed plans");
    const [decor,line]=await finance.service.replaceProjectEstimateLines(p.id,[
      {source:"manual",section:"Decor",name:"Decor",qty:1,priceEUR:100,costEUR:20},
      {source:"manual",section:"Delivery",name:"Delivery",qty:1,priceEUR:100,costEUR:40},
    ]) as [Finance.ProjectEstimateLineDTO,Finance.ProjectEstimateLineDTO];
    await income(p.id,account.id,200);await close(p.id);
    const fact=await reconciled(p.id,line.id,{action:"transport_add",fact:{kind:"taxi",date:"2027-01-01",direction:"outbound",settlement:"owed",amount:10,currency:"EUR",payee:"TEST"}});
    expect(fact).toMatchObject({status:"partial",transportOwedEUR:10});
    expect(await status(p.id)).toBe("awaiting_payouts");
    expect(await getLine(p.id,decor.id)).toMatchObject({manualCost:{status:"planned",effectiveEUR:20,actualEUR:0}});
    expect((await post(p.id,line.id,body(await getLine(p.id,line.id),{action:"finish"}))).statusCode).toBe(400);
    await reconciled(p.id,line.id,{action:"transport_remove",factId:fact.transportFacts![0]!.id,note:"Test correction"});
    expect(await status(p.id)).toBe("awaiting_payouts");
    expect(await getLine(p.id,line.id)).toMatchObject({manualCost:{status:"pending",actualEUR:0,transportOwedEUR:0,effectiveEUR:40}});
    expect(await reconciled(p.id,line.id,{action:"no_cost"})).toMatchObject({status:"no_cost",effectiveEUR:0});
    expect(await status(p.id)).toBe("completed");
    expect(await billing.projectInvoice(p.id)).toMatchObject({costEUR:20,invoiceEUR:200});
    expect(await balance(account.id)).toBe(200);
  });
  it("records mixed delivery legs and due amounts, links the actual payment without a second cash debit, and preserves the quote",async()=>{
    defaultPermissions();
    const {p,account,line}=await createProject("transport mixed");
    await income(p.id,account.id,100);await close(p.id);
    const rsd=await finance.service.createAccount({name:"TEST RSD "+randomUUID(),currency:"RSD"});
    await finance.service.setFxRate("RSD",0.01);
    const base={date:"2027-01-01",direction:"outbound" as const};
    expect((await post(p.id,line.id,body(line,{action:"transport_add",fact:{...base,kind:"own_car",settlement:"owed",currency:"RSD",amount:100}}))).statusCode).toBe(400);
    const internal=await reconciled(p.id,line.id,{action:"transport_add",fact:{...base,kind:"own_car",settlement:"internal",currency:"EUR",amount:5,note:"Depreciation"}});
    expect(internal).toMatchObject({actualEUR:0,transportNonCashEUR:5,transportOwedEUR:0,effectiveEUR:40,status:"partial"});
    expect(await balance(account.id)).toBe(100);
    const owed=await reconciled(p.id,line.id,{action:"transport_add",fact:{...base,direction:"return",kind:"external_carrier",settlement:"owed",currency:"RSD",amount:1000,payee:"TEST carrier"}});
    const fact=owed.transportFacts!.find(f=>f.settlement==="owed")!;
    expect((await pool.query("SELECT input->>'action' AS action FROM finance.manual_cost_events WHERE request_key=$1",[fact.id])).rows).toEqual([{action:"transport_add"}]);
    expect(await finance.service.listTransportDebts()).toContainEqual(expect.objectContaining({projectId:p.id,lineId:line.id,id:fact.id,payee:"TEST carrier",amount:1000,currency:"RSD"}));
    expect(owed).toMatchObject({transportNonCashEUR:15,transportOwedEUR:10,actualEUR:0});
    expect(await balance(rsd.id)).toBe(0);
    expect((await post(p.id,line.id,body(await getLine(p.id,line.id),{action:"finish"}))).statusCode).toBe(400);
    const receipt=await finance.service.createTransaction({accountId:rsd.id,projectId:p.id,kind:"expense",category:"other",amount:1000,currency:"RSD",note:"TEST already paid"});
    const pending=await getLine(p.id,line.id);
    expect((await post(p.id,line.id,body(pending,{action:"transport_pay",factId:fact.id,payment:{accountId:rsd.id}}))).statusCode).toBe(400);
    const pay=body(pending,{action:"transport_pay",factId:fact.id,payment:{transactionId:receipt.id}});
    expect((await post(p.id,line.id,pay)).statusCode).toBe(200);
    expect((await post(p.id,line.id,pay)).statusCode).toBe(200);
    expect(await balance(rsd.id)).toBe(-1000);
    expect(await finance.service.listTransportDebts()).not.toContainEqual(expect.objectContaining({id:fact.id}));
    expect((await reconciled(p.id,line.id,{action:"finish"}))).toMatchObject({actualEUR:10,transportNonCashEUR:5,transportOwedEUR:0,effectiveEUR:15,status:"confirmed"});
    expect(await billing.projectInvoice(p.id)).toMatchObject({invoiceEUR:100,costEUR:15,profitEUR:85});
    expect(await status(p.id)).toBe("completed");
    expect((await getLine(p.id,line.id)).costEUR).toBe(40);
    expect((await app.inject({method:"POST",url:`/api/finance/transactions/${receipt.id}/void`,payload:{}})).statusCode).toBe(400);
  });
  it("records a role-covered courier separately without a second debt or expense, and handles an already paid taxi",async()=>{
    defaultPermissions();
    const {p,account}=await createProject("transport crew");
    const role=await projects.service.createProjectRole({projectId:p.id,title:"Courier",requiredCount:1,rateEUR:20});
    const lines=await finance.service.replaceProjectEstimateLines(p.id,[{source:"labor",sourceRefId:role.id,section:"Crew",name:"Courier",qty:1,priceEUR:0,costEUR:20},{source:"manual",section:"Delivery",name:"Delivery",qty:1,priceEUR:60,costEUR:30}]);
    const [crew,line]=lines as [Finance.ProjectEstimateLineDTO,Finance.ProjectEstimateLineDTO];
    const base={date:"2027-01-01",direction:"round_trip" as const};
    const covered=await reconciled(p.id,line.id,{action:"transport_add",fact:{...base,kind:"team_courier",settlement:"covered",sourceLineId:crew.id}});
    expect(covered).toMatchObject({actualEUR:0,transportNonCashEUR:0,transportOwedEUR:0});
    expect(covered.transportFacts).toContainEqual(expect.objectContaining({kind:"team_courier",settlement:"covered",amountEUR:20,linkedValid:true}));
    const receipt=await finance.service.createTransaction({accountId:account.id,projectId:p.id,kind:"expense",category:"other",amount:12,currency:"EUR"});
    const latest=await getLine(p.id,line.id);
    expect((await post(p.id,line.id,body(latest,{action:"transport_add",fact:{...base,kind:"taxi",settlement:"owed",currency:"EUR",amount:12}}))).statusCode).toBe(400);
    const act=await reconciled(p.id,line.id,{action:"transport_add",fact:{...base,kind:"taxi",settlement:"paid",transactionId:receipt.id}});
    expect(act).toMatchObject({actualEUR:12,transportOwedEUR:0,effectiveEUR:30});
    expect(await balance(account.id)).toBe(-12);
    expect(await reconciled(p.id,line.id,{action:"finish"})).toMatchObject({effectiveEUR:12,status:"confirmed"});
    expect(await billing.projectInvoice(p.id)).toMatchObject({invoiceEUR:60,costEUR:32});
    const paid=act.transportFacts!.find(f=>f.settlement==="paid")!;
    await reconciled(p.id,line.id,{action:"reopen"});
    expect(await reconciled(p.id,line.id,{action:"transport_remove",factId:paid.id,note:"Correct classification"})).toMatchObject({actualEUR:12});
    expect(await balance(account.id)).toBe(-12);
  });
  it("settles a transport payable from the selected native currency account exactly once",async()=>{
    defaultPermissions();
    const {p,account,line}=await createProject("transport payment");
    const due=await reconciled(p.id,line.id,{action:"transport_add",fact:{kind:"manual_courier",settlement:"owed",amount:18,currency:"EUR",date:"2027-01-01",direction:"outbound"}});
    const f=due.transportFacts![0]!;
    const input=body(await getLine(p.id,line.id),{action:"transport_pay",factId:f.id,payment:{accountId:account.id}});
    const paid=await Promise.all([post(p.id,line.id,input),post(p.id,line.id,input)]);
    expect(paid.map(r=>r.statusCode)).toEqual([200,200]);
    expect(await balance(account.id)).toBe(-18);
    expect((await finance.service.listTransactions({projectId:p.id})).filter(t=>t.kind==="expense")).toHaveLength(1);
    expect((await getLine(p.id,line.id)).manualCost).toMatchObject({actualEUR:18,transportNonCashEUR:0,transportOwedEUR:0});
    permissions=["operations.finance.view"];
    expect((await app.inject({method:"GET",url:"/api/finance/transport-debts"})).statusCode).toBe(403);
    defaultPermissions();
    expect((await app.inject({method:"GET",url:"/api/finance/transport-debts"})).statusCode).toBe(200);
  });
  it("warns about a same-amount team payment instead of silently recording another courier debt",async()=>{
    defaultPermissions();
    const {p,account,line}=await createProject("transport existing payroll");
    const role=await projects.service.createProjectRole({projectId:p.id,title:"Courier",requiredCount:1,rateEUR:15});
    const techRole=(await people.service.getRoleByName("Монтажник"))!;
    const tech=(await people.service.create({displayName:"TEST "+randomUUID(),roleId:techRole.id,telegramId:"tg-"+randomUUID()})).user;
    const assignment=await projects.service.addAssignment({projectId:p.id,roleId:role.id,userId:tech.id});
    const payroll=await finance.service.createTransaction({accountId:account.id,projectId:p.id,assignmentId:assignment.id,kind:"expense",category:"salary",amount:15,currency:"EUR"});
    const latest=await getLine(p.id,line.id);
    const common={kind:"manual_courier" as const,date:"2027-01-01",direction:"outbound" as const};
    expect((await post(p.id,line.id,body(latest,{action:"transport_add",fact:{...common,settlement:"paid",transactionId:payroll.id}}))).statusCode).toBe(400);
    expect((await post(p.id,line.id,body(latest,{action:"transport_add",fact:{...common,settlement:"owed",amount:15,currency:"EUR"}}))).statusCode).toBe(400);
    expect(await reconciled(p.id,line.id,{action:"transport_add",fact:{...common,settlement:"owed",amount:15,currency:"EUR",separateConfirmed:true,note:"Separate external journey"}})).toMatchObject({transportOwedEUR:15,actualEUR:0});
    expect(await balance(account.id)).toBe(-15);
  });
  it("cannot hide internal or owed trips with legacy whole-line coverage or unclassified payments",async()=>{
    defaultPermissions();
    const {p,account}=await createProject("transport legacy guard");
    const role=await projects.service.createProjectRole({projectId:p.id,title:"Courier",requiredCount:1,rateEUR:40});
    const techRole=(await people.service.getRoleByName("Монтажник"))!;
    const tech=(await people.service.create({displayName:"TEST "+randomUUID(),roleId:techRole.id,telegramId:"tg-"+randomUUID()})).user;
    const assignment=await projects.service.addAssignment({projectId:p.id,roleId:role.id,userId:tech.id});
    const [hidden,line]=await finance.service.replaceProjectEstimateLines(p.id,[
      {source:"labor",sourceRefId:role.id,section:"Crew",name:"Courier",qty:1,priceEUR:40,costEUR:40,hidden:true},
      {source:"manual",section:"Delivery",name:"Delivery",qty:1,priceEUR:100,costEUR:40},
    ]) as [Finance.ProjectEstimateLineDTO,Finance.ProjectEstimateLineDTO];
    await income(p.id,account.id,100);await close(p.id);
    await finance.service.createTransaction({accountId:account.id,projectId:p.id,assignmentId:assignment.id,kind:"expense",category:"salary",amount:40,currency:"EUR"});
    expect(await status(p.id)).toBe("completed"); // untouched estimate, actual role paid
    const coverage:Finance.ManualCostAction={action:"covered",sourceLineIds:[hidden.id],note:"Legacy whole-line coverage"};
    const base={date:"2027-01-01",direction:"outbound" as const};
    const internal=await reconciled(p.id,line.id,{action:"transport_add",fact:{...base,kind:"own_car",settlement:"internal",amount:5,currency:"EUR"}});
    expect(internal.canCover).toBe(true);
    expect((await post(p.id,line.id,body(await getLine(p.id,line.id),coverage))).statusCode).toBe(400);
    await reconciled(p.id,line.id,{action:"transport_add",fact:{...base,kind:"external_carrier",settlement:"owed",amount:20,currency:"EUR",payee:"TEST carrier"}});
    const receipt=await finance.service.createTransaction({accountId:account.id,projectId:p.id,kind:"expense",category:"other",amount:20,currency:"EUR"});
    const pending=await getLine(p.id,line.id);
    for(const op of [coverage,{action:"post",accountId:account.id,currency:"EUR",amount:20,final:true},{action:"link",transactionId:receipt.id,final:true},{action:"finish"}] satisfies Finance.ManualCostAction[]) {
      expect((await post(p.id,line.id,body(pending,op))).statusCode).toBe(400);
    }
    expect(await balance(account.id)).toBe(40);
    expect(await status(p.id)).toBe("awaiting_payouts");
    // Model an inconsistent historical/rollback state without changing any
    // real finance data: the synthetic fact stays the authoritative signal.
    for(const resolution of ["covered","final"]){
      await pool.query("UPDATE finance.manual_cost_states SET resolution=$2,legacy_exempt=true WHERE line_id=$1",[line.id,resolution]);
      expect((await getLine(p.id,line.id)).manualCost).toMatchObject({status:"partial",transportOwedEUR:20,transportRequiresReopen:true,effectiveEUR:40});
    }
    await reconciled(p.id,line.id,{action:"reopen"});
    expect((await getLine(p.id,line.id)).manualCost).toMatchObject({status:"partial",transportOwedEUR:20});
    expect(await status(p.id)).toBe("awaiting_payouts");
  });
  it("a quote and close never debit cash; partial and final replace plan, retries, currency and audit",async()=>{
    defaultPermissions();
    const {p,account,line}=await createProject("manual");
    expect(p.startsAt).toBeNull();expect(p.endsAt).toBeNull();
    expect(await balance(account.id)).toBe(0);
    expect(await finance.service.listTransactions({projectId:p.id})).toHaveLength(0);
    expect(await billing.projectInvoice(p.id)).toMatchObject({invoiceEUR:100,costEUR:40,profitEUR:60});
    await income(p.id,account.id,100);await close(p.id);
    expect(await status(p.id)).toBe("completed"); // no facts yet, no mandatory reconciliation
    expect(line.manualCost).toMatchObject({status:"planned",actualEUR:0,effectiveEUR:40,version:0});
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
    expect(await status(p.id)).toBe("awaiting_payouts"); // first partial fact reopens automatic settlement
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
    expect((await post(p.id,combined.id,body(combined,{action:"covered",sourceLineIds:[hidden.id],note:"Crew role"}))).statusCode).toBe(400);
    await finance.service.createTransaction({accountId:account.id,projectId:p.id,assignmentId:a.id,kind:"expense",category:"salary",amount:30,currency:"EUR"});
    expect(await reconciled(p.id,combined.id,{action:"covered",sourceLineIds:[hidden.id],note:"Hidden Crew fully paid"})).toMatchObject({status:"covered",effectiveEUR:30,actualEUR:0});
    expect(await status(p.id)).toBe("completed"); // untouched delivery remains planned
    expect((await post(p.id,delivery.id,body(await getLine(p.id,delivery.id),{action:"covered",sourceLineIds:[hidden.id],note:"Duplicate claim"}))).statusCode).toBe(400);
    await reconciled(p.id,delivery.id,{action:"post",accountId:account.id,currency:"EUR",amount:15,final:true});
    expect(await billing.projectInvoice(p.id)).toMatchObject({invoiceEUR:100,costEUR:45,profitEUR:55});
    expect(await balance(account.id)).toBe(55);
    expect(await status(p.id)).toBe("completed");
  });
});
