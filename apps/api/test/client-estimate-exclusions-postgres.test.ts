import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import PDFDocument from "pdfkit";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { clientInvoiceLineVisible,clientEstimateLineVisible,amountAfterDiscountEUR, type AuthContext, type Finance } from "@sever/contracts";
import { closePool } from "../src/core/db.js";
import { runMigrations } from "../src/core/migrate.js";
import { EventBus } from "../src/core/eventBus.js";
import { createModules } from "../src/registry.js";
import { registerFinanceRoutes } from "../src/modules/finance/routes.js";
import { registerBillingRoutes } from "../src/modules/billing/routes.js";

const wiring = createModules(new EventBus());
const { projects, finance, billing, equipment, people } = wiring;
const app = Fastify();
const auth = async () => ({ userId: randomUUID(), permissions: ["finance.manage", "finance.view"], isOwner: true } as AuthContext);
app.setErrorHandler((e, _req, reply) => reply.code((e as { status?: number }).status ?? 400).send({ message: e.message }));
registerFinanceRoutes(app, {auth}, finance.service, wiring.authorizeFinanceProject);
registerBillingRoutes(app, {auth}, billing, wiring.appSettings.service, async () => { throw new Error("No real Telegram delivery in tests"); }, wiring.authorizeFinanceProject);
beforeAll(async () => { await runMigrations(); });
afterAll(async () => { await app.close(); await closePool(); });

const toInput = (line: Finance.ProjectEstimateLineDTO): Finance.SaveProjectEstimateLineInput => ({
  id: line.id, source: line.source, sourceRefId: line.sourceRefId, section: line.section, name: line.name, qty: line.qty,
  priceEUR: line.priceEUR, costEUR: line.costEUR, discountType: line.discountType, discountValue: line.discountValue,
  comment: line.comment, hidden: line.hidden, clientExcluded: line.clientExcluded,
});
const fingerprint = (lines: Finance.ProjectEstimateLineDTO[]) => lines.map(({id,updatedAt}) => ({id,updatedAt}));
const csvCells=(line:string)=>Array.from(line.matchAll(/(?:^|;)(?:"((?:[^"]|"")*)"|([^;]*))/g),match=>(match[1]??match[2]??"").replace(/""/g,'"'));
const buildVersion = (lines: Finance.ProjectEstimateLineDTO[], form: Pick<Finance.CreateInvoiceVersionInput,"number"|"documentTitle"|"date"|"place"|"clientName"|"note"|"lang"|"currency">, company: Finance.InvoiceCompanySettingsDTO): Omit<Finance.CreateInvoiceVersionInput,"projectId"> => {
  const rendered=lines.filter(line=>clientEstimateLineVisible(line,0)).map(line=>({id:line.id,section:line.section,name:line.name,count:String(line.qty),priceEUR:amountAfterDiscountEUR(line.priceEUR,line.discountType,line.discountValue,0),costEUR:line.costEUR,comment:line.comment}));
  return {...form,company,rateToEUR:1,lines:rendered,totalEUR:rendered.reduce((sum,line)=>sum+line.priceEUR,0),totalDiscountType:"percent",totalDiscountValue:0,rentalPeriodDays:1,templateId:"sever_a4",templateVersion:1};
};
const save = async (projectId: string, lines: Finance.SaveProjectEstimateLineInput[], expected?: Finance.ExpectedEstimateLine[]) =>
  app.inject({method:"PUT",url:`/api/projects/${projectId}/estimate-lines`,payload:{lines, expectedLines:expected}});

