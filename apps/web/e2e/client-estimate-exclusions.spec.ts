import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { Finance } from "@sever/contracts";
import { renderEstimatePdf } from "../../api/src/modules/billing/pdf.ts";

const projectId="11111111-1111-4111-8111-111111111111";
const at="2026-06-01T10:00:00.000Z";
const project={id:projectId,name:"TEST client exclusions",clientId:"c1",venueId:null,status:"confirmed",operationStage:"prep",serviceMode:"full_service",startsAt:"2026-06-11T05:00:00.000Z",endsAt:"2026-06-11T20:00:00.000Z",rentalDays:1,note:null,financeTracked:true};
const company={name:"SEVER",requisites:"",phone:"",email:"",telegram:"",website:"",logoDataUrl:null};
const row=(n:number,name:string,source:Finance.ProjectEstimateLineSource,priceEUR:number,costEUR=0):Finance.ProjectEstimateLineDTO=>({id:`00000000-0000-4000-8000-00000000000${n}`,projectId,source,sourceRefId:`10000000-0000-4000-8000-00000000000${n}`,section:source==="labor"?"Crew":"Equipment",name,qty:1,priceEUR,costEUR,discountType:"percent",discountValue:0,comment:"",hidden:false,clientExcluded:false,sortOrder:n,createdAt:at,updatedAt:at});
const expected=["Keep free equipment","Mount internal title","Paid equipment"];
const draft=[row(1,"Removed free cable","equipment",0),row(2,"Keep free equipment","equipment",0),row(3,"Paid equipment","equipment",100),row(4,"Mount internal title","labor",40,40),row(5,"Internal unpaid role","labor",0),row(6,"Internal compensated role","labor",0,30)];

async function mock(page:Page,initial=draft,extraPermissions:string[]=[]){
  let lines=initial.map(line=>({...line}));
  let settings:Finance.ProjectEstimateSettingsDTO={projectId,totalDiscountType:"percent",totalDiscountValue:0};
  let versions:Finance.InvoiceVersionDTO[]=[];
  const saves: {lines:Finance.SaveProjectEstimateLineInput[];expectedLines?:Finance.ExpectedEstimateLine[]}[]=[];
  const pdfs:Finance.EstimatePdfRequestDTO[]=[];
  let conflict=false;
  await page.route("**/api/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname,method=req.method();
    if(path==="/api/people/me")return route.fulfill({json:{user:{id:"u",displayName:"Test",mustChangePassword:false},permissions:["backoffice.access","projects.view","projects.manage","finance.view","finance.manage","people.view",...extraPermissions],isOwner:false}});
    if(path===`/api/backoffice/projects/${projectId}`||path===`/api/projects/${projectId}`)return route.fulfill({json:project});
    if(path===`/api/projects/${projectId}/estimate-lines`){
      if(method==="PUT"){
        const body=req.postDataJSON() as typeof saves[number]&{settings?:Finance.ProjectEstimateSettingsDTO}; saves.push(body);
        if(conflict)return route.fulfill({status:409,json:{message:"смета изменена другим пользователем"}});
        lines=body.lines.map((line,index)=>({...lines.find(old=>old.id===line.id)!,...line,id:line.id!,projectId,sortOrder:index,createdAt:at,updatedAt:new Date(Date.now()+index).toISOString()} as Finance.ProjectEstimateLineDTO));
        if(body.settings)settings={...body.settings,projectId};
      }
      return route.fulfill({json:lines});
    }
    if(path===`/api/projects/${projectId}/estimate-settings`)return route.fulfill({json:settings});
    if(path===`/api/projects/${projectId}/invoice/versions`){
      if(method==="POST"){
        const version={...req.postDataJSON(),id:`v${versions.length+1}`,projectId,createdAt:new Date(Date.now()+versions.length).toISOString()} as Finance.InvoiceVersionDTO;versions=[version,...versions];return route.fulfill({json:version});
      }
      return route.fulfill({json:versions});
    }
    if(path===`/api/projects/${projectId}/invoice/pdf`){const payload=req.postDataJSON() as Finance.EstimatePdfRequestDTO;pdfs.push(payload);const identifier=payload.number.replace(/^EST-/i,"").replace(/^КП-/i,"KP-");return route.fulfill({contentType:"application/pdf",headers:{"Content-Disposition":`attachment; filename="SEVER_EST-${identifier}.pdf"`},body:await renderEstimatePdf(payload)});}
    if(path===`/api/projects/${projectId}/invoice`){
      const rentalLines=lines.filter(line=>!line.hidden).map(line=>({refId:line.id,source:line.source,clientExcluded:line.clientExcluded,section:line.section,label:line.name,detail:line.comment,qty:line.qty,unitEUR:line.priceEUR,periods:1,amountEUR:line.priceEUR,costEUR:line.costEUR}));
      const total=rentalLines.filter(line=>!line.clientExcluded).reduce((sum,line)=>sum+line.amountEUR,0),cost=rentalLines.reduce((sum,line)=>sum+line.costEUR,0);
      // Like the API, laborLines refer to the project role, not to the saved row.
      const laborLines=lines.filter(line=>!line.hidden&&line.source==="labor").map(line=>({...rentalLines.find(item=>item.refId===line.id)!,refId:line.sourceRefId,quoteRoleTitle:line.name}));
      return route.fulfill({json:{projectId,days:1,rentalLines,laborLines,subtotalEUR:total,discountEUR:0,rentalEUR:total,laborEUR:70,contractorCostEUR:0,recordedExpenseEUR:0,recordedIncomeEUR:0,paidEUR:0,writtenOffEUR:0,invoiceEUR:total,costEUR:cost,profitEUR:total-cost,dueEUR:total}});
    }
    if(path==="/api/finance/invoice-company")return route.fulfill({json:company});
    if(path==="/api/clients")return route.fulfill({json:[{id:"c1",name:"TEST client"}]});
    if(path==="/api/app-settings/date-time")return route.fulfill({json:{dateFormat:"DD.MM.YYYY",timeFormat:"24h"}});
    if(path==="/api/notifications/unread-count")return route.fulfill({json:{count:0}});
    return route.fulfill({json:[]});
  });
  return {saves,pdfs,get versions(){return versions;},setConflict:(value:boolean)=>{conflict=value;}};
}

