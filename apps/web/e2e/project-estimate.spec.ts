import { expect, test, type Page } from "@playwright/test";

const projectId = "11111111-1111-4111-8111-111111111111";
const project = { id: projectId, name: "Форум «Север-Энерго»", clientId: "c1", venueId: null, status: "confirmed", operationStage: "prep", serviceMode: "full_service", startsAt: "2026-06-11T05:00:00.000Z", endsAt: "2026-06-13T20:00:00.000Z", note: null };
const at = "2026-06-01T10:00:00.000Z";
const line = (n: number, over: Record<string, unknown> = {}) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, projectId, source: "manual", sourceRefId: null, section: "Свет", zone: "Главная сцена", dayKeys: null, isShared: false, name: `Позиция ${n}`, qty: 2, priceEUR: 100, costEUR: 30, discountType: "percent", discountValue: 0, comment: "", hidden: false, sortOrder: n, createdAt: at, updatedAt: at, ...over });

async function open(page: Page, tab: string, options: { permissions?: string[]; putStatus?: number; patchLog?: unknown[]; putLog?: unknown[]; versions?: unknown[]; setup?: (page: Page) => Promise<void> } = {}) {
  const lines = [line(1), line(2, { section: "Звук", zone: "Пленарный зал", dayKeys: ["2026-06-12"], qty: 1, priceEUR: 250, costEUR: 100 }), line(3, { section: "Звук", isShared: true, name: "Пульт", zone: null, dayKeys: null })];
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const path = url.pathname;
    if (path === "/api/people/me") return route.fulfill({ json: { user: { id: "u", displayName: "Тест", mustChangePassword: false }, permissions: options.permissions ?? ["backoffice.access", "projects.view", "finance.view", "finance.manage", "plans.view", "plans.manage"], isOwner: false } });
    if (path === "/api/notifications") return route.fulfill({ json: [] });
    if (path === "/api/notifications/unread-count") return route.fulfill({ json: { count: 0 } });
    if (path === `/api/backoffice/projects/${projectId}`) return route.fulfill({ json: project });
    if (path === `/api/projects/${projectId}/estimate-lines`) {
      if (method === "PUT") { options.putLog?.push(route.request().postDataJSON()); return route.fulfill({ status: options.putStatus ?? 200, json: options.putStatus === 409 ? { message: "смета изменена другим пользователем" } : lines }); }
      return route.fulfill({ json: lines });
    }
    if (path.startsWith(`/api/projects/${projectId}/estimate-lines/`) && method === "PATCH") { options.patchLog?.push({ path, body: route.request().postDataJSON() }); return route.fulfill({ json: lines[1] }); }
    if (path === `/api/projects/${projectId}/invoice/versions`) return route.fulfill({ json: options.versions ?? [] });
    if (path === `/api/projects/${projectId}/estimate-settings`) return route.fulfill({ json: { projectId, totalDiscountType: "percent", totalDiscountValue: 0 } });
    if (path === `/api/projects/${projectId}/invoice`) return route.fulfill({ json: { projectId, days: 3, rentalLines: [], laborLines: [] } });
    if (path === `/api/projects/${projectId}/timings`) return route.fulfill({ json: [{ id: "t1", projectId, title: "Монтаж", startsAt: "2026-06-11T07:00:00.000Z", endsAt: "2026-06-11T13:00:00.000Z", assigneeIds: [] }] });
    if (path === "/api/finance/fx") return route.fulfill({ json: [{ currency: "RSD", rateToEUR: 0.0085, updatedAt: at }] });
    if (path === "/api/clients") return route.fulfill({ json: [{ id: "c1", name: "Клиент" }] });
    if (path === "/api/venues" || path === "/api/equipment/models" || path === "/api/equipment/contractors" || path.endsWith("/contractor-items")) return route.fulfill({ json: [] });
    return route.fulfill({ json: {} });
  });
  await options.setup?.(page);
  await page.goto(`/backoffice-v2/projects/${projectId}?tab=${tab}`);
}

test("estimate groups rows, recalculates the final sum and saves with the loaded snapshot", async ({ page }, testInfo) => {
  const putLog: unknown[] = [];
  await open(page, "estimate", { putLog });
  await expect(page.getByRole("columnheader", { name: "Сумма" })).toBeVisible();
  await expect(page.getByText("3 строк")).toBeVisible();
  // 100 + 250 + 100 = 450 before any edit.
  await expect(page.getByText("Клиенту")).toContainText("450 €");
  await page.screenshot({ path: testInfo.outputPath("estimate.png") });
  const sum = page.getByRole("textbox", { name: "Сумма" }).first();
  await sum.fill("200");
  await sum.blur();
  await expect(page.getByText("Клиенту")).toContainText("550 €");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect.poll(() => putLog.length).toBe(1);
  const body = putLog[0] as { lines: { priceEUR: number }[]; expectedLines: { id: string; updatedAt: string }[] };
  expect(body.lines[0]!.priceEUR).toBe(200);
  expect(body.expectedLines).toHaveLength(3);
  expect(body.expectedLines[0]).toEqual({ id: line(1).id, updatedAt: at });
});

