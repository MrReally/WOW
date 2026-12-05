import { expect, test, type Page } from "@playwright/test";

const projectId = "11111111-1111-4111-8111-111111111111";
const project = { id: projectId, name: "Форум «Север-Энерго»", clientId: "c1", venueId: null, status: "confirmed", operationStage: "prep", serviceMode: "full_service", startsAt: "2026-06-11T05:00:00.000Z", endsAt: "2026-06-13T20:00:00.000Z", note: null };
const at = "2026-06-01T10:00:00.000Z";
const line = (n: number, over: Record<string, unknown> = {}) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, projectId, source: "manual", sourceRefId: null, section: "Свет", zone: "Главная сцена", dayKeys: null, isShared: false, name: `Позиция ${n}`, qty: 2, priceEUR: 100, costEUR: 30, discountType: "percent", discountValue: 0, comment: "", hidden: false, sortOrder: n, createdAt: at, updatedAt: at, ...over });

async function open(page: Page, tab: string, options: { permissions?: string[]; putStatus?: number; patchLog?: unknown[]; putLog?: unknown[]; versions?: unknown[] } = {}) {
  const lines = [line(1), line(2, { section: "Звук", zone: "Пленарный зал", dayKeys: ["2026-06-12"], qty: 1, priceEUR: 250, costEUR: 100 }), line(3, { section: "Звук", isShared: true, name: "Пульт", zone: null, dayKeys: null })];
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const path = url.pathname;
    if (path === "/api/people/me") return route.fulfill({ json: { user: { id: "u", displayName: "Тест", mustChangePassword: false }, permissions: options.permissions ?? ["backoffice.access", "projects.view", "finance.view", "finance.manage"], isOwner: false } });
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
  await expect(page.getByText("Общие на весь проект")).toBeVisible();
  await expect(page.getByRole("button", { name: /Позиция 2/ })).toHaveCount(1); // only on day 2
  await page.screenshot({ path: testInfo.outputPath("days.png") });
  await page.getByRole("button", { name: /Позиция 2/ }).click();
  await page.getByRole("button", { name: "Копировать набор в День 3" }).click();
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
