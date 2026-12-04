import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/people/me") {
      await route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "apex.view", "projects.view", "warehouse.view"], isOwner: false } });
    } else if (url.pathname === "/api/notifications") {
      await route.fulfill({ json: [] });
    } else if (url.pathname === "/api/notifications/unread-count") {
      await route.fulfill({ json: { count: 0 } });
    } else {
      await route.fulfill({ json: {} });
    }
  });
});

test("navigation respects permissions and URL tabs", async ({ page }, testInfo) => {
  await page.route("**/api/backoffice/projects", route => route.fulfill({ json: [] }));
  await page.route("**/api/backoffice/today", route => route.fulfill({ json: { problems: [], upcoming: [] } }));
  await page.goto("/backoffice-v2/projects?tab=calendar");
  await expect(page.getByRole("navigation").getByRole("link", { name: "Календарь" })).toHaveClass(/is-active/);
  await expect(page.getByRole("link", { name: "Финансы" })).toHaveCount(0);
  await page.getByRole("navigation").getByRole("link", { name: "Проблемы" }).click();
  await expect(page).toHaveURL(/tab=problems/);
  await expect(page.getByRole("navigation").getByRole("link", { name: "Проблемы" })).toHaveClass(/is-active/);
  await page.screenshot({ path: testInfo.outputPath("shell.png") });
  await expect(page.getByRole("link", { name: "Старый интерфейс" })).toHaveAttribute("href", "/backoffice-old");
});

test("project problems filter real problem DTOs and link to projects", async ({ page }, testInfo) => {
  await page.route("**/api/backoffice/today", route => route.fulfill({ json: { problems: [
    { id: "conflict", kind: "reservation_conflict", severity: "warning", title: "Конфликт", detail: "Не хватает одного пульта", refs: { projectId: "project-1" }, resolved: false, createdAt: "2026-06-10T10:00:00Z", resolvedAt: null },
    { id: "repair", kind: "unit_repair", severity: "critical", title: "Ремонт", detail: "Пульт в ремонте", refs: {}, resolved: false, createdAt: "2026-06-10T10:00:00Z", resolvedAt: null },
  ], upcoming: [] } }));
  await page.route("**/api/backoffice/projects", route => route.fulfill({ json: [{ id: "project-1", name: "Форум", clientId: "c", venueId: null, status: "confirmed" }] }));
  await page.goto("/backoffice-v2/projects?tab=problems");
  await expect(page.getByRole("row", { name: /Не хватает одного пульта/ })).toBeVisible();
  await page.getByRole("button", { name: "Ремонт · 1" }).click();
  await expect(page.getByRole("row", { name: /Не хватает одного пульта/ })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("project-problems.png") });
  await page.getByRole("button", { name: "Все · 2" }).click();
  await page.getByRole("link", { name: "Форум" }).click();
  await expect(page).toHaveURL(/\/projects\/project-1/);
});

test("project problems stay hidden without Apex permission", async ({ page }) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "viewer", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "projects.view"], isOwner: false } }));
  await page.goto("/backoffice-v2/projects?tab=problems");
  await expect(page.getByRole("navigation").getByRole("link", { name: "Проблемы" })).toHaveCount(0);
  await expect(page.locator(".bo2-problems")).toHaveCount(0);
});

test("project creation actions open the existing forms only for managers", async ({ page }) => {
  await page.route("**/api/app-settings/date-time", route => route.fulfill({ json: { dateFormat: "DD.MM.YYYY", timeFormat: "24h" } }));
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "manager", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "projects.view", "projects.manage"], isOwner: false } }));
  await page.route("**/api/backoffice/projects", route => route.fulfill({ json: [] }));
  await page.route("**/api/clients", route => route.fulfill({ json: [] }));
  await page.route("**/api/venues", route => route.fulfill({ json: [] }));
  for (const path of ["equipment/models", "equipment/types", "equipment/storage-zones", "equipment/units", "equipment/contractors", "contractors/equipment", "app-settings/dress-codes"]) {
    await page.route(`**/api/${path}`, route => route.fulfill({ json: [] }));
  }
  await page.goto("/backoffice-v2/projects?tab=calendar");
  await page.getByRole("button", { name: "Быстрый проект" }).click();
  await expect(page.getByRole("dialog", { name: "Новый проект" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "+ Новый проект" }).click();
  await expect(page.getByRole("dialog", { name: "Мастер проекта" })).toBeVisible();
});

test("quick project submits a draft through the project API", async ({ page }) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "manager", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "projects.view", "projects.manage"], isOwner: false } }));
  await page.route("**/api/app-settings/date-time", route => route.fulfill({ json: { dateFormat: "DD.MM.YYYY", timeFormat: "24h" } }));
  await page.route("**/api/backoffice/projects", route => route.fulfill({ json: [] }));
  await page.route("**/api/clients", route => route.fulfill({ json: [{ id: "client-1", name: "Тестовый клиент" }] }));
  await page.route("**/api/venues", route => route.fulfill({ json: [] }));
  let submitted: Record<string, unknown> | null = null;
  await page.route("**/api/projects", async route => { submitted = route.request().postDataJSON(); await route.fulfill({ json: { id: "new-project", name: "Тестовый проект", clientId: "client-1", status: "draft", startsAt: null, endsAt: null } }); });
  await page.goto("/backoffice-v2/projects?tab=calendar");
  await page.getByRole("button", { name: "Быстрый проект" }).click();
  const dialog = page.getByRole("dialog", { name: "Новый проект" });
  await dialog.getByRole("textbox", { name: "Название" }).fill("Тестовый проект");
  await dialog.getByRole("combobox", { name: "Клиент" }).selectOption("client-1");
  await dialog.getByRole("button", { name: "Создать проект" }).click();
  await expect(dialog).toHaveCount(0);
  expect(submitted).toMatchObject({ name: "Тестовый проект", clientId: "client-1" });
});