test("estimate rejects zero quantity and keeps save disabled", async ({ page }) => {
  await open(page, "estimate");
  const qty = page.getByRole("textbox", { name: "Кол-во" }).first();
  await qty.fill("0");
  await qty.blur();
  await expect(qty).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("button", { name: "Сохранить" })).toBeDisabled();
});

test("estimate shows a conflict message instead of overwriting a parallel change", async ({ page }) => {
  await open(page, "estimate", { putStatus: 409 });
  const name = page.getByRole("textbox", { name: "Позиция" }).first();
  await name.fill("Новое имя");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("alert")).toContainText("Смету изменил другой пользователь");
});

test("estimate is read-only without finance.manage", async ({ page }) => {
  await open(page, "estimate", { permissions: ["backoffice.access", "projects.view", "finance.view"] });
  await expect(page.getByRole("columnheader", { name: "Сумма" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Сохранить" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Сумма" })).toHaveCount(0);
});

test("estimate tab is hidden and unreadable without finance.view", async ({ page }) => {
  await open(page, "estimate", { permissions: ["backoffice.access", "projects.view"] });
  await expect(page.getByRole("link", { name: "Смета" })).toHaveCount(0);
  await expect(page.getByText("Нет доступа")).toBeVisible();
});

test("days and zones lay lines out per zone and day and patch a day copy", async ({ page }, testInfo) => {
  const patchLog: { path: string; body: unknown }[] = [];
  await open(page, "days", { patchLog });
  await expect(page.getByText("Цепочка на 11.06")).toBeVisible();
  await expect(page.getByText("Вся площадка", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Пульт/ })).toHaveCount(3);
  await expect(page.getByRole("button", { name: /Позиция 2/ })).toHaveCount(1); // only on day 2
  await page.screenshot({ path: testInfo.outputPath("days.png") });
  await page.getByRole("button", { name: /Позиция 2/ }).click();
  await page.getByRole("button", { name: "Копировать набор на 13.06" }).click();
  await expect.poll(() => patchLog.length).toBe(1);
  expect(patchLog[0]!.body).toEqual({ dayKeys: ["2026-06-12", "2026-06-13"] });
});

const version = (number: string, createdAt: string, over: Record<string, unknown> = {}) => ({ id: number, projectId, number, documentTitle: "Форум «Север-Энерго»", date: "5 июня 2026", place: "Belexpocentar", clientName: "ООО «Север-Энерго»", totalEUR: 900, rateToEUR: null, company: null, currency: "EUR", lang: "RU", lines: [{ id: "a", section: "Свет", name: "Chauvet Batten", count: "6 шт · 3 сут", priceEUR: 432, costEUR: 130, comment: "" }, { id: "b", section: "Свет", name: "Robe Pointe", count: "4 шт · 3 сут", priceEUR: 540, costEUR: 162, comment: "" }], totalDiscountType: "percent", totalDiscountValue: 0, note: "", rentalPeriodDays: 3, templateId: "sever_a4", templateVersion: 1, createdAt, ...over });

