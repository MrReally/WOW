import { expect, test, type Page } from "@playwright/test";
test.beforeEach(async ({ context, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  // Each test supplies its own page-level synthetic API fixtures. Reject all
  // unmatched API calls and external script/network requests, never proxy them.
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    return url.origin === origin && !url.pathname.startsWith("/api/")
      ? route.continue()
      : route.abort("blockedbyclient");
  });
});

const projectId = "11111111-1111-4111-8111-111111111111";
const project = { id: projectId, name: "Форум «Север-Энерго»", clientId: "c1", venueId: null, status: "confirmed", operationStage: "prep", serviceMode: "full_service", startsAt: "2026-06-11T05:00:00.000Z", endsAt: "2026-06-13T20:00:00.000Z", note: null };
const at = "2026-06-01T10:00:00.000Z";
const warehouse = { id: "w1", name: "Основной склад", isDefault: true };
const item = { id: "i1", sku: "TAPE", name: "Гаффер-лента", kind: "supply", categoryId: null, groupName: null, measurementKind: "count", baseUnit: "roll", active: true, createdAt: at };
const stock = { itemId: "i1", warehouseId: "w1", currentQty: 2, minimumQty: 5, maximumQty: 20, incomingQty: 0, needsReorder: true, recommendedOrderQty: 18, createdAt: at, updatedAt: at };

async function open(page: Page, path: string, permissions: string[], withProgress = false) {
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
    const currentProject = withProgress ? { ...project, operationStage: "pickup" } : project;
    if (p === "/api/projects" && url.searchParams.get("mine")) return route.fulfill({ json: [currentProject] });
    if (p === `/api/backoffice/projects/${projectId}` || p === `/api/projects/${projectId}`) return route.fulfill({ json: currentProject });
    if (withProgress) {
      if (p.endsWith("/reservations")) return route.fulfill({ json: [{ id: "r", modelId: "m-par", qty: 14, resolvedUnitIds: ["par-1"], isReserve: false }] });
      if (p === "/api/equipment/models") return route.fulfill({ json: [{ id: "m-par", name: "PAR", trackingMode: "serial" }] });
      if (p === "/api/equipment/units") return route.fulfill({ json: [{ id: "par-1", modelId: "m-par", assetTag: "PAR-001", warehouseId: warehouse.id, status: "on_project", currentProjectId: projectId }] });
      if (p.endsWith("/operation-unit-marks")) return route.fulfill({ json: [{ unitId: "par-1", stage: "pickup", status: "picked" }] });
      if (p.endsWith("/contractor-items")) return route.fulfill({ json: [
        { id: "c-par", name: "LED PAR от Лиса", kind: "equipment", qty: 8, orderId: null, receivedAt: null, returnedAt: null, contractorId: "lis" },
      ] });
      if (p === "/api/equipment/contractors") return route.fulfill({ json: [{ id: "lis", name: "Лис" }] });
    }
    if (p === "/api/clients") return route.fulfill({ json: [{ id: "c1", name: "Клиент" }] });
    if (p === "/api/equipment/warehouses") return route.fulfill({ json: [warehouse] });
    if (p === "/api/catalog/items") return route.fulfill({ json: [item] });
    if (p === "/api/supplies/stock") return route.fulfill({ json: [stock] });
    if (["/api/venues", "/api/catalog/categories", "/api/supplies/containers", "/api/supplies/movements", "/api/supplies/receipts"].includes(p) || p.endsWith("/timings") || p.endsWith("/tasks") || p.endsWith("/checklist") || p.endsWith("/operation-events") || p.endsWith("/operation-unit-marks") || p.endsWith("/contractor-orders") || p.endsWith("/reservations") || p.endsWith("/assignments") || p.endsWith("/roles")) return route.fulfill({ json: [] });
    if (p.startsWith("/api/equipment/")) return route.fulfill({ json: [] });
    return route.fulfill({ json: {} });
  });
  await page.goto(path, { waitUntil: "domcontentloaded" });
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

