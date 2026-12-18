import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import type { Plans } from "@sever/contracts";

test("venue floor survives imports, preview, restore and deletion", async ({page}, info) => {
  const api = page.request;
  const name = "Karbon "+Date.now();
  const post = async (url:string,data:unknown) => {
    const res = await api.post("/api/"+url,{data});
    expect(res.ok(),await res.text()).toBeTruthy();
    return res.json();
  };
  const venue = await post("venues",{name,isVenue:true});
  const clientId = (await (await api.get("/api/clients")).json())[0].id;
  const project = () => post("projects",{name,clientId,venueId:venue.id});
  const noVenue = await post("projects",{name,clientId});
  expect((await post("plans",{name,projectId:noVenue.id})).elements).toEqual([]);
  const empty = await project();
  expect((await post("plans",{name,projectId:empty.id})).elements).toEqual([]);
  const first = await project();
  const second = await project();
  const history = async ():Promise<Plans.VenueVersion[]> => (await api.get("/api/venues/"+venue.id+"/plans")).json();
  const current = async (id:string):Promise<Plans.PlanDTO> => (await api.get("/api/projects/"+id+"/plan")).json();
  const click = (name:string)=>page.getByRole("button",{name,exact:true}).click({timeout:10000});
  await page.goto("/backoffice-v2/venues?tab=places");
  await page.getByText(name,{exact:true}).first().click();
  await click("Создать план");
  await click("+ Стена");
  await click("+ Розетка");
  await page.getByLabel("Доступно розеток").fill("6");
  await click("Сохранить изменения");
  await click("Сохранить новую версию");
  await expect.poll(async ()=>(await history()).length).toBe(1);
  await page.screenshot({path:info.outputPath("venue.png"),fullPage:true});
  const floor = (await history())[0]!.file;
  const other = await post("plans",{name,projectId:second.id});
  const file = {...floor,elements:[...floor.elements,
    {id:"lamp",kind:"fixture",layer:"light",label:"Wash",x:50,y:50},
    {id:"bend",kind:"label",layer:"power",label:"Точка трассы",x:60,y:60},
    {id:"wire",kind:"cable",layer:"power",label:"Cable",x:55,y:55,fromId:"lamp",toId:floor.elements[1]!.id},
    {id:"door",kind:"label",layer:"light",label:"Вход",x:10,y:80}]};
  const imported = await post("plans/import",{projectId:first.id,file});
  const before = await current(first.id);
  expect(before.elements).toHaveLength(6);
  expect(before.elements.filter(e=>e.locked)).toHaveLength(2);
  const outlet = before.elements.find(e=>e.kind==="power")!;
  expect(outlet.attrs?.availableOutlets).toBe(6);
  expect(before.elements.find(e=>e.kind==="cable")?.toId).toBe(outlet.id);
  const path = "/api/plan-elements/"+outlet.id;
  expect((await api.patch(path,{data:{x:1}})).status()).toBe(400);
  expect((await api.delete(path)).status()).toBe(400);
  expect((await api.post("/api/plans/"+imported.id+"/move",{data:{items:[{id:outlet.id,x:1,y:1}]}})).status()).toBe(400);
  await page.goto("/backoffice-v2/projects/"+first.id+"?tab=stage");
  await click("Импорт / экспорт");
  const preview = "Обновить план площадки из мероприятия";
  const download = page.waitForEvent("download");
  await click("Скачать план площадки");
  expect((await download).suggestedFilename()).toBe("venue.sever.json");
  await click(preview);
  await expect(page.getByText(/объектов 3 · исключено 3/)).toBeVisible();
  await page.screenshot({path:info.outputPath("preview.png")});
  await click("Отмена");
  expect(await history()).toHaveLength(1);
  await click(preview);
  await click("Сохранить новую версию");
  await expect.poll(async ()=>(await history()).length).toBe(2);
  const [updated,original] = await history();
  expect(updated!.file.elements.find(e=>e.kind==="power")?.attrs).toEqual(outlet.attrs);
  expect(await current(first.id)).toEqual(before);
  expect((await current(second.id)).elements).toEqual(other.elements);
  await page.goto("/backoffice-v2/venues?tab=places");
  await page.getByText(name,{exact:true}).first().click();
  page.on("dialog",d=>d.accept());
  await click("Восстановить");
  await expect.poll(async ()=>(await history()).length).toBe(3);
  expect((await history())[0]!.file).toEqual(original!.file);
  await page.getByRole("button",{name:"Удалить версию"}).nth(1).click();
  await expect.poll(async ()=>(await history()).length).toBe(2);
  expect((await history()).some(v=>v.version===updated!.version)).toBe(false);
  const repeated = await post("plans/import",{projectId:first.id,file});
  expect(repeated.baseVersion).toBe(original!.version);
  expect(repeated.elements).toHaveLength(6);
  const cloned:Plans.PlanDTO = await post("plans/"+repeated.id+"/new-version",{});
  expect(cloned.elements.filter(e=>e.locked)).toHaveLength(2);
  await page.locator(".venue-editor input[type=file]").setInputFiles({
    name:"legacy.sever.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(file))
  });
  await click("Сохранить новую версию");
  await expect.poll(async ()=>(await history()).length).toBe(3);
  expect((await history())[0]!.file.elements).toHaveLength(3);
  expect((await current(second.id)).elements).toEqual(other.elements);
});

