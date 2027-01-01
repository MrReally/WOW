import { expect, test, type Page } from "@playwright/test";

const projectId = "11111111-1111-4111-8111-111111111111";
const at = "2026-06-01T10:00:00.000Z";
const project = { id: projectId, name: "Синтетическая смета", clientId: "c1", venueId: null, status: "confirmed", operationStage: "prep", serviceMode: "full_service", startsAt: "2026-06-11T05:00:00.000Z", endsAt: "2026-06-13T20:00:00.000Z", note: null };
const line = (n: number, over: Record<string, unknown> = {}) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, projectId, source: "manual", sourceRefId: null, section: "Видео", zone: null, dayKeys: null, isShared: false, name: `Позиция ${n}`, qty: 1, priceEUR: 100, costEUR: 25, discountType: "percent", discountValue: 0, comment: "SECRET_INTERNAL", hidden: false, sortOrder: n, createdAt: at, updatedAt: at, ...over });
const lines = [line(1), line(2, {priceEUR: 50}), line(3, {source: "labor", section: "Crew", priceEUR: 0}), line(4, {source: "equipment", clientExcluded: true, priceEUR: 75})];
const oldVersion = {id: "old", projectId, number: "OLD", documentTitle: "Старый документ", date: "2026-06-11", place: "Hall", clientName: "Client", totalEUR: 100, rateToEUR: 1, company: null, currency: "EUR", lang: "RU", lines: [{id: lines[0]!.id, section: "Видео", name: "Позиция 1", count: "1", priceEUR: 100, costEUR: 25, comment: "Historical approved"}, { id: lines[2]!.id, section: "Crew", name: "Старая бесплатная должность", count: "1", priceEUR: 0, costEUR: 25, comment: "Historical free" }], totalDiscountType: "percent", totalDiscountValue: 0, note: "", rentalPeriodDays: 3, templateId: "sever_a4", templateVersion: 1, createdAt: at};
async function setup(page: Page, startEmpty = false) {
  const created: any[] = [], pdfs: any[] = [], otherWrites: string[] = [];
  const versions = startEmpty ? [] : [oldVersion];
  await page.route("**/api/**", async route => {
    const p = new URL(route.request().url()).pathname;
    const method = route.request().method();
    if (p === "/api/people/me") return route.fulfill({ json: { user: {id: "u", displayName: "Тест", mustChangePassword: false}, permissions: ["backoffice.access", "projects.view", "finance.view", "finance.manage", "apex.view"], isOwner: false } });
    if (p === "/api/notifications") return route.fulfill({json: []});
    if (p === "/api/notifications/unread-count") return route.fulfill({json: {count:0}});
    if (p === `/api/backoffice/projects/${projectId}` || p === `/api/projects/${projectId}`) return route.fulfill({json: project});
    if (p === `/api/projects/${projectId}/estimate-lines` && method === "GET") return route.fulfill({json: lines});
    if (p === `/api/projects/${projectId}/estimate-settings`) return route.fulfill({json: {projectId, totalDiscountType: "percent", totalDiscountValue: 0}});
    if (p === `/api/projects/${projectId}/invoice`) return route.fulfill({json: {projectId, days: 1, discountEUR: 0, rentalLines: lines.map(l => ({ refId: l.id, section: l.section, label: l.name, qty: l.qty, amountEUR: l.priceEUR, costEUR: l.costEUR, source: l.source, clientExcluded: "clientExcluded" in l && l.clientExcluded, detail: "SECRET_INVOICE"})), laborLines: []}});
    if (p === `/api/projects/${projectId}/invoice/versions`) {
      if (method === "POST") {
        const body = route.request().postDataJSON(); created.push(body);
        const version = {...body, projectId, id: `new-${created.length}`, createdAt: "2026-06-20T10:00:00Z"};
        versions.push(version);
        return route.fulfill({json:version});
      }
      return route.fulfill({json:versions});
    }
    if (p === `/api/projects/${projectId}/invoice/pdf`) {
      pdfs.push(route.request().postDataJSON());
      return route.fulfill({status:200, headers:{"Content-Type":"application/pdf","Content-Disposition":'attachment; filename="SEVER_EST-TEST.pdf"'},body:"%PDF-1.4"});
    }
    if (p === "/api/finance/fx") return route.fulfill({json:[]});
    if (p === "/api/clients") return route.fulfill({json:[{id:"c1", name:"Client"}]});
    if (method !== "GET") otherWrites.push(`${method} ${p}`);
    return route.fulfill({json:p.endsWith("/timings") || p === "/api/venues" || p.endsWith("/contractor-items") ? [] : {}});
  });
  return { created, pdfs, otherWrites };
}