test("operations counts owned equipment and subcontractor handover separately without writes", async ({ page }) => {
  const log = await open(page, `/backoffice-v2/operations/projects/${projectId}`, ["backoffice.access", "operations.view", "projects.view", "operations.contractor_turnover.view"], true);
  const progress = page.getByRole("progressbar", { name: "Прогресс по оборудованию · Забор" });
  await expect(progress).toHaveAttribute("value", "1");
  await expect(progress).toHaveAttribute("max", "22");
  await expect(page.getByText("Свой склад: забрано 1 из 14")).toBeVisible();
  await expect(page.getByText("Подряд: принято 0 из 8")).toBeVisible();
  await page.getByRole("button", { name: "Открыть подряд" }).click();
  await expect(page.getByRole("tab", { name: "Подряд" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("LED PAR от Лиса")).toBeVisible();
  expect(log).toEqual([]);
});

test("Operations packs counted terminators before independently issuing them", async ({ page }) => {
  let stage = "prep";
  let packedQty = 0;
  let issuedQty = 0;
  const writes: string[] = [];
  const quantityMark = `/api/projects/${projectId}/operation-quantity-marks/r-cable`;
  const pickup = "/api/operations/issue";
  await page.route("**/api/**", route => {
    const request = route.request();
    const p = new URL(request.url()).pathname;
    if (request.method() !== "GET") writes.push(p);
    const cable = { id: "r-cable", modelId: "m-cable", qty: 5, packedQty, resolvedUnitIds: [], isReserve: false };
    if (p === quantityMark) {
      packedQty = request.postDataJSON().qty;
      return route.fulfill({ json: { ...cable, packedQty } });
    }
    if (p.endsWith("/operation-stage")) {
      stage = request.postDataJSON().stage;
      return route.fulfill({ json: { ...project, operationStage: stage } });
    }
    if (p === pickup) {
      issuedQty += request.postDataJSON().quantityLines[0].qty;
      return route.fulfill({ json: {} });
    }
    if (p === "/api/people/me") return route.fulfill({ json: { user: { id: "u", displayName: "Проверка", mustChangePassword: false }, permissions: ["operations.view", "projects.view", "projects.manage"], isOwner: false } });
    if (p === "/api/app-settings/date-time") return route.fulfill({ json: { dateFormat: "DD.MM.YYYY", timeFormat: "24h" } });
    if (p === "/api/notifications/unread-count") return route.fulfill({ json: { count: 0 } });
    if (p === `/api/projects/${projectId}`) return route.fulfill({ json: { ...project, operationStage: stage } });
    if (p === "/api/equipment/models") return route.fulfill({ json: [{ id: "m-cable", name: "DMX Terminator XLR3 120 Ω", trackingMode: "cable", effectiveReservationAssignmentMode: "operations" }] });
    if (p === "/api/equipment/warehouses") return route.fulfill({ json: [warehouse] });
    if (p.endsWith("/reservations")) return route.fulfill({ json: [cable] });
    if (p.endsWith("/journal")) return route.fulfill({ json: issuedQty ? [{ action: "issued", modelId: "m-cable", qty: issuedQty }] : [] });
    return route.fulfill({ json: [] });
  });
  await page.goto(`/operations/projects/${projectId}`);
  const quantity = page.getByRole("spinbutton", { name: /Количество в зоне забора: DMX Terminator/ });
  await expect(quantity).toHaveValue("5");
  await quantity.fill("2");
  await page.getByRole("button", { name: "Отметить в зоне забора" }).click();
  await expect(page.getByText("В зоне забора: 2 из 5", { exact: true })).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveAttribute("value", "2");
  expect(writes).toEqual([quantityMark]);
  expect(issuedQty).toBe(0);
  await page.reload();
  await expect(page.getByText("В зоне забора: 2 из 5", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Снять отметку" }).click();
  await expect(page.getByText("В зоне забора: 0 из 5", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Далее · Забор" }).click();
  await expect(quantity).toHaveCount(0);
  await page.getByRole("button", { name: "Выдать 5" }).click();
  expect(writes).toEqual([quantityMark, quantityMark, `/api/projects/${projectId}/operation-stage`, pickup]);
  expect(issuedQty).toBe(5);
});

for (const { view, path, viewport } of [
  { view: "mobile", path: `/operations/projects/${projectId}`, viewport: { width: 390, height: 844 } },
  { view: "backoffice v2", path: `/backoffice-v2/operations/projects/${projectId}`, viewport: { width: 1440, height: 900 } },
]) {
  test(`assembly labels preserve two independent serial marks in ${view}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const unitId = "par-1";
    const marksPath = `/api/projects/${projectId}/operation-unit-marks`;
    type Mark = { unitId: string; stage: string; status: string };
    // A saved pre-existing mark must be displayed under the new label with no writes.
    let marks: Mark[] = [{ unitId, stage: "prep", status: "ready" }];
    const writes: { path: string; method: string; body: unknown }[] = [];
    await page.route("**/api/**", route => {
      const request = route.request();
      const url = new URL(request.url());
      const p = url.pathname;
      if (request.method() !== "GET") writes.push({ path: p, method: request.method(), body: request.postDataJSON() });
      if (p === marksPath) {
        if (request.method() === "PUT") {
          const mark = request.postDataJSON() as Mark;
          marks = [...marks.filter(item => item.status !== mark.status), mark];
          return route.fulfill({ json: mark });
        }
        if (request.method() === "DELETE") {
          const mark = request.postDataJSON() as Mark;
          marks = marks.filter(item => item.status !== mark.status);
          return route.fulfill({ json: {} });
        }
        return route.fulfill({ json: marks });
      }
      if (p === "/api/people/me") return route.fulfill({ json: { user: { id: "u", displayName: "Проверка", mustChangePassword: false }, permissions: ["backoffice.access", "operations.view", "projects.view", "projects.manage"], isOwner: false } });
      if (p === "/api/app-settings/date-time") return route.fulfill({ json: { dateFormat: "DD.MM.YYYY", timeFormat: "24h" } });
      if (p === "/api/notifications/unread-count") return route.fulfill({ json: { count: 0 } });
      if (p === "/api/projects" && url.searchParams.get("mine")) return route.fulfill({ json: [project] });
      if (p === `/api/backoffice/projects/${projectId}` || p === `/api/projects/${projectId}`) return route.fulfill({ json: project });
      if (p === "/api/equipment/models") return route.fulfill({ json: [{ id: "m-par", name: "PAR", trackingMode: "serial" }] });
      if (p === "/api/equipment/units") return route.fulfill({ json: [{ id: unitId, modelId: "m-par", assetTag: "PAR-001", warehouseId: warehouse.id, status: "in_stock", currentProjectId: null }] });
      if (p === "/api/equipment/warehouses") return route.fulfill({ json: [warehouse] });
      if (p.endsWith("/reservations")) return route.fulfill({ json: [{ id: "r", modelId: "m-par", qty: 1, resolvedUnitIds: [unitId], isReserve: false }] });
      return route.fulfill({ json: [] });
    });
    await page.goto(path, { waitUntil: "domcontentloaded" });
    const checked = page.getByRole("button", { name: "Снять: Комплект проверен", exact: true });
    const packed = page.getByRole("button", { name: "В зоне забора", exact: true });
    await expect(checked).toBeVisible();
    await expect(packed).toBeVisible();
    expect(writes).toEqual([]);
    await packed.click();
    const markedPacked = page.getByRole("button", { name: "Снять: В зоне забора", exact: true });
    await expect(markedPacked).toBeVisible();
    await expect(checked).toBeVisible();
    await expect(page.getByText("Комплект проверен · В зоне забора", { exact: true })).toBeVisible();
    await checked.click();
    await expect(page.getByRole("button", { name: "Комплект проверен", exact: true })).toBeVisible();
    await expect(markedPacked).toBeVisible();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(markedPacked).toBeVisible();
    await expect(page.getByRole("button", { name: "Комплект проверен", exact: true })).toBeVisible();
    expect(writes).toEqual([
      { path: marksPath, method: "PUT", body: { stage: "prep", unitId, status: "packed" } },
      { path: marksPath, method: "DELETE", body: { stage: "prep", unitId, status: "ready" } },
    ]);
  });
}

for (const { view, path, viewport } of [
  { view: "mobile", path: `/operations/projects/${projectId}`, viewport: { width: 390, height: 844 } },
  { view: "backoffice v2", path: `/backoffice-v2/operations/projects/${projectId}`, viewport: { width: 1440, height: 900 } },
]) {
  test(`warehouse completion prompt waits for actual cable return in ${view}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    let completed = false;
    let receivedQuantity = 0;
    let issuedQuantity = 2;
    const at = "2026-12-31T09:00:00Z";
    const serial = [{ id: "i1", unitId: "par-1", modelId: null, action: "issued", qty: null, at, toStatus: "on_project" }, { id: "r1", unitId: "par-1", modelId: null, action: "returned", qty: null, at: "2026-12-31T09:00:01Z", toStatus: "in_stock" }];
    const movements = [{ id: "q1", modelId: "m-cable", unitId: null, action: "issued", qty: 2, at, toStatus: null }];
    const writes: string[] = [];
    const completePath = `/api/projects/${projectId}/warehouse-turnover/complete`;
    const projectReturn = () => ({ ...project, operationStage: "return", warehouseTurnoverCompletedAt: completed ? at : null });
    await page.route("**/api/**", route => {
      const req = route.request(), url = new URL(req.url()), p = url.pathname;
      if (req.method() !== "GET") writes.push(p);
      if (p === "/api/operations/return") {
        const qty = req.postDataJSON().quantityLines[0].qty;
        receivedQuantity += qty;
        movements.push({ id: `q-return-${receivedQuantity}`, modelId: "m-cable", unitId: null, action: "returned", qty, at, toStatus: null });
        return route.fulfill({ json: {} });
      }
      if (p === completePath) {
        completed = true;
        return route.fulfill({ json: projectReturn() });
      }
      if (p === "/api/people/me") return route.fulfill({ json: { user: { id: "u", displayName: "Проверка", mustChangePassword: false }, permissions: ["backoffice.access", "operations.view", "projects.view", "projects.manage", "warehouse.issue"], isOwner: false } });
      if (p === "/api/app-settings/date-time") return route.fulfill({ json: { dateFormat: "DD.MM.YYYY", timeFormat: "24h" } });
      if (p === "/api/notifications/unread-count") return route.fulfill({ json: { count: 0 } });
      if (p === "/api/projects" && url.searchParams.get("mine")) return route.fulfill({ json: [projectReturn()] });
      if (p === `/api/backoffice/projects/${projectId}` || p === `/api/projects/${projectId}`) return route.fulfill({ json: projectReturn() });
      if (p === "/api/equipment/models") return route.fulfill({ json: [{ id: "m-par", name: "PAR", trackingMode: "serial" }, { id: "m-cable", name: "DMX", trackingMode: "cable", effectiveReservationAssignmentMode: "operations" }] });
      if (p === "/api/equipment/units") return route.fulfill({ json: [{ id: "par-1", modelId: "m-par", assetTag: "PAR-001", warehouseId: warehouse.id, status: "in_stock", currentProjectId: null }] });
      if (p === "/api/equipment/warehouses") return route.fulfill({ json: [warehouse] });
      if (p.endsWith("/reservations")) return route.fulfill({ json: [{ id: "r", modelId: "m-par", qty: 1, resolvedUnitIds: ["par-1"], isReserve: false }, { id: "q", modelId: "m-cable", qty: issuedQuantity, resolvedUnitIds: [], isReserve: false }] });
      if (p.endsWith("/operation-unit-marks")) return route.fulfill({ json: [{ unitId: "par-1", stage: "return", status: "returned" }] });
      if (p.endsWith("/journal")) return route.fulfill({ json: [...serial, ...movements] });
      return route.fulfill({ json: [] });
    });
    await page.goto(path, { waitUntil: "domcontentloaded" });
    const dialog = page.getByRole("dialog", { name: "Всё оборудование возвращено. Завершить складской оборот?" });
    const quantity = page.getByRole("spinbutton", { name: "Количество к возврату: DMX" });
    await expect(quantity).toHaveValue("2");
    await expect(dialog).toHaveCount(0);
    await quantity.fill("1");
    await page.getByRole("button", { name: "Разместить 1", exact: true }).click();
    await expect(page.getByRole("progressbar")).toHaveAttribute("value", "2");
    await expect(dialog).toHaveCount(0);
    await page.getByRole("button", { name: "Разместить 1", exact: true }).click();
    await expect(dialog).toBeVisible();
    expect(writes).toEqual(["/api/operations/return", "/api/operations/return"]);
    await dialog.getByRole("button", { name: "Отмена" }).click();
    await expect(dialog).toHaveCount(0);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("progressbar")).toHaveAttribute("value", "3");
    await expect(dialog).toHaveCount(0);
    expect(writes).toHaveLength(2);
    // A real new issue/return creates a new movement identity (ordinary navigation alone does not).
    issuedQuantity = 3;
    movements.push({ id: "q-new", modelId: "m-cable", unitId: null, action: "issued", qty: 1, at, toStatus: null });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(quantity).toHaveValue("1");
    await expect(dialog).toHaveCount(0);
    await page.getByRole("button", { name: "Разместить 1", exact: true }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Завершить", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("Складской оборот завершён", { exact: true }).first()).toBeVisible();
    expect(writes).toEqual(["/api/operations/return", "/api/operations/return", "/api/operations/return", completePath]);
  });
}