test("narrow viewport keeps the previous backoffice", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access"], isOwner: false } }));
  await page.goto("/backoffice");
  await expect(page.locator(".bo2-shell")).toHaveCount(0);
  await expect(page.locator(".bo-workspace")).toBeVisible();
});

test("production backoffice stays on the existing interface on desktop", async ({ page }) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access"], isOwner: false } }));
  await page.goto("/backoffice");
  await expect(page.locator(".bo2-shell")).toHaveCount(0);
  await expect(page.locator(".bo-workspace")).toBeVisible();
});


test("resources shows availability returned for the chosen model", async ({ page }, testInfo) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "projects.view", "projects.reservation.manage"], isOwner: false } }));
  await page.route("**/api/equipment/models", route => route.fulfill({ json: [{ id: "model-1", name: "Тестовая модель", manufacturer: "SEVER", trackingMode: "serial" }] }));
  await page.route("**/api/reservations/availability/query", route => route.fulfill({ json: { lines: [{ ok: true, fits: ["model-1"], blocking: [], models: [{ modelId: "model-1", promisable: 7, breakdown: { catalog: 12, repair: 0, reserves: [], bookings: [], tentative: [] }, byDay: [{ from: "2026-06-12T08:00:00Z", to: "2026-06-13T00:00:00Z", promisable: 6 }] }] }] } }));
  await page.goto("/backoffice-v2/resources");
  await page.getByRole("combobox", { name: "Добавить модель" }).selectOption("model-1");
  await expect(page.locator("article").getByText("7", { exact: true })).toBeVisible();
  await expect(page.locator(".bo2-resource-details").getByText("7", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Подбор 1/ })).toContainText("SEVER Тестовая модель");
  await expect(page.getByText("Всего: 12", { exact: false })).toBeVisible();
  await expect(page.locator(".bo2-resource-days").getByText("6", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("resources.png") });
  await page.getByRole("button", { name: "Убрать Тестовая модель" }).click();
  await expect(page.getByText("Модели не выбраны")).toBeVisible();
});


test("warehouse documents hide deleted entries and open a document", async ({ page }, testInfo) => {
  await page.route("**/api/backoffice/warehouse/documents?**", route => { const include = new URL(route.request().url()).searchParams.get("includeDeleted") === "true"; const documents = [
    { id: "doc-1", number: "В-001", kind: "issue", status: "draft", version: 1, documentAt: "2026-06-10T10:00:00Z", payload: { kind: "issue", projectId: "p", unitIds: [] } },
    { id: "doc-2", number: "В-002", kind: "return", status: "reversed", version: 1, documentAt: "2026-06-10T10:00:00Z", payload: { kind: "return", projectId: "p", expectedUnitIds: [], returnedUnitIds: [] } },
  ]; return route.fulfill({ json: { items: documents.filter(doc => include || doc.status !== "reversed"), deletedCount: 1 } }); });
  await page.route("**/api/equipment/units?includeArchived=true", route => route.fulfill({ json: [{ id: "unit-1", modelId: "model-1", assetTag: "TAG-1", serial: "SN-1", status: "in_stock" }] }));
  await page.route("**/api/equipment/models?includeArchived=true", route => route.fulfill({ json: [{ id: "model-1", name: "Пульт" }] }));
  await page.route("**/api/operations/documents/doc-1", route => route.fulfill({ json: { id: "doc-1", number: "В-001", kind: "issue", status: "draft", version: 1, documentAt: "2026-06-10T10:00:00Z", payload: { kind: "issue", projectId: "p", unitIds: ["unit-1"] } } }));
  await page.goto("/backoffice-v2/warehouse?tab=documents");
  await expect(page.getByRole("link", { name: "В-001" })).toBeVisible();
  await expect(page.getByRole("link", { name: "В-002" })).toHaveCount(0);
  await page.getByRole("checkbox").check();
  await expect(page.getByRole("link", { name: "В-002" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("documents.png") });
  await page.getByRole("link", { name: "В-001" }).click();
  await expect(page.getByRole("heading", { name: "В-001" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Пульт" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "SN-1" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("document-detail.png") });
});

test("projects list and card use project data", async ({ page }, testInfo) => {
  const project = { id: "11111111-1111-4111-8111-111111111111", name: "Тестовый проект", clientId: "c1", venueId: null, status: "draft", operationStage: "prep", serviceMode: "full_service", startsAt: null, endsAt: null, note: null };
  await page.route("**/api/backoffice/projects/page?**", route => { const q = new URL(route.request().url()).searchParams.get("q"); return route.fulfill({ json: { items: q === "не найдено" ? [] : [project], nextCursor: null, total: q === "не найдено" ? 0 : 1 } }); });
  await page.route(`**/api/backoffice/projects/${project.id}`, route => route.fulfill({ json: project }));
  for (const path of ["reservations", "timings", "assignments", "roles", "contractor-items"]) await page.route(`**/api/projects/${project.id}/${path}`, route => route.fulfill({ json: [] }));
  await page.route("**/api/equipment/models", route => route.fulfill({ json: [] }));
  await page.route("**/api/equipment/contractors", route => route.fulfill({ json: [] }));
  await page.route("**/api/clients", route => route.fulfill({ json: [{ id: "c1", name: "Клиент" }] }));
  await page.route("**/api/venues", route => route.fulfill({ json: [] }));
  await page.goto("/backoffice-v2/projects");
  const drafts = page.waitForRequest(req => req.url().includes("/api/backoffice/projects/page?") && new URL(req.url()).searchParams.get("statuses") === "draft");
  await page.getByRole("button", { name: "Черновики" }).click();
  await drafts;
  await expect(page.getByRole("link", { name: "Тестовый проект" })).toBeVisible();
  await expect(page.getByText("Клиент")).toBeVisible();
  await expect(page.getByText("не начат")).toBeVisible();
  await page.getByRole("searchbox", { name: "Поиск" }).fill("не найдено");
  await expect(page.getByRole("link", { name: "Тестовый проект" })).toHaveCount(0);
  await page.getByRole("searchbox", { name: "Поиск" }).fill("Клиент");
  await page.screenshot({ path: testInfo.outputPath("projects.png") });
  await page.getByRole("link", { name: "Тестовый проект" }).click();
  await expect(page.getByRole("heading", { name: "Тестовый проект" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Вкладки проекта" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("project-overview.png") });
  await page.getByRole("navigation", { name: "Вкладки проекта" }).getByRole("link", { name: "Брони" }).click();
  await expect(page.getByText("Броней нет")).toBeVisible();
});

test("projects schedule shows dated projects and opens their cards", async ({ page }, testInfo) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "manager", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "projects.view", "projects.manage"], isOwner: false } }));
  const now = new Date();
  const monday = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() - (now.getDay() + 6) % 7));
  const date = (offset: number) => new Date(monday.getTime() + offset * 86_400_000).toISOString();
  const project = { id: "schedule-project", name: "Форум Север-Энерго", clientId: "client-1", venueId: "venue-1", status: "confirmed", startsAt: date(2), endsAt: date(5) };
  await page.route("**/api/backoffice/projects", route => route.fulfill({ json: [project] }));
  await page.route("**/api/clients", route => route.fulfill({ json: [{ id: "client-1", name: "Клиент" }] }));
  await page.route("**/api/venues", route => route.fulfill({ json: [{ id: "venue-1", name: "Белэкспоцентр" }] }));
  await page.goto("/backoffice-v2/projects?tab=schedule");
  await expect(page.locator(".bo2-schedule-row")).toHaveCount(1);
  await expect(page.locator(".bo2-schedule-row")).toContainText("Белэкспоцентр");
  await expect(page.locator(".bo2-schedule-bar")).toContainText("Подтверждён");
  await page.screenshot({ path: testInfo.outputPath("project-schedule.png") });
  await page.locator(".bo2-schedule-bar").click();
  await expect(page).toHaveURL(/\/projects\/schedule-project/);
});

