import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

/**
 * Real API and browser, synthetic orders. Needs a disposable local sever_test
 * filled by apps/api/test/site-order-browser-seed.ts; SITE_ORDER_SEED names its
 * output. Every run decides the seeded orders, so seed again before the next one.
 */
const file = process.env.SITE_ORDER_SEED;
type Seed = { owner: string; manager: string; crew: string; imported: string; projectId: string; review: Record<string, string>; conversion?: Record<string, { id: string; projectId: string }> };
const seed = (file ? JSON.parse(readFileSync(file, "utf8")) : {}) as Seed;
test.skip(!file, "SITE_ORDER_SEED is not set");
test.beforeEach(async ({ baseURL, page }) => { const target = new URL(baseURL!); expect(target.hostname).toBe("127.0.0.1"); expect(["4587","4593"]).toContain(target.port); await page.route("**/*", route => new URL(route.request().url()).origin === target.origin ? route.continue() : route.abort("blockedbyclient")); });

/** Signs in and records everything the page changes. */
async function as(page: Page, token: string) {
  const changes: string[] = [];
  page.on("request", request => { if (request.method() !== "GET") changes.push(`${request.method()} ${new URL(request.url()).pathname}`); });
  await page.addInitScript(value => localStorage.setItem("sever.token", value), token);
  return changes;
}
const block = (page: Page, name: string) => page.getByRole("region", { name });
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function expectImportedOrder(page: Page) {
  await expect(block(page, "Расчёт с сайта").getByRole("listitem")).toHaveCount(2);
  await expect(block(page, "Расчёт с сайта").getByText("Проверен", { exact: true })).toBeVisible();
  await expect(block(page, "Запрошено").getByRole("listitem")).toHaveCount(3);
  await expect(block(page, "Запрошено").getByText("Не бронь")).toBeVisible();
  await expect(block(page, "Забронировано").getByText("Броней нет")).toBeVisible();
}

