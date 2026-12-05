import { expect, test, type Page } from "@playwright/test";

const projectId = "11111111-1111-4111-8111-111111111111";
const project = { id: projectId, name: "Форум «Север-Энерго»", clientId: "c1", venueId: null, status: "confirmed", operationStage: "prep", serviceMode: "full_service", startsAt: "2026-06-11T05:00:00.000Z", endsAt: "2026-06-13T20:00:00.000Z", note: null };
const at = "2026-06-01T10:00:00.000Z";
const warehouse = { id: "w1", name: "Основной склад", isDefault: true };
const item = { id: "i1", sku: "TAPE", name: "Гаффер-лента", kind: "supply", categoryId: null, groupName: null, measurementKind: "count", baseUnit: "roll", active: true, createdAt: at };
const stock = { itemId: "i1", warehouseId: "w1", currentQty: 2, minimumQty: 5, maximumQty: 20, incomingQty: 0, needsReorder: true, recommendedOrderQty: 18, createdAt: at, updatedAt: at };

async function open(page: Page, path: string, permissions: string[]) {
  const log: { method: string; path: string }[] = [];
  await page.route("**/api/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const p = url.pathname;
    if (request.method() !== "GET") log.push({ method: request.method(), path: p });
    if (p === "/api/people/me") return route.fulfill({ json: { user: { id: "u", displayName: "Тест", mustChangePassword: false }, permissions, isOwner: false } });
    if (p === "/api/app-settings/date-time") return route.fulfill({ json: { dateFormat: "DD.MM.YYYY", timeFormat: "24h" } });
    if (p === "/api/notifications") return route.fulfill({ json: [] });
    if (p === "/api/notifications/unread-count") return route.fulfill({ json: { count: 0 } });
    if (p === "/api/projects" && url.searchParams.get("mine")) return route.fulfill({ json: [project] });
    if (p === `/api/backoffice/projects/${projectId}` || p === `/api/projects/${projectId}`) return route.fulfill({ json: project });
    if (p === "/api/clients") return route.fulfill({ json: [{ id: "c1", name: "Клиент" }] });
    if (p === "/api/equipment/warehouses") return route.fulfill({ json: [warehouse] });
    if (p === "/api/catalog/items") return route.fulfill({ json: [item] });
    if (p === "/api/supplies/stock") return route.fulfill({ json: [stock] });
    if (["/api/venues", "/api/catalog/categories", "/api/supplies/containers", "/api/supplies/movements", "/api/supplies/receipts"].includes(p) || p.endsWith("/timings") || p.endsWith("/tasks") || p.endsWith("/checklist") || p.endsWith("/operation-events") || p.endsWith("/operation-unit-marks") || p.endsWith("/contractor-orders") || p.endsWith("/reservations") || p.endsWith("/assignments") || p.endsWith("/roles")) return route.fulfill({ json: [] });
    if (p.startsWith("/api/equipment/")) return route.fulfill({ json: [] });
    return route.fulfill({ json: {} });
  });
  await page.goto(path);
  return log;
}

test("supplies shows stock inside the v2 shell and flags what needs reordering", async ({ page }) => {
  await open(page, "/backoffice-v2/supplies", ["backoffice.access", "supplies.view", "supplies.move", "supplies.purchase.manage", "supplies.catalog.manage"]);
  await expect(page.getByText("Гаффер-лента").first()).toBeVisible();
  await expect(page.getByText("К закупке").first()).toBeVisible();
  await expect(page).toHaveURL(/\/backoffice-v2\/supplies/);
  await expect(page.getByRole("button", { name: "+ Расходник" })).toBeVisible();
});

test("supplies hides the add button without supplies.catalog.manage", async ({ page }) => {
  await open(page, "/backoffice-v2/supplies", ["backoffice.access", "supplies.view"]);
  await expect(page.getByText("Гаффер-лента").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "+ Расходник" })).toHaveCount(0);
});

test("operations lists my projects, opens one inside v2 and leaves for the project card", async ({ page }) => {
  await open(page, "/backoffice-v2/operations", ["backoffice.access", "operations.view", "projects.view", "plans.view"]);
  await expect(page.getByText("Форум «Север-Энерго»").first()).toBeVisible();
  await page.getByRole("button", { name: /Форум/ }).click();
  await expect(page).toHaveURL(new RegExp(`/backoffice-v2/operations/projects/${projectId}`));
  await page.getByRole("button", { name: "Проект", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/backoffice-v2/projects/${projectId}$`));
  await expect(page.getByRole("heading", { name: "Форум «Север-Энерго»" })).toBeVisible();
});
