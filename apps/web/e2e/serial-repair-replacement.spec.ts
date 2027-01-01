import { expect, test } from "@playwright/test";
const id="11111111-1111-4111-8111-111111111111";
const dates={startsAt:"2037-03-10T10:00:00Z",endsAt:"2037-03-11T10:00:00Z"};
const project={id,name:"Synthetic EJE",clientId:"client",status:"in_progress",operationStage:"show",serviceMode:"full_service",venueId:null,warehouseTurnoverCompletedAt:null,...dates};
const ids=["001","002","003","004","005"];
for(const scenario of [{path:`/operations/projects/${id}`,width:390},{path:`/backoffice-v2/operations/projects/${id}`,width:1440}]){
 test(`repair replacement entry ${scenario.width}px`,async({page,baseURL})=>{
  test.setTimeout(60000);
  await page.setViewportSize({width:scenario.width,height:844});
  const base=new URL(baseURL!);
  expect(["127.0.0.1","localhost"]).toContain(base.hostname);
  let replaced=false;const writes:string[]=[];
  const unit=(n:string)=>({id:n,assetTag:"PAR-"+n,modelId:"m",warehouseId:"w",status:n==="002"?"in_repair":n==="006"&&!replaced?"in_stock":"on_project",currentProjectId:n==="006"&&!replaced||n==="002"&&replaced?null:id});
  const row=()=>({id:"r",projectId:id,modelId:"m",qty:5,resolvedUnitIds:replaced?["001","006","003","004","005"]:ids,isReserve:false,...dates});
  await page.route("**/*",async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin!==base.origin)return route.abort();
   const p=url.pathname;
   if(!p.startsWith("/api/"))return route.continue();
   if(req.method()!=="GET"){
    writes.push(p);
    if(p!==`/api/projects/${id}/replace-issued-repair`)return route.fulfill({status:400,json:{error:"Unexpected synthetic write"}});
    expect(req.postDataJSON()).toMatchObject({reservationId:"r",modelId:"m",oldUnitId:"002",newUnitId:"006",reason:"Не включается",expectedStage:"show",expectedAssignedIds:ids,confirmed:{checked:true,packed:true,picked:true,delivered:true,mounted:true,heldInReserve:false}});
    replaced=true;return route.fulfill({json:{assignedIds:row().resolvedUnitIds}});
   }
   if(p==="/api/people/me")return route.fulfill({json:{user:{id:"user",displayName:"Synthetic",mustChangePassword:false},permissions:["operations.view","projects.view","projects.reservation.manage","warehouse.issue","warehouse.unit.status","backoffice.access"],isOwner:false}});
   if(p==="/api/projects")return route.fulfill({json:[project]});
   if(p.endsWith("/projects/"+id))return route.fulfill({json:project});
   if(p.endsWith("/reservations")||p.endsWith("/overlap"))return route.fulfill({json:[row()]});
   if(p==="/api/equipment/units")return route.fulfill({json:[...ids.map(unit),unit("006")]});
   if(p==="/api/equipment/models")return route.fulfill({json:[{id:"m",name:"PAR",trackingMode:"serial",effectiveReservationAssignmentMode:"planning"}]});
   if(p.endsWith("/units/002/repairs"))return route.fulfill({json:[{id:"repair",status:"open",problem:"Не включается"}]});
   if(p==="/api/equipment/warehouses")return route.fulfill({json:[{id:"w",name:"BAZA",isDefault:true}]});
   if(p==="/api/app-settings/date-time")return route.fulfill({json:{dateFormat:"DD.MM.YYYY",timeFormat:"24h"}});
   if(p==="/api/notifications/unread-count")return route.fulfill({json:{count:0}});
   return route.fulfill({json:[]});
  });
  await page.goto(scenario.path);
  await page.getByRole("button",{name:"Заменить прибор"}).click();
  await expect(page.getByRole("textbox",{name:"Причина"})).toHaveValue("Не включается");
  expect(writes).toEqual([]);
  await page.getByRole("button",{name:"Исправный прибор"}).click();
  await page.getByRole("listbox").getByRole("option",{name:"PAR-006",exact:true}).click();
  await expect(page.getByRole("button",{name:"Подтвердить замену"})).toBeDisabled();
  for(const title of ["Комплект проверен","В зоне забора","Новый прибор фактически забран","Новый прибор доставлен","Новый прибор установлен"])await page.getByRole("checkbox",{name:title}).check();
  await page.getByRole("button",{name:"Подтвердить замену"}).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Заменить прибор"})).toHaveCount(0);
  expect(writes).toEqual([`/api/projects/${id}/replace-issued-repair`]);
 });
}