test("mobile: pinned floor survives deletion, distinct overlapping outlets keep their cables", async ({page},info)=>{
  await page.setViewportSize({width:390,height:844});
  const api=page.request;
  const post=async (path:string,data:unknown)=>{
    const res=await api.post("/api/"+path,{data});
    expect(res.ok(),await res.text()).toBeTruthy();
    return res.json();
  };
  const name="Mobile "+Date.now();
  const venue=await post("venues",{name,isVenue:true});
  const path="venues/"+venue.id+"/plans";
  const clientId=(await (await api.get("/api/clients")).json())[0].id;
  const projectId=(await post("projects",{name,clientId,venueId:venue.id})).id;
  const outlets=["A","B"].map(id=>({id,kind:"power",layer:"power",label:"Розетка",x:50,y:50,attrs:{circuit:id,voltage:230}}));
  const floor={format:"sever.plan.v1",name,stageW:400,stageH:400,elements:outlets};
  const original=await post(path,floor);
  const file={...floor,elements:[...outlets,{id:"lamp",kind:"fixture",layer:"light",label:"Wash",x:200,y:100},
    ...outlets.map(o=>({id:"wire"+o.id,kind:"cable",layer:"power",label:o.id,x:100,y:50,fromId:o.id,toId:"lamp"}))]};
  await post("plans/import",{projectId,file});
  await post(path,{...floor,stageW:800,elements:[outlets[0]]});
  const click=(name:string)=>page.getByRole("button",{name,exact:true}).click({timeout:8000});
  const download=async(name:string)=>{
    const ready=page.waitForEvent("download");
    await click(name);
    return JSON.parse(await readFile(await (await ready).path(),"utf8"));
  };
  for(const deleted of [false,true]){
    if(deleted) expect((await api.delete("/api/"+path+"/"+original.version)).ok()).toBeTruthy();
    await page.goto("/projects/"+projectId+"/plan");
    await click("Импорт / экспорт");
    const pinned=await download("Скачать план площадки");
    expect(pinned.stageW).toBe(400);
    expect(pinned.elements.map((e:{id:string})=>e.id).sort()).toEqual(["A","B"]);
    await click("Обновить план площадки из мероприятия");
    const dialog=page.locator("dialog[open]").last();
    expect(await dialog.evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({path:info.outputPath("mobile-preview.png")});
    await page.getByText("Состав копии").click();
    await page.getByRole("checkbox",{name:/Розетка/}).first().uncheck();
    await expect(page.getByText(/объектов 1 · исключено 4/)).toBeVisible();
    await click("Отмена");
    const exported=await download("Экспорт схемы");
    if(deleted) {
      // Legacy ids no longer correspond to venue ids, and order differs.
      exported.elements.reverse();
      for(const e of exported.elements) {
        if(e.kind==="power") e.id="old"+e.id;
        if(e.kind==="cable") e.fromId="old"+e.fromId;
      }
    }
    const next:Plans.PlanDTO=await post("plans/import",{projectId,file:exported});
    expect(next.elements).toHaveLength(5);
    expect(next.baseVersion).toBe(original.version);
    for(const cable of next.elements.filter(e=>e.kind==="cable")){
      expect(next.elements.find(e=>e.id===cable.fromId)?.attrs?.circuit).toBe(cable.label);
    }
  }
});
