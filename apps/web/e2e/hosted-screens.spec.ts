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

for (const path of ["/backoffice-v2/finance?tab=accounts", "/backoffice-v2/finance?tab=operations", "/backoffice-v2/people?tab=applications", "/backoffice-v2/settings", "/backoffice-v2/warehouse?tab=repair", "/backoffice-v2/supplies?tab=history"]) {
  test(`${path} opens without crashing`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator(".bo2-legacy")).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
  });
}

test("today shows current rentals, finance and resolves a lost unit", async ({ page }) => {
  const project = { id: "p1", name: "Форум", clientId: "c1", venueId: null, status: "confirmed", operationStage: "prep", startsAt: null, endsAt: null, note: null };
  const resolved: string[] = [];
  await page.route("**/api/backoffice/today", route => route.fulfill({ json: { generatedAt: "2026-12-05T10:00:00Z", current: [{ project, clientName: "Клиент А", unitsOnProject: 4, finance: null }], upcoming: [], debts: [{ projectId: "p1", projectName: "Форум", clientName: "Клиент А", debtEUR: 300 }], financeSummary: { revenueEUR: 1000, paidEUR: 0, clientDebtEUR: 300, recordedCostEUR: 400, contractorDebtEUR: 50, profitAfterRecordedCostEUR: 600, accountBalances: [{ currency: "EUR", balance: 125 }] }, problems: [{ id: "pr1", kind: "unit_lost", severity: "high", title: "Утеря SN-9", detail: "Не вернулся", refs: {}, resolved: false, createdAt: "2026-12-01T00:00:00Z", resolvedAt: null }] } }));
  await page.route("**/api/equipment/problems/pr1/resolve", route => { resolved.push("pr1"); return route.fulfill({ json: {} }); });
  await page.goto("/backoffice-v2");
  await expect(page.getByRole("link", { name: "Форум" }).first()).toBeVisible();
  await expect(page.getByText("Утеря SN-9")).toBeVisible();
  await expect(page.getByText("Выручка")).toBeVisible();
  await page.getByRole("button", { name: "Скрыть" }).click();
  await expect.poll(() => resolved.length).toBe(1);
});