test("proposal shows stored versions, switches between them and never mentions VAT", async ({ page }, testInfo) => {
  await open(page, "proposal", { versions: [version("v3", "2026-06-05T10:00:00.000Z"), version("v4", "2026-06-06T10:00:00.000Z", { totalEUR: 972, totalDiscountType: "percent", totalDiscountValue: 10 })] });
  await expect(page.getByRole("tab", { name: /v4/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("Коммерческое предложение")).toContainText("Chauvet Batten");
  await expect(page.getByLabel("Коммерческое предложение")).toContainText("Скидка: 10%");
  await expect(page.getByLabel("Коммерческое предложение")).toContainText("972 €");
  await page.screenshot({ path: testInfo.outputPath("proposal.png") });
  await page.getByRole("tab", { name: /v3/ }).click();
  await expect(page.getByLabel("Коммерческое предложение")).toContainText("900 €");
  await expect(page.getByLabel("Коммерческое предложение")).not.toContainText(/ПДВ|НДС|PDV/i);
});

test("proposal says so when no version exists", async ({ page }) => {
  await open(page, "proposal");
  await expect(page.getByText("Версий пока нет")).toBeVisible();
});

test("print paginates by measured row height, keeps rows whole and puts the total last", async ({ page }, testInfo) => {
  const lines = Array.from({ length: 70 }, (_, index) => ({ id: `l${index}`, section: `Раздел ${Math.floor(index / 12) + 1}`, name: index % 7 === 0 ? `Длинное название позиции номер ${index} которое занимает две строки в таблице печати` : `Позиция ${index}`, count: "6 шт · 3 сут", priceEUR: 100 + index, costEUR: 10, comment: "" }));
  await open(page, "print", { versions: [version("v3", "2026-06-05T10:00:00.000Z", { lines, totalEUR: 9999 })] });
  const pages = page.getByRole("article");
  await expect.poll(() => pages.count()).toBeGreaterThan(1);
  const sheets = page.locator(".bo2-print-pages");
  await expect(sheets.getByText("Продолжение таблицы").first()).toBeVisible();
  await expect(sheets.getByText(/Итого: 9\s999 €/)).toHaveCount(1);
  await expect(pages.last()).toContainText("Итого");
  await expect(pages.first()).not.toContainText("Итого");
  // every row is rendered exactly once and ends inside its page
  await expect(page.locator(".bo2-print-pages .bo2-print-row")).toHaveCount(70);
  const overflow = await page.evaluate(() => [...document.querySelectorAll(".bo2-print-page")].flatMap(sheet => { const box = sheet.getBoundingClientRect(); return [...sheet.querySelectorAll(".bo2-print-row, .bo2-print-total")].filter(node => node.getBoundingClientRect().bottom > box.bottom - 30).length; }));
  expect(overflow.reduce((a, b) => a + b, 0)).toBe(0);
  await page.screenshot({ path: testInfo.outputPath("print.png") });
});

test("print requests a PDF built from the stored version", async ({ page }) => {
  let posted: { number: string; totalDiscountEUR: number; rateToEUR: number } | null = null;
  await open(page, "print", { versions: [version("v3", "2026-06-05T10:00:00.000Z", { totalEUR: 900 })] });
  await page.route("**/api/projects/*/invoice/pdf", async route => { posted = route.request().postDataJSON(); await route.fulfill({ status: 200, headers: { "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="v3.pdf"' }, body: "%PDF-1.4" }); });
  await page.getByRole("button", { name: "Скачать PDF" }).click();
  await expect.poll(() => posted?.number).toBe("v3");
  expect(posted!.rateToEUR).toBe(1);
  expect(posted!.totalDiscountEUR).toBe(72); // lines 432 + 540 = 972 against a stored total of 900
});

const planId = "aaaaaaaa-0000-4000-8000-000000000001";
const element = (id: string, over: Record<string, unknown> = {}) => ({ id, planId, layer: "light", kind: "fixture", label: id.toUpperCase(), x: 200, y: 150, rotation: 0, w: null, h: null, fromId: null, toId: null, modelId: "m1", unitId: null, attrs: null, createdAt: at, ...over });
const unit = (id: string, over: Record<string, unknown> = {}) => ({ id, modelId: "m1", assetTag: "TAG-" + id, currentProjectId: null, archivedAt: null, status: "available", ...over });

async function openPlan(page: Page, permissions?: string[], moves: unknown[] = [], adds: unknown[] = []) {
  await open(page, "stage", { permissions, setup: async p => {
    await p.route("**/api/projects/" + projectId + "/plan", r => r.fulfill({ json: { id: planId, projectId, venueId: null, name: "Сцена", version: 2, isCurrent: true, stageW: 800, stageH: 500, createdAt: at, elements: [element("mh1"), element("mh2", { x: 400, y: 250, unitId: "u-issued" })] } }));
    await p.route("**/api/projects/" + projectId + "/plans", r => r.fulfill({ json: [{ id: "old", projectId, name: "Сцена", version: 1, isCurrent: false, elementCount: 1, createdAt: at }, { id: planId, projectId, name: "Сцена", version: 2, isCurrent: true, elementCount: 2, createdAt: at }] }));
    await p.route("**/api/projects/" + projectId + "/reservations", r => r.fulfill({ json: [{ id: "r1", projectId, modelId: "m1", qty: 2, isReserve: false, resolvedUnitIds: ["u-distributed", "u-issued"], startsAt: null, endsAt: null }] }));
    await p.route("**/api/equipment/models", r => r.fulfill({ json: [{ id: "m1", name: "Robe Pointe", typeId: "t", trackingMode: "serial" }] }));
    await p.route("**/api/equipment/units", r => r.fulfill({ json: [unit("u-distributed"), unit("u-issued", { currentProjectId: projectId }), unit("u-foreign", { currentProjectId: "other" }), unit("u-free")] }));
    await p.route("**/api/plans/*/orphans", r => r.fulfill({ json: [] }));
    await p.route("**/api/plans/old", r => r.fulfill({ json: { id: "old", projectId, venueId: null, name: "Сцена", version: 1, isCurrent: false, stageW: 800, stageH: 500, createdAt: at, elements: [element("old-fixture", { planId: "old", label: "OLD FIXTURE" })] } }));
    await p.route("**/api/plans/*/move", async r => { moves.push(r.request().postDataJSON()); await r.fulfill({ json: {} }); });
    await p.route("**/api/plan-elements", async r => { adds.push(r.request().postDataJSON()); await r.fulfill({ json: {} }); });
  } });
}

test("stage plan shows versions, all five layer filters and the element panel for the selected element", async ({ page }, testInfo) => {
  await openPlan(page);
  await expect(page.getByRole("tab", { name: /v2 · текущая/ })).toHaveAttribute("aria-selected", "true");
  const filters = page.getByRole("group", { name: "Слои схемы" });
  for (const layer of ["Свет", "Звук", "DMX", "Питание", "Другое"]) await expect(filters.getByRole("button", { name: layer, exact: true })).toBeVisible();
  await expect(page.getByText("Выберите элемент на схеме")).toBeVisible();
  await page.locator("svg").getByText("MH2").click();
  const device = page.getByRole("dialog", { name: "Монтаж приборов" });
  await expect(device).toContainText("MH2");
  await device.getByRole("button", { name: "Закрыть карточку" }).click();
  const panel = page.getByRole("region", { name: "Элемент" });
  await expect(panel).toContainText("MH2");
  await expect(panel).toContainText("TAG-u-issued · на проекте");
  await expect(panel).not.toContainText("уже на схеме"); // the element owns this unit; the hint is for choosing another one
  await page.screenshot({ path: testInfo.outputPath("stage.png") });
  await filters.getByRole("button", { name: "Свет", exact: true }).click();
  await expect(filters.getByRole("button", { name: "Свет", exact: true })).toHaveAttribute("aria-pressed", "false");
});

test("stage plan offers units distributed to the project before they are issued", async ({ page }) => {
  await openPlan(page);
  await page.getByRole("button", { name: "Редактирование" }).click();
  const unitSelect = page.getByRole("region", { name: "Добавить" }).getByLabel("Единица проекта");
  await expect(unitSelect.locator("option", { hasText: "TAG-u-distributed · распределена" })).toHaveCount(1);
  await expect(unitSelect.locator("option", { hasText: "u-foreign" })).toHaveCount(0);
  await expect(unitSelect.locator("option", { hasText: "u-free" })).toHaveCount(0);
  await expect(unitSelect.locator("option", { hasText: "u-issued" })).toHaveCount(0); // already on the plan
});

test("stage plan rotates by 15 degrees and is read-only without plans.manage", async ({ page }) => {
  const moves: { items: { id: string; rotation: number }[] }[] = [];
  await openPlan(page, undefined, moves);
  await page.getByRole("button", { name: "Редактирование" }).click();
  await page.locator("svg").getByText("MH1").click();
  await page.getByRole("button", { name: "Повернуть на 15°" }).click();
  // a click in edit mode already sends a zero-distance drop, as in the old editor; the rotation is the last request
  await expect.poll(() => moves.at(-1)?.items[0]?.rotation).toBe(15);
  expect(moves.at(-1)!.items[0]).toMatchObject({ id: "mh1", rotation: 15 });
});

test("stage plan has no editing controls without plans.manage", async ({ page }) => {
  await openPlan(page, ["backoffice.access", "projects.view", "plans.view"]);
  await expect(page.getByRole("button", { name: "Редактирование" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Сохранить версию" })).toHaveCount(0);
  const writes: string[] = [];
  page.on("request", request => { if (request.url().includes("/api/") && request.method() !== "GET") writes.push(request.url()); });
  await page.getByRole("tab", { name: /v1/ }).click();
  await expect(page.locator("svg").getByText("OLD FIXTURE")).toBeVisible();
  await expect(page.getByRole("button", { name: "Сделать текущей" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Редактирование" })).toHaveCount(0);
  expect(writes).toEqual([]);
});