test("projects calendar shows two events and expands the rest", async ({ page }, testInfo) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "manager", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "projects.view", "projects.manage"], isOwner: false } }));
  const today = new Date();
  const date = new Date(Date.UTC(today.getFullYear(), today.getMonth(), 12, 10)).toISOString();
  const projects = ["Первый", "Второй", "Третий"].map((name, index) => ({ id: `calendar-${index}`, name, clientId: "c", venueId: null, status: "confirmed", startsAt: date, endsAt: date }));
  await page.route("**/api/backoffice/projects", route => route.fulfill({ json: projects }));
  await page.route("**/api/clients", route => route.fulfill({ json: [] }));
  await page.route("**/api/venues", route => route.fulfill({ json: [] }));
  await page.goto("/backoffice-v2/projects?tab=calendar");
  const selected = page.locator(".bo2-project-calendar-day").filter({ has: page.locator('time[datetime$="-12"]') }).first();
  await expect(selected.getByRole("link")).toHaveCount(2);
  await selected.getByRole("button", { name: "ещё 1" }).click();
  await expect(selected.getByRole("link")).toHaveCount(3);
  await page.screenshot({ path: testInfo.outputPath("project-calendar.png") });
});

test("project search includes venue matches and loads another page", async ({ page }) => {
  const venue = "22222222-2222-4222-8222-222222222222";
  const row = (id: string, name: string) => ({ id, name, clientId: "c1", venueId: venue, status: "draft", operationStage: "prep", startsAt: null, endsAt: null, note: null });
  await page.route("**/api/clients", route => route.fulfill({ json: [] }));
  await page.route("**/api/venues", route => route.fulfill({ json: [{ id: venue, name: "Тестовая площадка", address: "Адрес" }] }));
  await page.route("**/api/backoffice/projects/page?**", route => {
    const params = new URL(route.request().url()).searchParams;
    const hasVenue = params.get("venueIds") === venue;
    const next = params.has("cursor");
    return route.fulfill({ json: { items: hasVenue ? [next ? row("p2", "Второй") : row("p1", "Первый")] : [], nextCursor: hasVenue && !next ? "11111111-1111-4111-8111-111111111111" : null, total: hasVenue ? 2 : 0 } });
  });
  await page.goto("/backoffice-v2/projects");
  await page.getByRole("searchbox", { name: "Поиск" }).fill("площадка");
  await expect(page.getByRole("link", { name: "Первый" })).toBeVisible();
  await page.getByRole("button", { name: "Показать ещё" }).click();
  await expect(page.getByRole("link", { name: "Второй" })).toBeVisible();
});