test("desktop per-row comments are saved only in a new version and PDF; old version untouched", async ({page}, testInfo) => {
  const {created,pdfs,otherWrites} = await setup(page);
  await page.goto(`/backoffice-v2/projects/${projectId}?tab=proposal`);
  await page.getByRole("button", {name:"Создать версию"}).click();
  const comment = page.getByRole("textbox", {name:"Комментарий для клиента: Позиция 1"});
  await expect(comment).toHaveValue("");
  await comment.fill("Only if needed");
  await expect(page.getByRole("textbox", {name:"Комментарий для клиента: Позиция 2"})).toHaveValue("");
  await expect(page.getByRole("textbox", {name:"Комментарий для клиента: Позиция 3"})).toHaveCount(0);
  await expect(page.getByRole("textbox", {name:"Комментарий для клиента: Позиция 4"})).toHaveCount(0);
  await page.screenshot({path:testInfo.outputPath("desktop-client-comments.png")});
  const save = page.getByRole("button", {name:"Сохранить версию"}); await expect(save).toBeEnabled(); await save.focus(); await save.press("Enter");
  await expect.poll(() => created.length,{timeout:15000}).toBe(1);
  expect(created[0].lines.map((r:any) => r.comment)).toEqual(["Only if needed",""]);
  expect(created[0].totalEUR).toBe(150);
  await expect.poll(() => pdfs.some(p => p.lines.some((r:any) => r.comment === "Only if needed"))).toBe(true);
  expect(otherWrites).toEqual([]);
  await page.getByRole("tab", {name:/OLD/}).click();
  await expect(page.getByLabel("Коммерческое предложение")).toContainText("Historical approved");
  await expect(page.getByLabel("Коммерческое предложение")).toContainText("Historical free");
  expect(JSON.stringify(created)).not.toContain("SECRET_");
});

test("mobile per-row comments reach preview and PDF snapshot without estimate writes", async ({page}, testInfo) => {
  await page.setViewportSize({width:390,height:844});
  const {created,pdfs,otherWrites} = await setup(page);
  await page.goto(`/projects/${projectId}/invoice`);
  const comment = page.getByRole("textbox", {name:"Комментарий для клиента: Позиция 1"});
  await expect(comment).toHaveValue("");
  await comment.fill("Optional backup");
  await expect(page.getByRole("textbox", {name:"Комментарий для клиента: Позиция 2"})).toHaveValue("");
  await expect(page.getByRole("textbox", {name:"Комментарий для клиента: Позиция 3"})).toHaveCount(0);
  await expect(page.getByRole("textbox", {name:"Комментарий для клиента: Позиция 4"})).toHaveCount(0);
  await page.screenshot({path:testInfo.outputPath("mobile-client-comments.png")});
  await page.getByRole("button",{name:"Preview"}).click();
  await expect.poll(() => created.length,{timeout:15000}).toBe(1);
  expect(created[0].totalEUR).toBe(150);
  expect(created[0].lines.map((r:any) => r.comment)).toEqual(["Optional backup",""]);
  await expect(page.locator(".invoice-doc")).toContainText("Optional backup");
  await page.getByRole("button",{name:"Скачать PDF"}).click();
  await expect.poll(() => pdfs.length).toBe(1);
  expect(pdfs[0].lines.map((r:any) => r.comment)).toEqual(["Optional backup",""]);
  expect(JSON.stringify(pdfs)).not.toContain("SECRET_");
  expect(otherWrites).toEqual([]);
});
test("desktop first version mouse save sends only explicit client text", async ({page}) => {
  const {created,otherWrites} = await setup(page,true);
  await page.goto(`/backoffice-v2/projects/${projectId}?tab=proposal`);
  await page.getByRole("button",{name:"Создать версию"}).click();
  await page.getByRole("textbox",{name:"Комментарий для клиента: Позиция 2"}).fill("Backup");
  await page.getByRole("button",{name:"Сохранить версию"}).click();
  await expect.poll(() => created.length,{timeout:15000}).toBe(1);
  expect(created[0].lines.map((r:any) => r.comment)).toEqual(["","Backup"]);
  expect(created[0].totalEUR).toBe(150);
  expect(otherWrites).toEqual([]);
});
test("mobile restored historical document retains its free line and comments; new comment stays in copy", async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  const {created,otherWrites} = await setup(page);
  await page.goto(`/projects/${projectId}/invoice`);
  await page.getByRole("button",{name:"Итог"}).click();
  await page.getByRole("button",{name:/OLD/}).click();
  const historical = page.getByRole("textbox",{name:"Комментарий для клиента: Старая бесплатная должность"});
  await expect(historical).toHaveValue("Historical free");
  await expect(page.getByRole("textbox",{name:"Комментарий для клиента: Позиция 1"})).toHaveValue("Historical approved");
  await historical.fill("New historical copy comment");
  await page.getByRole("button",{name:"Preview"}).click();
  await expect.poll(() => created.length,{timeout:15000}).toBe(1);
  expect(created[0].lines.map((r:any) => r.comment)).toEqual(["Historical approved","New historical copy comment"]);
  expect(created[0].totalEUR).toBe(100);
  expect(created[0].lines[1].priceEUR).toBe(0);
  expect(oldVersion.lines[1].comment).toBe("Historical free");
  expect(otherWrites).toEqual([]);
});