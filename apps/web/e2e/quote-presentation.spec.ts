import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { renderEstimatePdf } from "../../api/src/modules/billing/pdf.ts";

const projectId = "11111111-1111-4111-8111-111111111111";
const at = "2026-06-01T10:00:00.000Z";
const project = { id: projectId, name: "TEST quote groups", clientId: "c1", venueId: null, status: "confirmed", operationStage: "prep", serviceMode: "full_service", startsAt: "2026-06-11T05:00:00.000Z", endsAt: "2026-06-11T20:00:00.000Z", rentalDays: 1, note: null };
const company = { name: "SEVER", requisites: "", phone: "", email: "", telegram: "", website: "", logoDataUrl: null };
const row = (n: number, name: string, source: string, priceEUR: number, discountValue = 0) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, projectId, source, sourceRefId: `10000000-0000-4000-8000-00000000000${n}`, section: source === "labor" ? "Crew" : "Equipment", zone: null, dayKeys: null, isShared: false, name, qty: 1, priceEUR, costEUR: 20, discountType: "percent", discountValue, comment: "SECRET_INTERNAL", hidden: false, clientExcluded: false, sortOrder: n, createdAt: at, updatedAt: at });
// Client amounts: 90 + 40 + 0 + 30 = 160. The stored labor name is a person.
const lines = [row(1, "Прожектор", "equipment", 100, 10), row(2, "Иван Петров", "labor", 40), row(3, "Кабель", "equipment", 0), row(4, "Экран", "equipment", 33.33, 10)];
const net = [90, 40, 0, 30];
const oldVersion = { id: "old", projectId, number: "OLD", documentTitle: "Старый документ", date: "2026-06-11", place: "Hall", clientName: "Client", totalEUR: 40, rateToEUR: 1, company, currency: "EUR", lang: "RU", lines: [{ id: lines[1]!.id, section: "Crew", name: "Историческое название", count: "1", priceEUR: 40, costEUR: 20, comment: "Historical" }], totalDiscountType: "percent", totalDiscountValue: 0, note: "", rentalPeriodDays: 3, templateId: "sever_a4", templateVersion: 1, createdAt: at };