test("today shows actual problems and upcoming projects", async ({ page }, testInfo) => {
  await page.route("**/api/backoffice/today", route => route.fulfill({ json: { problems: [{ id: "problem-1", title: "Проблема", detail: "Нужно проверить", resolved: false }], current: [], upcoming: [{ project: { id: "p1", name: "Следующий проект", startsAt: null, endsAt: null }, clientName: "Клиент" }], debts: [], financeSummary: {} } }));
  await page.goto("/backoffice-v2");
  await expect(page.getByText("Нужно проверить")).toBeVisible();
  await expect(page.getByRole("link", { name: "Следующий проект" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("today.png") });
});

test("operations lists assigned projects and opens one", async ({ page }, testInfo) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "operations.view"], isOwner: false } }));
  await page.route("**/api/backoffice/projects?mine=true", route => route.fulfill({ json: [{ id: "p1", name: "Монтаж", status: "in_progress", operationStage: "pickup", startsAt: null, endsAt: null }] }));
  await page.goto("/backoffice-v2/operations");
  await page.getByRole("button", { name: "Монтаж" }).click();
  await expect(page.getByRole("heading", { name: "Монтаж" })).toBeVisible();
  await expect(page.getByText("2/7 · Забор")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("operations.png") });
});

test("finance accounts displays returned balances", async ({ page }, testInfo) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "finance.view"], isOwner: false } }));
  await page.route("**/api/finance/accounts", route => route.fulfill({ json: [{ id: "a1", name: "Касса", balance: 125, currency: "EUR" }] }));
  await page.goto("/backoffice-v2/finance?tab=accounts");
  await expect(page.getByRole("cell", { name: "Касса" })).toBeVisible();
  await expect(page.getByRole("cell", { name: /125/ })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("finance.png") });
});

test("directories show records from their APIs", async ({ page }, testInfo) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "venues.view", "projects.reservation.manage", "people.view"], isOwner: false } }));
  await page.route("**/api/venues", route => route.fulfill({ json: [{ id: "v1", name: "Площадка", isVenue: true, address: "Адрес" }] }));
  await page.route("**/api/equipment/contractors", route => route.fulfill({ json: [{ id: "c1", name: "Подрядчик", contacts: null }] }));
  await page.route("**/api/people", route => route.fulfill({ json: [{ id: "u1", displayName: "Имя", roleName: "Роль", isSystem: false }] }));
  for (const [path, name, filename] of [["venues", "Площадка", "venues"], ["contractors", "Подрядчик", "contractors"], ["people", "Имя", "people"]]) {
    await page.goto(`/backoffice-v2/${path}`);
    await page.getByRole("button", { name, exact: true }).click();
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`${filename}.png`) });
  }
});

test("supplies shows quantities from stock API", async ({ page }, testInfo) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "supplies.view"], isOwner: false } }));
  await page.route("**/api/catalog/items", route => route.fulfill({ json: [{ id: "i1", name: "Скотч", baseUnit: "шт" }] }));
  await page.route("**/api/equipment/warehouses", route => route.fulfill({ json: [{ id: "w1", name: "Основной" }] }));
  await page.route("**/api/supplies/stock", route => route.fulfill({ json: [{ itemId: "i1", warehouseId: "w1", currentQty: 7 }] }));
  await page.goto("/backoffice-v2/supplies");
  await expect(page.getByRole("cell", { name: "Скотч" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "7 шт" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("supplies.png") });
});


test("warehouse equipment shows real unit fields", async ({ page }, testInfo) => {
  await page.route("**/api/equipment/models", route => route.fulfill({ json: [{ id: "m1", name: "Пульт" }] }));
  await page.route("**/api/equipment/units", route => route.fulfill({ json: [{ id: "u1", modelId: "m1", assetTag: "SN-1", serial: "123", status: "in_stock" }] }));
  await page.goto("/backoffice-v2/warehouse?tab=equipment");
  await expect(page.getByRole("cell", { name: "Пульт" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "SN-1" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("document-detail.png") });
  await page.screenshot({ path: testInfo.outputPath("equipment.png") });
});

test("settings displays actual date and time formats", async ({ page }, testInfo) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "roles.manage"], isOwner: false } }));
  await page.route("**/api/app-settings/date-time", route => route.fulfill({ json: { dateFormat: "DD.MM.YYYY", timeFormat: "24h" } }));
  await page.goto("/backoffice-v2/settings");
  await expect(page.getByRole("cell", { name: "DD.MM.YYYY" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "24h" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("settings.png") });
});




test("resources does not invent an unknown quantity", async ({ page }) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "projects.view"], isOwner: false } }));
  await page.route("**/api/equipment/models", route => route.fulfill({ json: [{ id: "model-2", name: "Кабель", manufacturer: null, trackingMode: "quantity" }] }));
  await page.route("**/api/reservations/availability/query", route => route.fulfill({ json: { lines: [{ ok: null, fits: [], blocking: [], models: [{ modelId: "model-2", promisable: null, breakdown: { catalog: 12, repair: null, reserves: [], bookings: [], tentative: [] }, byDay: [] }] }] } }));
  await page.goto("/backoffice-v2/resources");
  await page.getByRole("combobox", { name: "Добавить модель" }).selectOption("model-2");
  await expect(page.locator("article").getByText("Нет данных")).toBeVisible();
  await expect(page.getByText("Можно обещать на весь срок")).toHaveCount(0);
});

test("resources explains when serial equipment is still on a project", async ({ page }) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "projects.view"], isOwner: false } }));
  await page.route("**/api/equipment/models", route => route.fulfill({ json: [{ id: "model-out", name: "Камера", manufacturer: null, trackingMode: "serial" }] }));
  await page.route("**/api/reservations/availability/query", route => route.fulfill({ json: { lines: [{ ok: null, fits: [], blocking: [], models: [{ modelId: "model-out", promisable: null, breakdown: { catalog: 2, repair: 0, onProjects: 1, reserves: [], bookings: [], tentative: [] }, byDay: [] }] }] } }));
  await page.goto("/backoffice-v2/resources");
  await page.getByRole("combobox", { name: "Добавить модель" }).selectOption("model-out");
  await expect(page.locator("article").getByText("Нет данных")).toBeVisible();
  await expect(page.locator(".bo2-resource-details").getByText("На проектах")).toBeVisible();
  await expect(page.locator(".bo2-resource-details").getByText("1", { exact: true })).toBeVisible();
});

