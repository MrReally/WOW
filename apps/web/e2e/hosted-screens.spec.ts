import { expect, test } from "@playwright/test";

const permissions = ["backoffice.access", "finance.view", "finance.manage", "people.view", "people.manage", "roles.manage", "venues.view", "venues.manage", "projects.view", "projects.manage", "projects.reservation.manage", "warehouse.view", "supplies.view", "apex.view"];

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/api/people/me") return route.fulfill({ json: { user: { id: "u", displayName: "Тест", mustChangePassword: false }, permissions, isOwner: false } });
    if (p === "/api/app-settings/date-time") return route.fulfill({ json: { dateFormat: "DD.MM.YYYY", timeFormat: "24h" } });
    if (p === "/api/finance/accounts") return route.fulfill({ json: [{ id: "a1", name: "Касса", balance: 125, currency: "EUR", currencyCode: "EUR" }] });
    if (p === "/api/venues") return route.fulfill({ json: [{ id: "v1", name: "Площадка Север", isVenue: true, address: "Адрес", archivedAt: null }] });
    if (p === "/api/equipment/contractors") return route.fulfill({ json: [{ id: "c1", name: "Подрядчик Свет", contacts: null }] });
    return route.fulfill({ json: [] });
  });
});

for (const [path, text] of [
  ["/backoffice-v2/venues", "Площадка Север"],
  ["/backoffice-v2/contractors", "Подрядчик Свет"],
] as const) {
  test(`${path} is the full screen inside the v2 shell`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByText(text).first()).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
  });
}

for (const path of ["/backoffice-v2/finance?tab=accounts", "/backoffice-v2/people?tab=applications", "/backoffice-v2/settings", "/backoffice-v2/warehouse?tab=repair", "/backoffice-v2/supplies?tab=history"]) {
  test(`${path} opens without crashing`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator(".bo2-legacy")).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
  });
}

test("finance operations opens as a v2 table with an empty state", async ({ page }) => {
  await page.route("**/api/backoffice/finance/transactions?**", route => route.fulfill({ json: { items: [], nextCursor: null, total: 0, deletedCount: 0 } }));
  await page.goto("/backoffice-v2/finance?tab=operations");
  await expect(page.getByRole("region", { name: "Финансовые операции" })).toBeVisible();
  await expect(page.getByText("Операций за период нет")).toBeVisible();
  await expect(page.locator(".design-tabs")).toHaveCount(0);
});

test("today keeps its empty states inside the same blocks", async ({ page }) => {
  await page.route("**/api/today", route => route.fulfill({ json: { directions: { projects: { state: "ok", count: 0, items: [] }, warehouse: { state: "ok", count: 0, items: [] }, people: { state: "ok", count: 0, items: [] }, money: { state: "ok", count: 0, items: [] } }, nextProject: null, readiness: [], events: [] } }));
  await page.route("**/api/today/quick-actions", route => route.fulfill({ json: [] }));
  await page.route("**/api/activity**", route => route.fulfill({ json: [] }));
  await page.goto("/backoffice-v2");
  await expect(page.getByText("Нет событий на 10 дней")).toBeVisible();
  await expect(page.getByText("Пока нет действий")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Ближайшие события" })).toBeVisible();
});