async function setup(page: Page, structuredRole = true) {
  const created: any[] = [], pdfs: any[] = [], telegram: any[] = [], otherWrites: string[] = [];
  let versions: any[] = [oldVersion];
  await page.route("**/api/**", async route => {
    const request = route.request(), path = new URL(request.url()).pathname, method = request.method();
    const base = `/api/projects/${projectId}`;
    if (path === `${base}/invoice/versions` && method === "POST") {
      const body = request.postDataJSON(); created.push(body);
      const version = { ...body, projectId, id: `new-${created.length}`, createdAt: new Date(Date.UTC(2026, 5, 20) + created.length).toISOString() };
      versions = [version, ...versions];
      return route.fulfill({ json: version });
    }
    if (path === `${base}/invoice/pdf`) {
      const body = request.postDataJSON(); pdfs.push(body);
      return route.fulfill({ status: 200, headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="SEVER_EST-${body.number.replace(/^EST-/, "").replace(/^КП-/, "KP-")}.pdf"` }, body: await renderEstimatePdf(body) });
    }
    if (path === `${base}/invoice/pdf/telegram`) { telegram.push(request.postDataJSON()); return route.fulfill({ json: { sent: true, filename: "SEVER_EST-TEST.pdf" } }); }
    if (method !== "GET") { otherWrites.push(`${method} ${path}`); return route.fulfill({ status: 500, json: { message: "unexpected write" } }); }
    if (path === "/api/people/me") return route.fulfill({ json: { user: { id: "u", displayName: "Тест", mustChangePassword: false, telegramId: "123456" }, permissions: ["backoffice.access", "projects.view", "finance.view", "finance.manage"], isOwner: false } });
    if (path === "/api/notifications/unread-count") return route.fulfill({ json: { count: 0 } });
    if (path === "/api/app-settings/date-time") return route.fulfill({ json: { dateFormat: "DD.MM.YYYY", timeFormat: "24h" } });
    if (path === `/api/backoffice/projects/${projectId}` || path === base) return route.fulfill({ json: project });
    if (path === `${base}/estimate-lines`) return route.fulfill({ json: lines });
    if (path === `${base}/estimate-settings`) return route.fulfill({ json: { projectId, totalDiscountType: "percent", totalDiscountValue: 0 } });
    if (path === `${base}/invoice/versions`) return route.fulfill({ json: versions });
    if (path === `${base}/invoice`) {
      const rentalLines = lines.map((line, index) => ({ refId: line.id, source: line.source, clientExcluded: false, section: line.section, label: line.name, detail: line.comment, qty: 1, unitEUR: net[index], periods: 1, amountEUR: net[index], costEUR: line.costEUR }));
      const labor = { ...rentalLines[1]!, refId: lines[1]!.sourceRefId, label: structuredRole ? "Монтажник" : "Иван Петров", ...(structuredRole ? { quoteRoleTitle: "Монтажник" } : {}) };
      return route.fulfill({ json: { projectId, days: 1, rentalLines, laborLines: [labor], discountEUR: 0 } });
    }
    if (path === "/api/finance/invoice-company") return route.fulfill({ json: company });
    if (path === "/api/finance/fx") return route.fulfill({ json: [{ currency: "RSD", rateToEUR: 0.0085, updatedAt: at }] });
    if (path === "/api/clients") return route.fulfill({ json: [{ id: "c1", name: "Client" }] });
    return route.fulfill({ json: [] });
  });
  return { created, pdfs, telegram, otherWrites };
}

async function group(page: Page) {
  for (const name of ["Прожектор", "Монтажник", "Экран"]) await page.getByRole("checkbox", { name: `Выбрать ${name}`, exact: true }).check();
  await page.getByRole("textbox", { name: "Название группы для клиента" }).fill("Сцена под ключ");
  await page.getByRole("textbox", { name: "Раздел группы" }).fill("Услуги");
  await page.getByRole("textbox", { name: "Комментарий группы для клиента" }).fill("С монтажом");
  await page.getByRole("button", { name: "Объединить в документе" }).click();
  await expect(page.getByRole("group", { name: "Группа: Сцена под ключ" })).toBeVisible();
}
async function groupUndoGroup(page: Page) {
  await group(page);
  await page.getByRole("button", { name: "Разгруппировать" }).click();
  await expect(page.getByRole("checkbox", { name: "Выбрать Монтажник", exact: true })).toBeVisible();
  await group(page);
}
// 33.33 with 10% is 30.00; the group keeps the exact 13.33 EUR difference.
const groupedLine = { section: "Услуги", name: "Сцена под ключ", count: "1", priceEUR: 160, originalPriceEUR: 173.33, discountType: "fixed_eur", discountValue: 13.33, costEUR: 60, comment: "С монтажом" };
function expectGroupedDocument(document: any) {
  expect(document.lines).toHaveLength(2);
  expect(document.lines[0]).toMatchObject(groupedLine);
  expect(document.lines[1]).toMatchObject({ name: "Кабель", priceEUR: 0, comment: "" });
  expect(JSON.stringify(document)).not.toMatch(/Иван Петров|SECRET_/);
}

test("V2 group survives save, reload and PDF without estimate writes", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { created, pdfs, otherWrites } = await setup(page);
  await page.goto(`/backoffice-v2/projects/${projectId}?tab=proposal`);
  await page.getByRole("button", { name: "Создать версию" }).click();
  await groupUndoGroup(page);
  await expect(page.getByRole("textbox", { name: "Комментарий для клиента: Монтажник" })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("v2-quote-group.png"), fullPage: true });
  await page.getByRole("combobox", { name: "Валюта", exact: true }).selectOption("RSD");
  await page.getByRole("button", { name: "Сохранить версию" }).click();
  await expect.poll(() => created.length).toBe(1);
  expectGroupedDocument(created[0]);
  expect(created[0]).toMatchObject({ totalEUR: 160, currency: "RSD", rateToEUR: 0.0085 });

  await page.reload();
  const paper = page.getByLabel("Коммерческое предложение");
  await expect(paper).toContainText("Сцена под ключ");
  await expect(paper).not.toContainText("Монтажник");
  await expect.poll(() => pdfs.some(pdf => pdf.lines[0].name === "Сцена под ключ")).toBe(true);
  await page.getByRole("tab", { name: /OLD/ }).click();
  await expect(paper).toContainText("Историческое название");

  await page.goto(`/backoffice-v2/projects/${projectId}?tab=print`);
  const download = page.waitForEvent("download", { predicate: file => file.suggestedFilename().startsWith("SEVER_EST-KP-") });
  await page.getByRole("button", { name: /Скачать PDF/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("SEVER_EST-KP-2.pdf");
  await file.saveAs(testInfo.outputPath("v2-group-actual.pdf"));
  expect((await readFile((await file.path())!)).subarray(0, 4).toString()).toBe("%PDF");
  expectGroupedDocument(pdfs.at(-1));
  expect(pdfs.at(-1)).toMatchObject({ totalDiscountEUR: 0, currency: "RSD", rateToEUR: 0.0085 });
  expect(otherWrites).toEqual([]);
});

test("mobile group reaches Preview, PDF, Telegram and a reopened version without estimate writes", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const { created, pdfs, telegram, otherWrites } = await setup(page);
  await page.goto(`/projects/${projectId}/invoice`);
  await groupUndoGroup(page);
  await page.screenshot({ path: testInfo.outputPath("mobile-quote-group.png"), fullPage: true });
  await page.getByRole("button", { name: "Preview" }).click();
  const document = page.locator(".invoice-doc");
  await expect(document).toContainText("Сцена под ключ");
  await expect(document).not.toContainText("Монтажник");
  await expect(document).toContainText("−13.33 EUR");
  const download = page.waitForEvent("download", { predicate: file => file.suggestedFilename().startsWith("SEVER_EST-") });
  await page.getByRole("button", { name: "Скачать PDF" }).click();
  const file = await download;
  await file.saveAs(testInfo.outputPath("mobile-group-actual.pdf"));
  expect((await readFile((await file.path())!)).subarray(0, 4).toString()).toBe("%PDF");
  await expect.poll(() => pdfs.length).toBe(1);
  await expect(page.getByRole("button", { name: "В Telegram" })).toBeEnabled();
  await page.getByRole("button", { name: "В Telegram" }).click();
  await expect.poll(() => telegram.length).toBe(1);
  expect(created).toHaveLength(3);
  for (const saved of created) { expectGroupedDocument(saved); expect(saved.totalEUR).toBe(160); }
  expectGroupedDocument(pdfs[0]);
  expect(telegram[0]).toEqual(pdfs[0]);

  await page.reload();
  await page.getByRole("button", { name: "Итог" }).click();
  await page.getByRole("button", { name: /^EST-/ }).first().click();
  await expect(page.getByText(/Сцена под ключ · К/)).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /^Выбрать/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Скачать PDF" }).click();
  await expect.poll(() => pdfs.length).toBe(2);
  expect(pdfs[1].lines).toEqual(pdfs[0].lines);
  expect(otherWrites).toEqual([]);
});

for (const mobile of [false, true]) {
  test(`paid work without a structured role blocks a new ${mobile ? "mobile" : "V2"} document but not history`, async ({ page }) => {
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    const { created, pdfs, otherWrites } = await setup(page, false);
    await page.goto(mobile ? `/projects/${projectId}/invoice` : `/backoffice-v2/projects/${projectId}?tab=proposal`);
    if (!mobile) await page.getByRole("button", { name: "Создать версию" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "не связана с ролью проекта" })).toBeVisible();
    await expect(page.getByRole("button", { name: mobile ? "Preview" : "Сохранить версию" })).toBeDisabled();
    expect(created).toEqual([]);
    if (mobile) {
      await expect(page.getByRole("button", { name: "Скачать PDF" })).toBeDisabled();
      await page.getByRole("button", { name: "Итог" }).click();
      await page.getByRole("button", { name: /OLD/ }).click();
      await page.getByRole("button", { name: "Скачать PDF" }).click();
    }
    await expect.poll(() => pdfs.length).toBeGreaterThan(0);
    // The live project is billed for one day; the saved document keeps its own three.
    expect(pdfs.at(-1).rentalPeriodDays).toBe(3);
    if (mobile) expect(created).toEqual([expect.objectContaining({ rentalPeriodDays: 3, totalEUR: 40 })]);
    expect(pdfs.at(-1).lines[0]).toMatchObject({ name: "Историческое название", priceEUR: 40, comment: "Historical" });
    expect(otherWrites).toEqual([]);
  });
}