test("resource selections retain independent models and quantities", async ({ page }) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "projects.view"], isOwner: false } }));
  await page.route("**/api/equipment/models", route => route.fulfill({ json: [{ id: "a", name: "A", manufacturer: null, trackingMode: "serial" }, { id: "b", name: "B", manufacturer: null, trackingMode: "serial" }] }));
  let requestedLines = 0;
  await page.route("**/api/reservations/availability/query", route => { const input = route.request().postDataJSON(); requestedLines = input.lines.length; return route.fulfill({ json: { lines: input.lines.map((line: { models: { modelId: string }[] }) => ({ ok: true, fits: [], blocking: [], models: line.models.map(model => ({ modelId: model.modelId, promisable: 5, breakdown: { catalog: 5, repair: 0, reserves: [], bookings: [], tentative: [] }, byDay: [] })) })) } }); });
  await page.goto("/backoffice-v2/resources");
  await page.getByRole("combobox", { name: "Добавить модель" }).selectOption("a");
  await page.getByLabel("Нужно", { exact: true }).fill("3");
  await page.getByRole("button", { name: "+ Комплект" }).click();
  await page.getByRole("combobox", { name: "Добавить модель" }).selectOption("b");
  await expect(page.locator(".bo2-resource-details").getByRole("heading", { name: "B" })).toBeVisible();
  await page.getByLabel("Название подбора").fill("Звук для концерта");
  await page.getByLabel("Нужно B").fill("2");
  await expect.poll(() => requestedLines).toBe(2);
  await expect(page.getByRole("button", { name: /Подбор 1/ }).getByText("Подходит")).toBeVisible();
  await expect(page.getByRole("button", { name: /Звук для концерта/ }).getByText("Подходит")).toBeVisible();
  await page.getByRole("button", { name: /Подбор 1/ }).click();
  await expect(page.locator(".bo2-resource-details").getByRole("heading", { name: "A" })).toBeVisible();
  await expect(page.getByLabel("Нужно", { exact: true })).toHaveValue("3");
  await expect(page.getByRole("button", { name: "Убрать A" })).toBeVisible();
  await page.getByRole("button", { name: /Звук для концерта/ }).click();
  await expect(page.getByLabel("Нужно B")).toHaveValue("2");
  await page.getByRole("button", { name: "Удалить подбор" }).click();
  await expect(page.getByRole("button", { name: /Звук для концерта/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Убрать A" })).toBeVisible();
});

test("resource timeline displays visible and redacted bookings without leaking project ids", async ({ page }) => {
  let projectListRequests = 0;
  let visibleName = "Видимый проект";
  await page.route("**/api/backoffice/projects", route => { projectListRequests++; return route.fulfill({ json: [] }); });
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "projects.view"], isOwner: false } }));
  await page.route("**/api/equipment/models", route => route.fulfill({ json: [{ id: "a", name: "A", manufacturer: null, trackingMode: "serial" }] }));
  await page.route("**/api/reservations/availability/query", route => route.fulfill({ json: { lines: [{ ok: true, fits: ["a"], blocking: [], models: [{ modelId: "a", promisable: 3, breakdown: { catalog: 5, repair: 0, reserves: [], bookings: [{ projectId: "visible", projectName: visibleName, startsAt: "2026-06-12T09:00:00Z", endsAt: "2026-06-12T10:00:00Z", qty: 1 }], tentative: [{ projectId: null, projectName: "Скрытый проект", startsAt: "2026-06-12T11:00:00Z", endsAt: "2026-06-12T12:00:00Z", qty: 1 }] }, byDay: [{ from: "2026-06-12T08:00:00Z", to: "2026-06-12T22:00:00Z", promisable: 3 }, { from: "2026-06-12T22:00:00Z", to: "2026-06-13T22:00:00Z", promisable: 5 }, { from: "2026-06-13T22:00:00Z", to: "2026-06-14T16:00:00Z", promisable: 5 }] }] }] } }));
  await page.goto("/backoffice-v2/resources");
  await page.locator('input[type="datetime-local"]').nth(0).fill("2026-06-12T10:00");
  await page.locator('input[type="datetime-local"]').nth(1).fill("2026-06-14T18:00");
  await page.getByRole("combobox", { name: "Добавить модель" }).selectOption("a");
  const timeline = page.getByLabel("Бронирования");
  await expect(timeline.getByText("Видимый проект", { exact: false })).toBeVisible();
  await expect(timeline.getByText("Предварительная бронь", { exact: false })).toBeVisible();
  await expect(timeline).not.toContainText("visible");
  await expect(timeline).not.toContainText("Скрытый проект");
  await timeline.getByRole("button", { name: /Видимый проект/ }).click();
  await expect(page.locator(".bo2-booking-details")).toContainText("Видимый проект");
  visibleName = "Обновлённый проект";
  await page.getByLabel("Нужно", { exact: true }).fill("2");
  await expect(page.locator(".bo2-booking-details")).toContainText("Обновлённый проект");
  await timeline.getByRole("button", { name: /Предварительная бронь/ }).click();
  await expect(page.locator(".bo2-booking-details")).toContainText("Предварительная бронь");
  await expect(page.locator(".bo2-booking-details")).not.toContainText("Скрытый проект");
  await page.getByRole("button", { name: "Закрыть бронь" }).click();
  await expect(page.locator(".bo2-booking-details")).toHaveCount(0);
  const dayBoundaries = await timeline.locator(".bo2-timeline-day-line").evaluateAll(elements => elements.map(element => parseFloat((element as HTMLElement).style.left)));
  expect(dayBoundaries).toHaveLength(2);
  expect(dayBoundaries[0]).toBeCloseTo(25, 1);
  expect(dayBoundaries[1]).toBeCloseTo(67.857, 1);
  const dayWidths = await page.locator(".bo2-resource-days > div").evaluateAll(elements => elements.map(element => parseFloat((element as HTMLElement).style.flexBasis)));
  expect(dayWidths).toHaveLength(3);
  expect(dayWidths[0]).toBeCloseTo(25, 1);
  expect(dayWidths[0]! + dayWidths[1]!).toBeCloseTo(dayBoundaries[1]!, 1);
  expect(projectListRequests).toBe(0);
});