test("V2: opens the queue from the menu, dismisses with a reason and reads the order on its project", async ({ page }, info) => {
  const id = seed.review[info.project.name]!, changes = await as(page, seed.owner);
  await page.goto("/backoffice-v2/projects?tab=list");
  await page.getByRole("link", { name: /^Заявки с сайта/ }).click();
  await page.getByRole("button", { name: new RegExp(`Браузер ${info.project.name}`) }).click();
  await expect(page).toHaveURL(new RegExp(`tab=requests&order=${id}`));
  await expect(page.getByText("Товар с сайта не сопоставлен с каталогом")).toBeVisible();
  await expect(block(page, "Забронировано").getByText("Проекта ещё нет")).toBeVisible();
  await page.screenshot({ path: info.outputPath("order.png"), fullPage: true });

  await page.getByRole("button", { name: "Отклонить" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Отклонить заявку" })).toBeDisabled();
  await dialog.getByLabel("Причина").fill("Проверка в браузере");
  await dialog.getByRole("button", { name: "Отклонить заявку" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Проверка в браузере")).toBeVisible();
  await expect(page.getByRole("button", { name: /Повторить проверку|^Отклонить$/ })).toHaveCount(0);

  await page.getByRole("button", { name: "‹ Все заявки" }).click();
  await page.getByRole("button", { name: "Создан черновик" }).first().click();
  await page.getByRole("button", { name: /Браузер Импорт/ }).click();
  await expectImportedOrder(page);
  await page.getByRole("button", { name: "Открыть проект" }).click();
  await page.getByRole("link", { name: "Заявка с сайта", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${seed.projectId}\\?tab=site-order`));
  await expectImportedOrder(page);
  expect(await fits(page)).toBe(true);
  await page.screenshot({ path: info.outputPath("project.png"), fullPage: true });
  expect(changes).toEqual([`POST /api/site-orders/${id}/dismiss`]);
});

test("old Backoffice: the project list leads to the queue", async ({ page }) => {
  await as(page, seed.owner);
  await page.goto("/backoffice-old?domain=projects");
  await page.getByRole("link", { name: /^Заявки с сайта/ }).click();
  await expect(page).toHaveURL(/\/site-orders$/);
  await expect(page.getByRole("group", { name: "Состояние заявок" })).toBeVisible();
});

test("without siteOrders.view there is no entry, no screen and no customer", async ({ page }) => {
  await as(page, seed.manager);
  await page.goto("/backoffice-v2/projects?tab=list");
  await expect(page.getByRole("link", { name: "Расписание" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /Заявки с сайта/ })).toHaveCount(0);
  await page.goto("/backoffice-v2/projects?tab=requests");
  await expect(page.getByText("Заявки с сайта недоступны")).toBeVisible();
  await page.goto("/site-orders");
  await expect(page).not.toHaveURL(/site-orders/);
  await expect(page.locator("body")).not.toContainText("Браузер");
});

test.describe("390 px", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test.beforeEach(({}, info) => { test.skip(info.project.name !== "desktop-1440", "one phone run is enough"); });

  test("opens the queue from Planning and reloads an order that changed meanwhile", async ({ page }, info) => {
    const id = seed.review["mobile-390"]!, changes = await as(page, seed.owner);
    await page.goto("/projects");
    await page.getByRole("link", { name: /^Заявки с сайта/ }).click();
    expect(await fits(page)).toBe(true);
    await page.screenshot({ path: info.outputPath("list.png"), fullPage: true });
    await page.getByRole("button", { name: /Браузер mobile-390/ }).click();
    await expect(page).toHaveURL(new RegExp(`/site-orders/${id}$`));
    expect(await fits(page)).toBe(true);
    await page.screenshot({ path: info.outputPath("order.png"), fullPage: true });

    // Somebody else retries it first.
    const headers = { authorization: `Bearer ${seed.owner}` };
    const { version } = await (await page.request.get(`/api/site-orders/${id}`, { headers })).json() as { version: string };
    expect((await page.request.post(`/api/site-orders/${id}/retry`, { headers, data: { version } })).ok()).toBe(true);
    await page.getByRole("button", { name: "Повторить проверку" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Заявка уже изменилась" })).toBeVisible();
    await expect(page.getByText("Обрабатывается")).toBeVisible();
    await expect(page.getByRole("button", { name: "Повторить проверку" })).toHaveCount(0);
    expect(changes).toEqual([`POST /api/site-orders/${id}/retry`]);
  });

  test("shows assigned crew the order of their project without sums or the queue", async ({ page }, info) => {
    const changes = await as(page, seed.crew);
    await page.goto(`/projects/${seed.projectId}`);
    await page.getByRole("tab", { name: "Заявка с сайта" }).click();
    await expect(page.getByText("Нет доступа к суммам")).toBeVisible();
    await expect(block(page, "Запрошено").getByRole("listitem")).toHaveCount(3);
    await expect(page.locator(".site-order")).not.toContainText("€");
    expect(await fits(page)).toBe(true);
    await page.screenshot({ path: info.outputPath("project.png"), fullPage: true });
    await page.goto("/projects");
    await expect(page.getByText(/Заказ с сайта/).first()).toBeVisible();
    await expect(page.getByRole("link", { name: /Заявки с сайта/ })).toHaveCount(0);
    expect(changes).toEqual([]);
  });
});

async function performConversion(page: Page, input: { id: string; projectId: string }, changes: string[], info: import("@playwright/test").TestInfo) {
  await expect(block(page, "Забронировано").getByText("Броней нет")).toBeVisible();
  await page.getByRole("button", { name: "Проверить доступность и перенести" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Подтвердить перенос" })).toBeDisabled();
  await expect(dialog.getByText(/Сумма с сайта:/)).toBeVisible();
  await page.screenshot({ path: info.outputPath("conversion-preview.png"), fullPage: true });
  expect(await fits(page)).toBe(true);
  await dialog.getByLabel(/Фактическая стоимость подрядчика/).fill("37.25");
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Подтвердить перенос" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Перенесено в брони и планы подрядчиков")).toBeVisible();
  await expect(block(page,"Забронировано").getByRole("listitem")).toHaveCount(2);
  await expect(block(page,"План подрядчиков").getByRole("listitem")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Проверить доступность и перенести" })).toHaveCount(0);
  expect(await fits(page)).toBe(true);
  await page.screenshot({ path: info.outputPath("conversion-done.png"), fullPage: true });
  const headers = { authorization: `Bearer ${seed.owner}` };
  const invoice = await (await page.request.get(`/api/projects/${input.projectId}/invoice`, { headers })).json();
  expect(invoice).toMatchObject({ subtotalEUR: 149.4, discountEUR: 14.94, rentalEUR: 134.46, contractorCostEUR: 37.25 });
  expect(changes).toEqual([`POST /api/site-orders/${input.id}/convert`]);
}

test("R6 desktop: queue → verified preview → explicit conversion, exact estimate", async ({ page }, info) => {
  test.skip(!seed.conversion, "R6 synthetic seed is missing");
  const input = seed.conversion![info.project.name]!, changes = await as(page, seed.owner);
  await page.goto("/backoffice-v2/projects?tab=list");
  await page.getByRole("link", { name: /^Заявки с сайта/ }).click();
  await page.getByRole("button", { name: "Создан черновик" }).first().click();
  await page.getByRole("button", { name: new RegExp(`Браузер перенос ${info.project.name}`) }).click();
  await performConversion(page, input, changes, info);
});

test.describe("R6 390 px", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("mobile Planning → explicit conversion", async ({ page }, info) => {
    test.skip(info.project.name !== "desktop-1440" || !seed.conversion, "one synthetic phone run");
    const input = seed.conversion!["mobile-390"]!, changes = await as(page, seed.owner);
    await page.goto("/projects");
    await page.getByRole("link", { name: /^Заявки с сайта/ }).click();
    await page.getByRole("button", { name: "Создан черновик" }).first().click();
    await page.getByRole("button", { name: /Браузер перенос mobile-390/ }).click();
    await performConversion(page, input, changes, info);
  });
});