describe("client exclusions through estimate/invoice routes", () => {
  it("retains costs, source membership, legacy snapshots and exclusions across refresh and stale saves", async () => {
    const client = await projects.service.createClient({name: "TEST " + randomUUID()});
    const p = await projects.service.createProject({name:"TEST invoice", clientId:client.id, startsAt:"2037-01-15T10:00:00Z", endsAt:"2037-01-15T17:00:00Z", rentalDays:1});
    const type = await equipment.service.createType({name:"TEST " + randomUUID(),trackingMode:"serial"});
    const modelA = await equipment.service.createModel({typeId:type.id,name:"Removed free cable",unitCostEUR:10,dailyPriceEUR:0});
    const modelB = await equipment.service.createModel({typeId:type.id,name:"Keep free equipment",unitCostEUR:10,dailyPriceEUR:0});
    const modelC = await equipment.service.createModel({typeId:type.id,name:"Paid equipment",unitCostEUR:100,dailyPriceEUR:100});
    for (const model of [modelA,modelB,modelC]) await equipment.service.createUnit({modelId:model.id,assetTag:randomUUID()});
    const reserve = (modelId:string) => projects.service.createReservation({projectId:p.id,modelId,qty:1,startsAt:p.startsAt!,endsAt:p.endsAt!});
    const a = await reserve(modelA.id), b = await reserve(modelB.id); await reserve(modelC.id);
    const paid = await projects.service.createProjectRole({projectId:p.id,title:"Mount internal title",requiredCount:1,rateEUR:40});
    const free = await projects.service.createProjectRole({projectId:p.id,title:"Internal unpaid role",requiredCount:1,rateEUR:0});
    const discounted = await projects.service.createProjectRole({projectId:p.id,title:"Internal compensated role",requiredCount:1,rateEUR:30});
    const staffRole = await people.service.createRole({name:"TEST " + randomUUID(),permissions:["projects.view"]});
    const member = (await people.service.create({displayName:"TEST Staff",roleId:staffRole.id,email:`test-${randomUUID()}@example.invalid`})).user;
    const assignment = await projects.service.addAssignment({projectId:p.id,userId:member.id,roleId:discounted.id});
    const initial = await billing.projectInvoice(p.id);
    const seeds: Finance.SaveProjectEstimateLineInput[] = initial.rentalLines.map(line => ({ source:line.source,sourceRefId:line.refId,section:line.section,name:line.label,qty:line.qty,priceEUR:line.refId===discounted.id?0:line.amountEUR,costEUR:line.costEUR }));
    seeds.push({source:"manual",section:"Other",name:"Internal actual cost",qty:1,priceEUR:0,costEUR:15});
    const first = await save(p.id,seeds,[]); expect(first.statusCode,first.body).toBe(200);
    const prior = first.json<Finance.ProjectEstimateLineDTO[]>();
    const before = await billing.projectInvoice(p.id);
    expect(before).toMatchObject({invoiceEUR:140,costEUR:85,laborEUR:70});
    const company = await finance.service.getInvoiceCompanySettings();
    const form={number:"EST-OLD",documentTitle:p.name,date:"2037-01-15",place:"TEST",clientName:client.name,note:"",lang:"EN" as const,currency:"EUR" as const};
    // A historical version can legitimately contain a free cable and an unpaid
    // role; saving/viewing that version must remain immutable.
    const historical = buildVersion(prior,form,company);
    historical.lines.push({id:free.id,section:"Crew",name:free.title,count:"1",priceEUR:0,costEUR:0,comment:""});
    const oldResponse=await app.inject({method:"POST",url:`/api/projects/${p.id}/invoice/versions`,payload:historical});
    expect(oldResponse.statusCode,oldResponse.body).toBe(200);
    const oldVersion=oldResponse.json<Finance.InvoiceVersionDTO>();
    const selected = new Set([a.id,discounted.id]);
    const changed=prior.map(line => ({...toInput(line),clientExcluded:line.sourceRefId!=null&&selected.has(line.sourceRefId)||line.name==="Internal actual cost"}));
    const update=await save(p.id,changed,fingerprint(prior)); expect(update.statusCode,update.body).toBe(200);
    const stored=update.json<Finance.ProjectEstimateLineDTO[]>();
    expect(stored.filter(line=>line.clientExcluded).map(line=>line.name).sort()).toEqual(["Internal actual cost","Internal compensated role","Removed free cable"].sort());
    expect(await billing.projectInvoice(p.id)).toMatchObject({invoiceEUR:140,costEUR:85,laborEUR:70});
    expect(await projects.service.listReservations(p.id)).toHaveLength(3);
    expect(await projects.service.getAssignment(assignment.id)).toMatchObject({roleId:discounted.id,rateEUR:30,status:"added"});
    expect((await save(p.id,prior.map(toInput),fingerprint(prior))).statusCode).toBe(409);
    const legacy=await save(p.id,stored.map(line=>{const {clientExcluded,...input}=toInput(line);return input;}),fingerprint(stored));
    expect(legacy.statusCode,legacy.body).toBe(200);
    expect(legacy.json<Finance.ProjectEstimateLineDTO[]>().filter(line=>line.clientExcluded)).toHaveLength(3);

    const newInvoice=(await app.inject({method:"GET",url:`/api/projects/${p.id}/invoice`})).json<Finance.ProjectInvoiceDTO>();
    const mobileRows=newInvoice.rentalLines.filter(clientInvoiceLineVisible);
    const v2=buildVersion(legacy.json<Finance.ProjectEstimateLineDTO[]>(),{...form,number:"EST-NEW"},company);
    const expectedNames=["Keep free equipment","Paid equipment","Mount internal title"];
    expect(mobileRows.map(row=>row.label).sort()).toEqual(expectedNames.sort());
    expect(v2.lines.map(row=>row.name).sort()).toEqual(expectedNames);
    expect(v2.totalEUR).toBe(140);
    const response=await app.inject({method:"POST",url:`/api/projects/${p.id}/invoice/versions`,payload:v2});
    expect(response.statusCode,response.body).toBe(200);
    const version=response.json<Finance.InvoiceVersionDTO>();
    const text=vi.spyOn(PDFDocument.prototype,"text");
    try {
      const pdf=await app.inject({method:"POST",url:`/api/projects/${p.id}/invoice/pdf`,payload:{...version,company,rateToEUR:1,totalDiscountEUR:0}});
      expect(pdf.statusCode,pdf.body).toBe(200); expect(pdf.rawPayload.subarray(0,4).toString()).toBe("%PDF");
      expect(pdf.headers["content-disposition"]).toContain('filename="SEVER_EST-NEW.pdf"');
      const rendered=text.mock.calls.map(call=>String(call[0])).join(" ");
      for(const name of expectedNames) expect(rendered).toContain(name);
      for(const name of ["Removed free cable","Internal unpaid role","Internal compensated role","Internal actual cost"]) expect(rendered).not.toContain(name);
    } finally { text.mockRestore(); }
    expect((await finance.service.listInvoiceVersions(p.id)).find(v=>v.id===oldVersion.id)).toEqual(oldVersion);

    // A source edit invalidates its old estimate row but not the presentation
    // decision; canonical new cost is still represented in the invoice.
    await projects.service.updateReservation(a.id,{qty:1});
    await projects.service.updateProjectRole(discounted.id,{rateEUR:35});
    const refreshed=await billing.projectInvoice(p.id);
    expect(refreshed.rentalLines.find(line=>line.refId===a.id)).toMatchObject({clientExcluded:true});
    expect(refreshed.rentalLines.find(line=>line.refId===discounted.id)).toMatchObject({clientExcluded:true,costEUR:35});
    expect(refreshed.invoiceEUR).toBe(140);
    expect(refreshed.costEUR).toBe(90);
    const [csvHeader,...csvRows]=(await billing.fullExportCsv(false)).replace(/^\uFEFF/,"").split("\r\n");
    const headers=csvCells(csvHeader!);
    const regeneratedRole=csvRows.map(csvCells).find(cells=>cells[headers.indexOf("Запись ID")]===discounted.id)!;
    expect(regeneratedRole[headers.indexOf("Прибыль записи, EUR")]).toBe("0");
    expect(regeneratedRole[headers.indexOf("Траты записи, EUR")]).toBe("35");
    const current=await finance.service.listProjectEstimateLines(p.id);
    const restoreRows:Finance.SaveProjectEstimateLineInput[] = [...current.map(toInput),{source:"equipment",sourceRefId:a.id,section:"Equipment",name:"Removed free cable",qty:1,priceEUR:0,costEUR:0,clientExcluded:false}];
    expect((await save(p.id,restoreRows,fingerprint(current))).statusCode).toBe(200);
    expect((await billing.projectInvoice(p.id)).rentalLines.filter(clientInvoiceLineVisible).map(line=>line.label)).toContain("Removed free cable");
    expect((await projects.service.listReservations(p.id)).some(row=>row.id===b.id)).toBe(true);
    // Internal accounting remains usable even while the client does not see
    // the row. Reconcile a fictitious expense in the isolated database, then
    // verify that including it back in the quote cannot change the cash ledger.
    const manual=(await finance.service.listProjectEstimateLines(p.id)).find(line=>line.name==="Internal actual cost")!;
    expect(manual).toMatchObject({clientExcluded:true,hidden:false,manualCost:{effectiveEUR:15}});
    const account=await finance.service.createAccount({name:"TEST " + randomUUID(),currency:"EUR"});
    const reconciled=await finance.service.reconcileManualCost(p.id,manual.id,{action:"post",accountId:account.id,currency:"EUR",amount:12,final:true,requestKey:randomUUID(),expectedVersion:manual.manualCost!.version,expectedUpdatedAt:manual.updatedAt},randomUUID());
    expect(reconciled).toMatchObject({actualEUR:12,effectiveEUR:12,status:"confirmed"});
    expect((await billing.projectInvoice(p.id)).costEUR).toBe(87);
    const posted=await finance.service.listTransactions({projectId:p.id});
    const afterCost=await finance.service.listProjectEstimateLines(p.id);
    expect((await save(p.id,afterCost.map(line=>({...toInput(line),clientExcluded:line.id===manual.id?false:line.clientExcluded})),fingerprint(afterCost))).statusCode).toBe(200);
    expect(await finance.service.listTransactions({projectId:p.id})).toEqual(posted);
    expect((await billing.projectInvoice(p.id)).costEUR).toBe(87);
  });

  it("saves a grouped quote as a new version only and prints no member, person, comment or cost", async () => {
    const client=await projects.service.createClient({name:"TEST "+randomUUID()});
    const p=await projects.service.createProject({name:"TEST group",clientId:client.id,startsAt:"2037-02-15T10:00:00Z",endsAt:"2037-02-15T17:00:00Z",rentalDays:1});
    const type=await equipment.service.createType({name:"TEST "+randomUUID(),trackingMode:"serial"});
    const model=await equipment.service.createModel({typeId:type.id,name:"Member equipment",unitCostEUR:100,dailyPriceEUR:100});
    await equipment.service.createUnit({modelId:model.id,assetTag:randomUUID()});
    await projects.service.createReservation({projectId:p.id,modelId:model.id,qty:1,startsAt:p.startsAt!,endsAt:p.endsAt!});
    const role=await projects.service.createProjectRole({projectId:p.id,title:"Member role",requiredCount:1,rateEUR:40});
    const staffRole=await people.service.createRole({name:"TEST "+randomUUID(),permissions:["projects.view"]});
    const member=(await people.service.create({displayName:"PERSONAL NAME",roleId:staffRole.id,email:`test-${randomUUID()}@example.invalid`})).user;
    await projects.service.addAssignment({projectId:p.id,userId:member.id,roleId:role.id});
    const seeds:Finance.SaveProjectEstimateLineInput[]=(await billing.projectInvoice(p.id)).rentalLines.map(line=>({source:line.source,sourceRefId:line.refId,section:line.section,name:line.source==="labor"?"PERSONAL NAME":line.label,qty:line.qty,priceEUR:line.amountEUR,costEUR:line.source==="labor"?31.17:0,comment:"SECRET internal"}));
    const saved=await save(p.id,seeds,[]); expect(saved.statusCode,saved.body).toBe(200);
    const company=await finance.service.getInvoiceCompanySettings();
    const post=(payload:unknown)=>app.inject({method:"POST",url:`/api/projects/${p.id}/invoice/versions`,payload:payload as object});
    const base={documentTitle:"TEST group",date:"2037-02-15",place:"TEST",clientName:"TEST",note:"",lang:"EN",currency:"EUR",rateToEUR:1,company,totalEUR:140,totalDiscountType:"percent",totalDiscountValue:0,rentalPeriodDays:1,templateId:"sever_a4",templateVersion:1};
    const old=(await post({...base,number:"EST-SEPARATE",lines:[{id:"old",section:"Crew",name:"Historical title",count:"1",priceEUR:140,costEUR:0,comment:""}]})).json<Finance.InvoiceVersionDTO>();
    const internal=async()=>({
      lines:await finance.service.listProjectEstimateLines(p.id),settings:await finance.service.getProjectEstimateSettings(p.id),exclusions:await finance.service.listProjectEstimateExclusions(p.id),
      transactions:await finance.service.listTransactions({projectId:p.id}),roles:await projects.service.listProjectRoles(p.id),assignments:await projects.service.listAssignments(p.id),
      reservations:await projects.service.listReservations(p.id),invoice:await billing.projectInvoice(p.id),
    });
    const before=await internal();
    expect(before.invoice.laborLines).toEqual([expect.objectContaining({refId:role.id,quoteRoleTitle:"Member role"})]);
    const line={id:"group-test",section:"Services",name:"Stage package",count:"1",priceEUR:140,originalPriceEUR:140,discountType:"percent",discountValue:0,costEUR:31.17,comment:"Client note"};
    const response=await post({...base,number:"EST-GROUP",lines:[line]}); expect(response.statusCode,response.body).toBe(200);
    const versions=await finance.service.listInvoiceVersions(p.id);
    const reopened=versions.find(version=>version.number==="EST-GROUP")!;
    expect(reopened).toMatchObject({totalEUR:140,lines:[line]});
    expect(versions.find(version=>version.id===old.id)).toEqual(old);
    const text=vi.spyOn(PDFDocument.prototype,"text");
    try {
      const pdf=await app.inject({method:"POST",url:`/api/projects/${p.id}/invoice/pdf`,payload:{...reopened,totalDiscountEUR:0}});
      expect(pdf.statusCode,pdf.body).toBe(200);
      const printed=text.mock.calls.map(call=>String(call[0])).join(" ");
      for(const value of ["Stage package","Client note","140 EUR"]) expect(printed).toContain(value);
      for(const value of ["Member equipment","Member role","PERSONAL NAME","SECRET","31.17"]) expect(printed).not.toContain(value);
    } finally { text.mockRestore(); }
    expect(await internal()).toEqual(before);
  });
});