test("resource timelines scroll together for long periods", async ({ page }) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "projects.view"], isOwner: false } }));
  await page.route("**/api/equipment/models", route => route.fulfill({ json: [{ id: "a", name: "A", manufacturer: null, trackingMode: "serial" }, { id: "b", name: "B", manufacturer: null, trackingMode: "serial" }] }));
  await page.route("**/api/reservations/availability/query", route => { const input = route.request().postDataJSON(); const base = Date.parse("2026-05-31T22:00:00Z"); const byDay = Array.from({ length: 14 }, (_, index) => ({ from: new Date(base + index * 86400000).toISOString(), to: new Date(base + (index + 1) * 86400000).toISOString(), promisable: 5 })); return route.fulfill({ json: { lines: input.lines.map((line: { models: { modelId: string }[] }) => ({ ok: true, fits: [], blocking: [], models: line.models.map(model => ({ modelId: model.modelId, promisable: 5, breakdown: { catalog: 5, repair: 0, reserves: [], bookings: [], tentative: [] }, byDay })) })) } }); });
  await page.goto("/backoffice-v2/resources");
  await page.locator('input[type="datetime-local"]').nth(0).fill("2026-06-01T00:00");
  await page.locator('input[type="datetime-local"]').nth(1).fill("2026-06-15T00:00");
  await page.getByRole("combobox", { name: "Добавить модель" }).selectOption("a");
  await page.getByRole("combobox", { name: "Добавить модель" }).selectOption("b");
  const tracks = page.locator(".bo2-resource-track-scroll");
  await expect(tracks).toHaveCount(2);
  await expect(tracks.nth(0).locator(".bo2-resource-days > div")).toHaveCount(14);
  await tracks.nth(0).hover();
  await page.mouse.wheel(500, 0);
  await expect.poll(() => tracks.nth(0).evaluate(element => element.scrollLeft)).toBeGreaterThan(100);
  await expect.poll(async () => Math.abs(await tracks.nth(0).evaluate(element => element.scrollLeft) - await tracks.nth(1).evaluate(element => element.scrollLeft))).toBeLessThanOrEqual(1);
});


test("selection sends Belgrade times and fixed mixed quantities", async ({ page }) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "projects.view"], isOwner: false } }));
  await page.route("**/api/equipment/models", route => route.fulfill({ json: [{ id: "a", name: "A", manufacturer: null, trackingMode: "serial" }, { id: "b", name: "B", manufacturer: null, trackingMode: "serial" }] }));
  let received: any;
  await page.route("**/api/reservations/availability/query", route => { received = route.request().postDataJSON(); return route.fulfill({ json: { lines: [{ ok: true, fits: ["a", "b"], blocking: [], models: ["a", "b"].map(modelId => ({ modelId, promisable: 2, breakdown: { catalog: 2, repair: 0, reserves: [], bookings: [], tentative: [] }, byDay: [] })) }] } }); });
  await page.goto("/backoffice-v2/resources");
  await page.locator('input[type="datetime-local"]').nth(0).fill("2026-06-12T10:00");
  await page.locator('input[type="datetime-local"]').nth(1).fill("2026-06-14T18:00");
  await page.getByRole("combobox", { name: "Добавить модель" }).selectOption("a");
  await page.getByRole("combobox", { name: "Добавить модель" }).selectOption("b");
  await page.getByLabel("Можно смешивать модели").check();
  await page.getByLabel("Нужно", { exact: true }).fill("3");
  await expect.poll(() => received?.lines?.[0]?.qty).toBe(3);
  expect(received.from).toBe("2026-06-12T08:00:00.000Z");
  expect(received.to).toBe("2026-06-14T16:00:00.000Z");
  expect(received.lines[0]).toMatchObject({ mode: "any", qty: 3, mixAllowed: true, models: [{ modelId: "a" }, { modelId: "b" }] });
  await page.getByRole("button", { name: "Все вместе" }).click();
  await page.getByLabel("Нужно A").fill("2");
  await expect.poll(() => received?.lines?.[0]?.models?.[0]?.qty).toBe(2);
  expect(received.lines[0].mode).toBe("all");
});

test("resource duration follows the Belgrade daylight-saving transition", async ({ page }) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "projects.view"], isOwner: false } }));
  await page.route("**/api/equipment/models", route => route.fulfill({ json: [] }));
  await page.goto("/backoffice-v2/resources");
  await page.locator('input[type="datetime-local"]').nth(0).fill("2026-03-29T00:00");
  await page.locator('input[type="datetime-local"]').nth(1).fill("2026-03-30T00:00");
  await expect(page.getByLabel("Длительность")).toHaveText("23 ч");
});

