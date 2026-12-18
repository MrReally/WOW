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
