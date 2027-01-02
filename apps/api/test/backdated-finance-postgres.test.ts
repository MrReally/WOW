import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import {afterAll,beforeAll,describe,expect,it} from "vitest";
import {Finance,type AuthContext,type Permission} from "@sever/contracts";
import {pool,query,closePool} from "../src/core/db.js";
import {EventBus} from "../src/core/eventBus.js";
import {runMigrations} from "../src/core/migrate.js";
import {createModules} from "../src/registry.js";
import {registerFinanceRoutes} from "../src/modules/finance/routes.js";
import {auditFinance} from "../src/modules/finance/audit.js";

const bus=new EventBus(),wiring=createModules(bus);
const {finance,projects,people,equipment}=wiring;
const actor=randomUUID(),app=Fastify();
let permissions:Permission[]=["finance.manage","finance.transaction.backdate"];
app.setErrorHandler((e,_req,reply)=>reply.code((e as {status?:number}).status??400).send({message:e.message}));
registerFinanceRoutes(app,{auth:async()=>({userId:actor,permissions,isOwner:false,operationsShowAllProjects:true} as AuthContext)},finance.service,wiring.authorizeFinanceProject);
beforeAll(async()=>{await runMigrations();await people.service.ensureDefaultRoles();});
afterAll(async()=>{await app.close();await closePool();});
const account=async(currency:"EUR"|"RSD"="EUR")=>finance.service.createAccount({name:"TEST historical "+randomUUID(),currency});
const balance=async(id:string)=>(await finance.service.listAccounts()).find(a=>a.id===id)!.balance;
const old=(id:string,extra:Partial<Finance.BackdatedTransactionInput>={}):Finance.BackdatedTransactionInput=>({accountId:id,kind:"expense",category:"other",amount:20,currency:"EUR",note:"Synthetic past accounting entry",effectiveDate:"2024-07-15",requestKey:randomUUID(),createdByUserId:actor,...extra});
const body=(x:Finance.BackdatedTransactionInput)=>{const {createdByUserId,...rest}=x;return rest};
const back=(x:Finance.BackdatedTransactionInput)=>app.inject({method:"POST",url:"/api/backoffice/finance/transactions/backdated",payload:body(x)});
const post=async(x:Finance.BackdatedTransactionInput)=>{const r=await back(x);expect(r.statusCode,r.body).toBe(200);return r.json<Finance.TransactionDTO>()};
async function anchorAt(id:string,date?:string,target=100){
  const tx=await finance.service.adjustAccountBalance({accountId:id,targetBalance:target,note:"Synthetic anchor",createdByUserId:actor});
  // The test DB contains only synthetic fixtures. A pre-existing historical anchor is represented without exposing or modifying production.
  if(date)await query(pool,"UPDATE finance.transactions SET created_at=$2 WHERE id=$1",[tx.id,date]);
  return tx.id;
}
const ledger=async(id:string)=>(await finance.service.listTransactions({includeVoided:true})).filter(t=>t.accountId===id);
const assertAudit=async(id:string)=>{expect((await auditFinance(pool)).balanceMismatches.some(r=>r.id===id)).toBe(false)};
describe("explicit historical accounting date",()=>{
 it("books exactly once on a past Belgrade day with no anchor, preserves true recording timestamp and orders/filter by economic date",async()=>{
  const a=await account(),x=old(a.id);
  const [first,retry]=await Promise.all([post(x),post(x)]);
  expect(first).toEqual(retry);expect(first.backdated).toBe(true);
  expect(first.effectiveAt).toBe("2024-07-15T10:00:00.000Z");
  expect(new Date(first.createdAt).getTime()).toBeGreaterThan(Date.parse(first.effectiveAt!));
  expect(Finance.transactionEffectiveDate(first)).toBe(x.effectiveDate);
  expect(await balance(a.id)).toBe(-20);expect(await ledger(a.id)).toHaveLength(1);
  const page=await finance.service.listTransactionsPage({limit:100,accountId:a.id,from:"2024-07-14T22:00:00Z",to:"2024-07-15T22:00:00Z"});
  expect(page.items.map(t=>t.id)).toEqual([first.id]);
  const current=await finance.service.listTransactionsPage({limit:100,accountId:a.id,from:"2024-07-16T00:00:00Z"});
  expect(current.items).toHaveLength(0);
  expect((await back({...x,effectiveDate:"2024-07-16"})).statusCode).toBeGreaterThanOrEqual(400);
  await assertAudit(a.id);
 });
 it("a later reconciliation overrides old expense with untouched account balance, original anchor amount/date and no extra synthetic cash operation",async()=>{
  const a=await account(),anchor=await anchorAt(a.id),before=(await ledger(a.id)).find(t=>t.id===anchor)!;
  const transaction=await post(old(a.id));
  expect(await balance(a.id)).toBe(100);
  expect((await ledger(a.id)).find(t=>t.id===anchor)).toEqual(before);
  const dated=(await ledger(a.id)).find(t=>t.id===transaction.id)!;
  expect(dated.amountEUR).toBe(20);expect((await ledger(a.id))).toHaveLength(2);await assertAudit(a.id);
  // The correction is a new audited recording at the same effective instant, never a new physical cash movement in the reconciled period.
  await expect(finance.service.updateTransaction(dated.id,{accountId:a.id,amount:30,note:"Correct historical figure"},actor)).rejects.toThrow(/backdate permission/i);
  const updated=await finance.service.updateTransaction(dated.id,{accountId:a.id,amount:30,note:"Correct historical figure"},actor,false,true);
  expect(updated.replacesTransactionId).toBe(dated.id);expect(updated.effectiveAt).toBe(dated.effectiveAt);expect(updated.effectiveOrderId).toBe(dated.id);expect(updated.backdated).toBe(true);
  expect(await balance(a.id)).toBe(100);
  expect((await ledger(a.id)).find(t=>t.id===anchor)).toEqual(before);
  await expect(finance.service.voidTransaction(updated.id,actor)).rejects.toThrow(/backdate permission/i);
  await finance.service.voidTransaction(updated.id,actor,false,true);
  expect(await balance(a.id)).toBe(100);expect((await ledger(a.id)).find(t=>t.id===anchor)).toEqual(before);await assertAudit(a.id);
 });
 it("after-anchor amount changes current balance; same-day ambiguous, invalid and future dates are refused",async()=>{
  const a=await account(),anchor=await anchorAt(a.id,"2024-07-14T16:00:00Z"),before=(await ledger(a.id)).find(t=>t.id===anchor)!;
  for(const effectiveDate of ["2024-07-14","2024-02-30","2999-01-01"]){
    const r=await back(old(a.id,{effectiveDate}));expect(r.statusCode,r.body).toBeGreaterThanOrEqual(400);
  }
  expect((await ledger(a.id))).toEqual([before]);
  const entry=await post(old(a.id));expect(await balance(a.id)).toBe(80);
  const changed=await finance.service.updateTransaction(entry.id,{accountId:a.id,amount:25,note:"Correct"},actor,false,true);
  expect(await balance(a.id)).toBe(75);expect(changed.effectiveAt).toBe(entry.effectiveAt);
  await finance.service.voidTransaction(changed.id,actor,false,true);
  expect(await balance(a.id)).toBe(100);expect((await ledger(a.id)).find(t=>t.id===anchor)).toEqual(before);await assertAudit(a.id);
 });
 it("requires historical FX instead of the current FX; winter Belgrade day is canonical",async()=>{
  const a=await account("RSD");
  expect((await back(old(a.id,{currency:"RSD",amount:117,effectiveDate:"2024-01-15"}))).statusCode).toBeGreaterThanOrEqual(400);
  const entry=await post(old(a.id,{currency:"RSD",amount:117,effectiveDate:"2024-01-15",historicalFxRate:0.00854701}));
  expect(entry.effectiveAt).toBe("2024-01-15T11:00:00.000Z");expect(entry.fxRateToEUR).toBe(0.00854701);expect(entry.amountEUR).toBe(1);
  expect(await balance(a.id)).toBe(-117);await assertAudit(a.id);
  const euro=await account();
  await expect(finance.service.updateTransaction(entry.id,{accountId:euro.id,amount:1},actor,false,true)).rejects.toThrow(/historical correction/i);
 });
 it("separate permission is deny-by-default and date parameters cannot slip into ordinary endpoint or update",async()=>{
  const a=await account(),x=old(a.id);
  try{
    permissions=["finance.manage"];expect((await back(x)).statusCode).toBe(403);
    permissions=["finance.transaction.backdate"];expect((await back(x)).statusCode).toBe(403);
    permissions=["finance.manage","finance.transaction.backdate"];
    expect((await app.inject({method:"POST",url:"/api/finance/transactions",payload:body(x)})).statusCode).toBeGreaterThanOrEqual(400);
    const tx=await post(x);
    permissions=["finance.manage"];
    expect((await app.inject({method:"PATCH",url:"/api/finance/transactions/"+tx.id,payload:{accountId:a.id,amount:5,note:"Correction"}})).statusCode).toBe(403);
    expect((await app.inject({method:"POST",url:"/api/finance/transactions/"+tx.id+"/void"})).statusCode).toBe(403);
    permissions=["finance.manage","finance.transaction.backdate"];
    expect((await app.inject({method:"PATCH",url:"/api/finance/transactions/"+tx.id,payload:{accountId:a.id,amount:5,note:"Correction",effectiveDate:"2024-07-16"}})).statusCode).toBeGreaterThanOrEqual(400);
    expect(await balance(a.id)).toBe(-20);
  }finally{permissions=["finance.manage","finance.transaction.backdate"];}
 });
 it("concurrent historical posting and later anchor is serialized and current balance always ends at anchor",async()=>{
  const a=await account(),x=old(a.id);
  const [entry,adjustment]=await Promise.all([post(x),finance.service.adjustAccountBalance({accountId:a.id,targetBalance:100,note:"Confirmed current reconciliation",createdByUserId:actor})]);
  expect(entry.id).not.toBe(adjustment.id);expect(await balance(a.id)).toBe(100);expect((await ledger(a.id))).toHaveLength(2);await assertAudit(a.id);
 });
 it("cash export retains recording date, sorts exact microsecond chronology and shows effective reconciliation delta",async()=>{
  const a=await account(),entry=await post(old(a.id));
  const adjustmentId=await anchorAt(a.id,"2024-07-16T10:00:00.000200Z",100);
  const after=await finance.service.createTransaction({accountId:a.id,kind:"expense",category:"other",amount:5,currency:"EUR"});
  await query(pool,"UPDATE finance.transactions SET created_at=$2 WHERE id=$1",[after.id,"2024-07-16T10:00:00.000300Z"]);
  const csv=await wiring.billing.transactionCashExportCsv({from:"2024-07-15",to:"2024-07-16"});
  const lines=csv.replace(/^\uFEFF/,"").split(/\r?\n/),head=lines[0]!.split(";");
  const read=(id:string)=>{const line=lines.find(l=>l.startsWith(id+";"));expect(line).toBeTruthy();return line!.split(";")};
  const first=read(entry.id),anchorRow=read(adjustmentId),afterRow=read(after.id);
  expect(first[head.indexOf("Transaction Date")]).toBe("2024-07-15");
  expect(first[head.indexOf("Created At")]).toBe(entry.createdAt);
  expect(anchorRow[head.indexOf("Balance After Transaction")]).toBe("100");
  expect(afterRow[head.indexOf("Balance After Transaction")]).toBe("95");
  expect(anchorRow[head.indexOf("Effective Reconciliation Delta")]).toBe("120");
  expect(await balance(a.id)).toBe(95);await assertAudit(a.id);
 });
 it("fails closed when stored cash and historical reconciliation already disagree",async()=>{
  const a=await account();await query(pool,"UPDATE finance.accounts SET balance=7 WHERE id=$1",[a.id]);
  try{const response=await back(old(a.id));expect(response.statusCode).toBeGreaterThanOrEqual(400);expect(await ledger(a.id)).toHaveLength(0);expect(await balance(a.id)).toBe(7);}
  finally{await query(pool,"UPDATE finance.accounts SET balance=0 WHERE id=$1",[a.id]);}
 });
 it("linked staff and contractor payments satisfy exact current obligations once, preserve later cash anchor",async()=>{
  const a=await account(),anchor=await anchorAt(a.id);
  const client=await projects.service.createClient({name:"TEST "+randomUUID()});
  const project=await projects.service.createProject({name:"TEST "+randomUUID(),clientId:client.id,startsAt:"2024-07-15T12:00:00Z",endsAt:"2024-07-15T20:00:00Z"});
  const role=await projects.service.createProjectRole({projectId:project.id,title:"Synthetic salary",requiredCount:1,rateEUR:34});
  const techRole=(await people.service.listRoles())[0]!.id;
  const person=(await people.service.create({displayName:"TEST "+randomUUID(),roleId:techRole,telegramId:"tg-"+randomUUID()})).user;
  const assignment=await projects.service.addAssignment({projectId:project.id,roleId:role.id,userId:person.id});
  const vendor=await equipment.service.createContractor({name:"TEST supplier "+randomUUID()});
  await projects.service.addContractorItem({projectId:project.id,contractorId:vendor.id,name:"Synthetic rental",kind:"setup",qty:1,costEUR:20,priceEUR:25});
  const p=await wiring.historicalPayees(project.id);expect(p.assignments.find(x=>x.id===assignment.id)?.remainingEUR).toBe(34);expect(p.contractors.find(x=>x.id===vendor.id)?.remainingEUR).toBe(20);
  const payroll=old(a.id,{projectId:project.id,assignmentId:assignment.id,category:"salary",amount:34});
  expect((await back({...payroll,amount:35})).statusCode).toBeGreaterThanOrEqual(400);
  await post(payroll);
  expect((await back({...payroll,requestKey:randomUUID()})).statusCode).toBeGreaterThanOrEqual(400);
  expect((await projects.service.listAssignments(project.id)).find(x=>x.id===assignment.id)?.paidEUR).toBe(34);
  const supplier=old(a.id,{projectId:project.id,contractorId:vendor.id,amount:20});
  await post(supplier);
  expect((await back({...supplier,requestKey:randomUUID()})).statusCode).toBeGreaterThanOrEqual(400);
  const after=await wiring.historicalPayees(project.id);expect(after.assignments).toHaveLength(0);expect(after.contractors).toHaveLength(0);
  expect(await balance(a.id)).toBe(100);
  expect((await ledger(a.id)).find(x=>x.id===anchor)?.adjustmentBalanceAfter).toBe(100);await assertAudit(a.id);
 });
});