test("resource calendar shows actual daily availability and selects a period", async ({ page }, testInfo) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "projects.view"], isOwner: false } }));
  await page.route("**/api/equipment/models", route => route.fulfill({ json: [{ id: "a", name: "A", manufacturer: null, trackingMode: "serial" }] }));
  await page.route("**/api/reservations/availability/query", route => route.fulfill({ json: { lines: [{ ok: true, fits: ["a"], blocking: [], models: [{ modelId: "a", promisable: 3, breakdown: { catalog: 5, repair: 0, reserves: [], bookings: [], tentative: [] }, byDay: [{ from: "2026-06-11T22:00:00Z", to: "2026-06-12T22:00:00Z", promisable: 3 }, { from: "2026-06-12T22:00:00Z", to: "2026-06-13T22:00:00Z", promisable: 0 }] }] }] } }));
  await page.goto("/backoffice-v2/resources");
  await page.getByRole("combobox", { name: "Добавить модель" }).selectOption("a");
  await page.getByRole("button", { name: "Календарь", exact: true }).click();
  await page.getByLabel("Месяц", { exact: true }).fill("");
  await expect(page.getByLabel("Месяц", { exact: true })).toBeVisible();
  await page.getByLabel("Месяц", { exact: true }).fill("2026-06");
  await expect(page.getByRole("button", { name: /^2026-06-12/ })).toContainText("3");
  await expect(page.getByRole("button", { name: /^2026-06-13/ })).toContainText("0");
  await expect(page.getByRole("button", { name: /^2026-06-14/ })).toContainText("—");
  await expect(page.getByRole("button", { name: /^2026-06-13/ })).toHaveClass(/is-shortage/);
  await expect(page.getByRole("button", { name: /^2026-06-14/ })).not.toHaveClass(/is-shortage/);
  await page.screenshot({ path: testInfo.outputPath("resource-calendar.png") });
  await page.getByRole("button", { name: "Следующий месяц" }).click();
  await expect(page.getByLabel("Месяц", { exact: true })).toHaveValue("2026-07");
  await page.getByRole("button", { name: "Предыдущий месяц" }).click();
  await expect(page.getByRole("button", { name: /^2026-06-12/ }).locator("span")).toHaveText("3");
  await page.getByRole("button", { name: /^2026-06-12/ }).click();
  await expect(page.getByText("Выберите день окончания")).toBeVisible();
  await page.getByRole("button", { name: /^2026-06-13/ }).click();
  await expect(page.locator('input[type="datetime-local"]').nth(0)).toHaveValue("2026-06-12T10:00");
  await expect(page.locator('input[type="datetime-local"]').nth(1)).toHaveValue("2026-06-13T18:00");
  await expect(page.getByRole("button", { name: "Карта скоро" })).toBeDisabled();
});

test("resource calendar combines models conservatively and preserves unknown values", async ({ page }) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "projects.view"], isOwner: false } }));
  await page.route("**/api/equipment/models", route => route.fulfill({ json: [{ id: "a", name: "A", manufacturer: null, trackingMode: "serial" }, { id: "b", name: "B", manufacturer: null, trackingMode: "serial" }] }));
  let unknown = false;
  await page.route("**/api/reservations/availability/query", route => { const input = route.request().postDataJSON(); return route.fulfill({ json: { lines: input.lines.map((line: { models: { modelId: string }[] }) => ({ ok: true, fits: [], blocking: [], models: line.models.map(model => ({ modelId: model.modelId, promisable: model.modelId === "a" ? 3 : unknown ? null : 2, breakdown: { catalog: 5, repair: 0, reserves: [], bookings: [], tentative: [] }, byDay: [{ from: "2026-06-11T22:00:00Z", to: "2026-06-12T22:00:00Z", promisable: model.modelId === "a" ? 3 : unknown ? null : 2 }] })) })) } }); });
  await page.goto("/backoffice-v2/resources");
  await page.getByRole("combobox", { name: "Добавить модель" }).selectOption("a");
  await page.getByRole("combobox", { name: "Добавить модель" }).selectOption("b");
  await page.getByRole("button", { name: "Календарь", exact: true }).click();
  await page.getByLabel("Месяц", { exact: true }).fill("2026-06");
  const day = page.getByRole("button", { name: /^2026-06-12/ });
  await expect(day.locator("span")).toHaveText("3");
  await page.getByLabel("Можно смешивать модели").check();
  await expect(day.locator("span")).toHaveText("5");
  await page.getByRole("button", { name: "Все вместе" }).click();
  await page.getByLabel("Нужно A").fill("2");
  await expect(day.locator("span")).toHaveText("1");
  unknown = true;
  await page.getByLabel("Нужно A").fill("3");
  await expect(day.locator("span")).toHaveText("—");
});

test("dragging the resource timeline narrows the selected period", async ({ page }) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "projects.view"], isOwner: false } }));
  await page.route("**/api/equipment/models", route => route.fulfill({ json: [{ id: "a", name: "A", manufacturer: null, trackingMode: "serial" }] }));
  await page.route("**/api/reservations/availability/query", route => route.fulfill({ json: { lines: [{ ok: true, fits: ["a"], blocking: [], models: [{ modelId: "a", promisable: 5, breakdown: { catalog: 5, repair: 0, reserves: [], bookings: [], tentative: [] }, byDay: [] }] }] } }));
  await page.goto("/backoffice-v2/resources");
  const inputs = page.locator('input[type="datetime-local"]');
  await inputs.nth(0).fill("2026-06-12T10:00");
  await inputs.nth(1).fill("2026-06-13T10:00");
  await page.getByRole("combobox", { name: "Добавить модель" }).selectOption("a");
  const timeline = page.getByLabel("Бронирования");
  await expect(timeline).toBeVisible();
  const box = (await timeline.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(inputs.nth(0)).toHaveValue("2026-06-12T16:00");
  await expect(inputs.nth(1)).toHaveValue("2026-06-13T04:00");
  await inputs.nth(0).fill("2026-10-25T00:00");
  await inputs.nth(1).fill("2026-10-25T05:00");
  await expect(timeline).toBeVisible();
  const autumnBox = (await timeline.boundingBox())!;
  await page.mouse.move(autumnBox.x + autumnBox.width * 0.42, autumnBox.y + autumnBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(autumnBox.x + autumnBox.width * 0.75, autumnBox.y + autumnBox.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole("alert")).toContainText("Неоднозначное время");
  await expect(inputs.nth(0)).toHaveValue("2026-10-25T00:00");
  await expect(inputs.nth(1)).toHaveValue("2026-10-25T05:00");
});




