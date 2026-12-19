import { expect, test, type Page } from "@playwright/test";

const extension = { id: "extension", typeId: "video", categoryId: "video", name: "E-3m3s", trackingMode: "serial" };
const dmx = {
  id: "dmx", typeId: "cables", name: "DMX 5m XLR3", trackingMode: "cable",
  attrs: { cableType: "DMX", lengthM: 5, sideAConnector: "XLR-3F", sideBConnector: "XLR-3M" },
};
const mic = {
  id: "audio", typeId: "cables", name: "Микрофонный 5m", trackingMode: "cable",
  attrs: { cableType: "Audio", lengthM: 5, sideAConnector: "XLR-3F", sideBConnector: "XLR-3M" },
};

async function website(page: Page, path = "/backoffice-v2/warehouse?tab=inventory", canManage = true) {
  const unit = { id: "item-12", modelId: "extension", assetTag: "E-3m3s-012", warehouseId: "w2", status: "in_stock" };
  const units = [unit];
  const writes: { path: string; query: string | null; body: Record<string, unknown> }[] = [];
  const stock = { modelId: "dmx", warehouseId: "w2", zoneId: "shelf", inStock: 12, total: 20, onProjects: 5, inRepair: 3 };
  await page.route("**/api/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const p = url.pathname;
    if (request.method() !== "GET") writes.push({ path: p, query: url.searchParams.get("warehouseId"), body: request.postDataJSON() });
    if (p === "/api/people/me") return route.fulfill({ json: { user: { id: "u", displayName: "Тест", mustChangePassword: false }, isOwner: false, permissions: ["warehouse.view", "backoffice.access", ...(canManage ? ["warehouse.catalog.manage"] : [])] } });
    if (p === "/api/equipment/models") return route.fulfill({ json: [extension, dmx, mic] });
    if (p === "/api/equipment/units") {
      if (request.method() === "POST") {
        const created = { ...unit, id: "item-13", ...request.postDataJSON() };
        units.push(created);
        return route.fulfill({ status: 201, json: created });
      }
      return route.fulfill({ json: units });
    }
    if (p === "/api/equipment/types") return route.fulfill({ json: [{ id: "video", name: "Video equipment", trackingMode: "serial" }] });
    if (p === "/api/equipment/cable-settings") return route.fulfill({ json: { connectors: ["XLR-3F", "XLR-3M"], nameFormat: ["[sideA]", "→", "[sideB]", "·", "[length] м"], extensionNameFormat: ["E[length]m[outlets]s"] } });
    if (p === "/api/equipment/categories") return route.fulfill({ json: [{ id: "video", name: "Video equipment" }] });
    if (p === "/api/equipment/warehouses") return route.fulfill({ json: [{ id: "w1", name: "Главный склад", isDefault: true }, { id: "w2", name: "Второй склад", isDefault: false }] });
    if (p.endsWith("/stock")) {
      if (request.method() === "PUT") {
        stock.total = request.postDataJSON().total;
        stock.inStock = stock.total - stock.onProjects - stock.inRepair;
      }
      return route.fulfill({ json: stock });
    }
    if (p === "/api/notifications/unread-count") return route.fulfill({ json: { count: 0 } });
    if (p === "/api/app-settings/date-time") return route.fulfill({ json: { dateFormat: "DD.MM.YYYY", timeFormat: "24h" } });
    return route.fulfill({ json: [] });
  });
  await page.goto(path, { waitUntil: "domcontentloaded" });
  return writes;
}

test("adds a serial unit from Stocklist with the correct model and warehouse", async ({ page }) => {
  const writes = await website(page);
  await page.getByRole("button", { name: "Второй склад", exact: true }).click();
  await page.getByRole("button", { name: /E-3m3s.*на складе/ }).click();
  await page.getByRole("button", { name: "+ Единица", exact: true }).click();
  await expect(page.getByLabel("Модель", { exact: true })).toHaveValue("E-3m3s");
  await expect(page.getByRole("dialog", { name: "Добавить единицу" }).getByRole("button", { name: "Склад", exact: true })).toHaveText("Второй склад");
  await page.getByLabel("Количество для E-3m3s-").fill("1");
  await page.getByRole("button", { name: "Создать", exact: true }).click();
  await expect(page.getByText("E-3m3s-013 создан", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Созданные номера")).toHaveValue("E-3m3s-013");
  expect(writes).toEqual([{ path: "/api/equipment/units", query: null, body: { modelId: "extension", assetTag: "E-3m3s-013", warehouseId: "w2" } }]);
});

test("finds XLR and DMX together and reconciles only the chosen warehouse without clearing its zone", async ({ page }) => {
  const writes = await website(page);
  await page.getByRole("searchbox").fill("XLR");
  const row = page.locator(".warehouse-quantity-row").filter({ hasText: "DMX 5m XLR3" });
  await expect(row.getByText("Назначение: DMX · 5 м")).toBeVisible();
  await expect(row.getByText("Разъёмы: XLR-3F → XLR-3M")).toBeVisible();
  await expect(page.getByText("Микрофонный 5m")).toBeVisible();
  expect(writes).toEqual([]);
  await row.getByRole("button", { name: "Сверить остаток" }).click();
  await page.getByRole("dialog", { name: "Сверить остаток" }).getByRole("button", { name: "Склад", exact: true }).click();
  await page.getByRole("listbox").getByRole("option", { name: "Второй склад", exact: true }).click();
  const qty = page.getByLabel("Общее количество");
  await expect(qty).toHaveValue("20");
  await qty.fill("7");
  await expect(page.getByRole("button", { name: "Сохранить количество" })).toBeDisabled();
  await qty.fill("21");
  await page.getByRole("button", { name: "Сохранить количество" }).click();
  await expect(page.getByText("Остаток сохранён: 21 шт.")).toBeVisible();
  expect(writes).toEqual([{ path: "/api/equipment/models/dmx/stock", query: "w2", body: { total: 21, zoneId: "shelf" } }]);
});

test("finds a serial extension in cables regardless of its old Video equipment category and keeps the viewer read-only", async ({ page }) => {
  const writes = await website(page, "/backoffice-v2/warehouse?tab=cables", false);
  await page.getByRole("searchbox").fill("удлинитель");
  await page.getByRole("button", { name: /E-3m3s/ }).click();
  await expect(page.getByRole("button", { name: /E-3m3s-012/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "+ Единица", exact: true })).toHaveCount(0);
  await page.getByRole("searchbox").fill("XLR");
  await expect(page.getByText("DMX 5m XLR3")).toBeVisible();
  await expect(page.getByRole("button", { name: "Сверить остаток" })).toHaveCount(0);
  expect(writes).toEqual([]);
});