test("mobile estimate exclusion survives save, actual PDF download, reload and restore",async({page},testInfo)=>{
  test.setTimeout(90_000);
  await page.setViewportSize({width:390,height:844});
  const state=await mock(page);
  await page.goto(`/projects/${projectId}?tab=finance`,{waitUntil:"domcontentloaded"});
  const card=(name:string)=>page.locator(".invoice-line").filter({has:page.locator(`input[value="${name}"]`)});
  await card("Removed free cable").getByRole("button",{name:"Удалить позицию"}).click();
  await card("Internal compensated role").getByRole("button",{name:"Удалить позицию"}).click();
  await expect(card("Removed free cable")).toHaveCount(0);
  // Forming the document without a second save click must first save the draft.
  await page.getByRole("button",{name:"Сформировать счёт"}).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/invoice`));
  expect(state.saves[0]?.expectedLines).toHaveLength(draft.length);
  expect(state.saves[0]?.lines.filter(line=>line.clientExcluded).map(line=>line.name).sort()).toEqual(["Internal compensated role","Removed free cable"]);
  await expect(page.getByText(/Keep free equipment · К/)).toBeVisible();
  await expect(page.getByText(/Internal unpaid role · К/)).toHaveCount(0);
  await expect(page.getByText(/Removed free cable · К/)).toHaveCount(0);
  await expect(page.getByRole("textbox",{name:"Комментарий для клиента: Removed free cable"})).toHaveCount(0);
  await expect(page.getByRole("textbox",{name:"Комментарий для клиента: Internal unpaid role"})).toHaveCount(0);
  await page.getByRole("textbox",{name:"Комментарий для клиента: Keep free equipment"}).fill("Included with paid equipment");
  await page.screenshot({path:testInfo.outputPath("mobile-client-invoice.png"),fullPage:true});
  await page.getByRole("button",{name:"Preview"}).click();
  const download=page.waitForEvent("download",{predicate:file=>file.suggestedFilename().startsWith("SEVER_EST-")});
  await page.getByRole("button",{name:"Скачать PDF"}).click();
  const file=await download;
  expect(file.suggestedFilename()).toBe(`SEVER_${state.pdfs.at(-1)?.number}.pdf`);
  await file.saveAs(testInfo.outputPath("mobile-client-invoice.pdf"));
  expect((await readFile((await file.path())!)).subarray(0,4).toString()).toBe("%PDF");
  expect(state.pdfs.at(-1)?.lines.map(line=>line.name).sort()).toEqual(expected);
  expect(state.versions[0]?.totalEUR).toBe(140);
  expect(state.versions[0]?.lines.find(line=>line.name==="Keep free equipment")?.comment).toBe("Included with paid equipment");
  expect(state.pdfs.at(-1)?.lines.find(line=>line.name==="Keep free equipment")?.comment).toBe("Included with paid equipment");
  await page.reload();
  await expect(page.getByText(/Keep free equipment · К/)).toBeVisible();
  await expect(page.getByText(/Removed free cable · К/)).toHaveCount(0);
  await page.goto(`/projects/${projectId}?tab=finance`);
  await page.getByText("Исключено из счёта (2)").click();
  await page.getByText(/Removed free cable · СС/).locator("..").getByRole("button",{name:"Вернуть в счёт"}).click();
  await page.getByRole("button",{name:"Сохранить €"}).click();
  await expect.poll(()=>state.saves.length).toBe(2);
  expect(state.saves.at(-1)?.lines.find(line=>line.name==="Removed free cable")?.clientExcluded).toBe(false);
});

test("V2 estimate creates the saved version and real PDF omitting only requested free items and unpaid labor",async({page},testInfo)=>{
  test.setTimeout(90_000);
  await page.setViewportSize({width:1440,height:900});
  const state=await mock(page);
  await page.goto(`/backoffice-v2/projects/${projectId}?tab=estimate`);
  const rowFor=(name:string)=>page.locator("tr").filter({has:page.locator(`input[value="${name}"]`)});
  await rowFor("Removed free cable").getByRole("button",{name:/Удалить/}).click();
  await rowFor("Internal compensated role").getByRole("button",{name:/Удалить/}).click();
  await page.getByRole("button",{name:"Сохранить"}).click();
  await expect.poll(()=>state.saves.length).toBe(1);
  expect(state.saves[0]?.lines.filter(line=>line.clientExcluded).map(line=>line.name).sort()).toEqual(["Internal compensated role","Removed free cable"]);
  await page.goto(`/backoffice-v2/projects/${projectId}?tab=proposal`);
  await page.getByRole("button",{name:"Создать версию"}).click();
  await expect(page.getByRole("textbox",{name:"Комментарий для клиента: Removed free cable"})).toHaveCount(0);
  await expect(page.getByRole("textbox",{name:"Комментарий для клиента: Internal unpaid role"})).toHaveCount(0);
  await page.getByRole("textbox",{name:"Комментарий для клиента: Paid equipment"}).fill("Available during the event");
  await page.getByRole("button",{name:"Сохранить версию"}).click();
  await expect.poll(()=>state.pdfs.length).toBeGreaterThan(0);
  expect(state.versions[0]?.lines.map(line=>line.name).sort()).toEqual(expected);
  expect(state.versions[0]?.totalEUR).toBe(140);
  expect(state.pdfs.at(-1)?.lines.map(line=>line.name).sort()).toEqual(expected);
  expect(state.versions[0]?.lines.find(line=>line.name==="Paid equipment")?.comment).toBe("Available during the event");
  expect(state.pdfs.at(-1)?.lines.find(line=>line.name==="Paid equipment")?.comment).toBe("Available during the event");
  await page.goto(`/backoffice-v2/projects/${projectId}?tab=print`);
  // The PDF preview iframe can create a random-name blob event while
  // loading; assert the explicit toolbar download instead.
  const download=page.waitForEvent("download",{predicate:file=>file.suggestedFilename()==="SEVER_EST-KP-1.pdf"});
  await page.getByRole("button",{name:/Скачать PDF/}).click();
  const file=await download;
  expect(file.suggestedFilename()).toBe("SEVER_EST-KP-1.pdf");
  await file.saveAs(testInfo.outputPath("v2-client-invoice.pdf"));
  expect((await readFile((await file.path())!)).subarray(0,4).toString()).toBe("%PDF");
});

test("mobile estimate does not generate a stale PDF when another editor changed the estimate",async({page})=>{
  test.setTimeout(90_000);
  await page.setViewportSize({width:390,height:844});
  const state=await mock(page);
  await page.goto(`/projects/${projectId}?tab=finance`,{waitUntil:"domcontentloaded"});
  await page.locator(".invoice-line").filter({has:page.locator('input[value="Removed free cable"]')}).getByRole("button",{name:"Удалить позицию"}).click();
  state.setConflict(true);
  await page.getByRole("button",{name:"Сформировать счёт"}).click();
  await expect.poll(()=>state.saves.length).toBe(1);
  await expect(page.getByRole("button",{name:"Сформировать счёт"})).toBeEnabled();
  await expect(page).toHaveURL(/tab=finance/);
  expect(state.versions).toHaveLength(0);expect(state.pdfs).toHaveLength(0);
  await expect(page.getByText("Исключено из счёта (1)")).toBeVisible();
});

for(const mobile of [false,true]){
  test(`manual plan-only expense shows optional factual tracking on ${mobile?"mobile":"desktop"}`,async({page},testInfo)=>{
    await page.setViewportSize(mobile?{width:390,height:844}:{width:1440,height:900});
    const decor:Finance.ProjectEstimateLineDTO={...row(1,"Decor","manual",400,200),sourceRefId:null,section:"Decor",
      manualCost:{status:"planned",actualEUR:0,actualCount:0,effectiveEUR:200,version:0}};
    await mock(page,[decor],["finance.manual_cost.reconcile"]);
    await page.goto(mobile?`/projects/${projectId}?tab=finance`:`/backoffice-v2/projects/${projectId}?tab=estimate`,{waitUntil:"domcontentloaded"});
    await expect(page.getByText(/По смете:.*Факт не ведётся/)).toBeVisible();
    const add=page.getByRole("button",{name:"Добавить фактический расход: Decor"});
    // This action is intentionally unavailable while a quote draft is dirty.
    if(!await add.isVisible()){
      await page.getByRole("button",{name:"Сохранить",exact:true}).click();
    }
    await expect(add).toBeVisible();
    await add.click();
    await expect(page.getByText(/Это не проводка в кассе/)).toBeVisible();
    await expect(page.getByLabel("Это окончательная сумма")).not.toBeChecked();
    await page.screenshot({path:testInfo.outputPath("manual-plan-only.png"),fullPage:true});
  });
}
test("desktop settlement cost includes confirmed noncash actuals, not only cash",async({page})=>{
  await page.setViewportSize({width:1440,height:900});
  const delivery:Finance.ProjectEstimateLineDTO={...row(1,"Delivery","manual",100,40),sourceRefId:null,section:"Delivery",
    manualCost:{status:"confirmed",actualEUR:10,actualCount:1,effectiveEUR:25,version:2,transportNonCashEUR:15,transportOwedEUR:0,transportFacts:[]}};
  await mock(page,[delivery],["finance.manual_cost.reconcile"]);
  await page.goto(`/backoffice-v2/projects/${projectId}?tab=estimate`,{waitUntil:"domcontentloaded"});
  const footer=page.locator(".bo2-estimate-footer");
  await expect(footer).toBeVisible();
  // Effective cost 25 on revenue 100 gives margin 75%, not 90% from cash only.
  await expect(footer).toContainText("75%");
  await expect(footer).not.toContainText("90%");
});