test("draft deletion requires confirmation and restores a copy", async ({ page }) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "warehouse.view", "warehouse.issue"], isOwner: false } }));
  let documents = [{ id: "draft", number: "В-001", kind: "issue", status: "draft", version: 1, documentAt: "2026-06-10T10:00:00Z", payload: { kind: "issue", projectId: "p", unitIds: [] } }];
  let deletes = 0;
  await page.route("**/api/backoffice/warehouse/documents?**", route => { const include = new URL(route.request().url()).searchParams.get("includeDeleted") === "true"; return route.fulfill({ json: { items: documents.filter(doc => include || doc.status !== "reversed"), deletedCount: documents.filter(doc => doc.status === "reversed").length } }); });
  await page.route("**/api/operations/documents/draft/delete-draft", route => { deletes++; documents[0]!.status = "reversed"; return route.fulfill({ json: documents[0] }); });
  await page.route("**/api/operations/documents/draft/restore", route => { const copy = { ...documents[0]!, id: "copy", number: "В-002", status: "draft" }; documents = [...documents, copy]; return route.fulfill({ json: copy }); });
  await page.route("**/api/operations/documents/*", route => { const id = new URL(route.request().url()).pathname.split("/").at(-1); const doc = documents.find(value => value.id === id); return doc ? route.fulfill({ json: doc }) : route.fulfill({ status: 404, json: {} }); });
  await page.route("**/api/equipment/units?includeArchived=true", route => route.fulfill({ json: [] }));
  await page.route("**/api/equipment/models?includeArchived=true", route => route.fulfill({ json: [] }));
  await page.goto("/backoffice-v2/warehouse/documents/draft");
  await page.getByRole("button", { name: "Удалить" }).click();
  await expect(page.getByText("Удалить черновик? Остатки не менялись.")).toBeVisible();
  expect(deletes).toBe(0);
  await page.getByRole("button", { name: "Удалить", exact: true }).click();
  await expect(page).toHaveURL(/tab=documents/);
  expect(deletes).toBe(1);
  await page.getByRole("checkbox").check();
  await page.getByRole("link", { name: "В-001" }).click();
  await page.getByRole("button", { name: "Восстановить" }).click();
  await expect(page).toHaveURL(/documents\/copy/);
  await expect(page.getByRole("heading", { name: "В-002" })).toBeVisible();
});


test("finance register loads additional pages and includes deleted only on request", async ({ page }) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "finance.view"], isOwner: false } }));
  await page.route("**/api/finance/accounts", route => route.fulfill({ json: [{ id: "a1", name: "Касса", balance: 125, currency: "EUR" }] }));
  await page.route("**/api/backoffice/finance/transactions?**", route => {
    const params = new URL(route.request().url()).searchParams;
    const row = (id: string, note: string, voidedAt: string | null = null) => ({ id, note, accountId: "a1", category: "other", amount: 10, currency: "EUR", kind: "income", createdAt: "2026-06-10T10:00:00Z", voidedAt });
    const items = params.get("includeVoided") === "true" ? [row("3", "Удалённая запись", "2026-06-11T00:00:00Z")] : params.has("cursor") ? [row("2", "Вторая запись")] : [row("1", "Первая запись")];
    return route.fulfill({ json: { items, total: 2, deletedCount: 1, nextCursor: params.has("cursor") || params.get("includeVoided") === "true" ? null : "1" } });
  });
  await page.goto("/backoffice-v2/finance?tab=operations");
  await expect(page.getByText("Первая запись")).toBeVisible();
  await page.getByRole("button", { name: "Показать ещё" }).click();
  await expect(page.getByText("Вторая запись")).toBeVisible();
  await page.getByLabel(/Показать удалённые/).check();
  await expect(page.getByText("Удалённая запись")).toBeVisible();
});

test("finance date filters use Belgrade day boundaries across daylight saving", async ({ page }) => {
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "finance.view"], isOwner: false } }));
  await page.route("**/api/finance/accounts", route => route.fulfill({ json: [] }));
  await page.route("**/api/backoffice/finance/transactions?**", route => route.fulfill({ json: { items: [], total: 0, deletedCount: 0, nextCursor: null } }));
  await page.goto("/backoffice-v2/finance?tab=operations");
  await page.getByLabel("С даты").fill("2026-03-29");
  const request = page.waitForRequest(req => req.url().includes("/api/backoffice/finance/transactions?") && new URL(req.url()).searchParams.has("to"));
  await page.getByLabel("По дату").fill("2026-03-29");
  const params = new URL((await request).url()).searchParams;
  expect(params.get("from")).toBe("2026-03-28T23:00:00.000Z");
  expect(params.get("to")).toBe("2026-03-29T22:00:00.000Z");
  await page.getByLabel("По дату").fill("2026-03-28");
  await expect(page.getByText("Проверьте период")).toBeVisible();
});





