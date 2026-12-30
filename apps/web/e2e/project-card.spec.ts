import { expect, test, type Page } from "@playwright/test";

const projectId = "11111111-1111-4111-8111-111111111111";
const project = { id: projectId, name: "Форум «Север-Энерго»", clientId: "c1", venueId: null, status: "confirmed", operationStage: "prep", serviceMode: "full_service", startsAt: "2026-06-11T05:00:00.000Z", endsAt: "2026-06-13T20:00:00.000Z", note: null };
const at = "2026-06-01T10:00:00.000Z";
const model = { id: "m1", typeId: "t1", trackingMode: "quantity", effectiveReservationAssignmentMode: "planning", name: "Chauvet Batten", manufacturer: null };
const user = { id: "u1", displayName: "Анна Ремизова", firstName: "Анна", lastName: "Ремизова", status: "active" };
const PERMISSIONS = ["backoffice.access", "projects.view", "projects.manage", "projects.reservation.manage", "projects.timing.manage", "projects.assignment.manage", "people.view", "finance.view", "finance.manage", "plans.view", "plans.manage"];

interface Log { method: string; path: string; body: unknown }
async function open(page: Page, tab: string, options: { permissions?: string[]; reservations?: unknown[]; roles?: unknown[]; assignments?: unknown[]; lines?: unknown[]; legacy?: boolean } = {}) {
  const log: Log[] = [];
  let assignments = [...(options.assignments ?? [])];
  await page.route("**/api/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const path = url.pathname;
    if (method !== "GET") log.push({ method, path, body: request.postDataJSON() });
    if (path === "/api/people/me") return route.fulfill({ json: { user: { id: "u", displayName: "Тест", mustChangePassword: false }, permissions: options.permissions ?? PERMISSIONS, isOwner: false } });
    if (path === "/api/app-settings/date-time") return route.fulfill({ json: { dateFormat: "DD.MM.YYYY", timeFormat: "24h" } });
    if (path.startsWith("/api/app-settings/dress-codes")) return route.fulfill({ json: [] });
    if (path === "/api/notifications") return route.fulfill({ json: [] });
    if (path === "/api/notifications/unread-count") return route.fulfill({ json: { count: 0 } });
    if (path === `/api/backoffice/projects/${projectId}` || path === `/api/projects/${projectId}`) return route.fulfill({ json: project });
    if (path === `/api/projects/${projectId}/reservations`) return route.fulfill({ json: options.reservations ?? [] });
    if (path === `/api/projects/${projectId}/roles`) return route.fulfill({ json: options.roles ?? [] });
    if (path === `/api/projects/${projectId}/assignments`) return route.fulfill({ json: assignments });
    if (method === "DELETE" && path.startsWith("/api/assignments/")) {
      assignments = assignments.filter(item => (item as { id: string }).id !== path.split("/").at(-1));
      return route.fulfill({ json: { ok: true } });
    }
    if (path === `/api/projects/${projectId}/timings`) return route.fulfill({ json: [{ id: "t1", projectId, title: "Монтаж", startsAt: "2026-06-11T07:00:00.000Z", endsAt: "2026-06-11T13:00:00.000Z", assigneeIds: [], roleIds: [] }] });
    if (path === `/api/projects/${projectId}/estimate-lines`) return route.fulfill({ json: options.lines ?? [] });
    if (path === `/api/projects/${projectId}/estimate-settings`) return route.fulfill({ json: { projectId, totalDiscountType: "percent", totalDiscountValue: 10 } });
    if (path === `/api/projects/${projectId}/invoice`) return route.fulfill({ json: { projectId, days: 3, rentalLines: [], laborLines: [], contractorCostEUR: 0 } });
    if (path === `/api/projects/${projectId}/invoice/versions`) return route.fulfill({ json: [] });
    if (path === "/api/finance/fx") return route.fulfill({ json: [{ currency: "RSD", rateToEUR: 0.0085, updatedAt: at }] });
    if (path === "/api/finance/invoice-company") return route.fulfill({ json: { name: "SEVER", requisites: "", phone: "", email: "", telegram: "", website: "", logoDataUrl: null } });
    if (path === "/api/transport/vehicles") return route.fulfill({ json: [{ id: "car1", plateNumber: "BG-1", model: "Sprinter", requiredLicenseCategory: "B" }] });
    if (path === "/api/clients") return route.fulfill({ json: [{ id: "c1", name: "Клиент" }] });
    if (path === "/api/equipment/models") return route.fulfill({ json: [model] });
    if (path === "/api/people") return route.fulfill({ json: [user] });
    if (path.startsWith("/api/reservations/availability")) return route.fulfill({ json: { total: 5, booked: 1, free: 4, shortage: 0, availableNow: 5, plannedAvailable: 4, guaranteedFree: 4 } });
    if (["/api/venues", "/api/equipment/contractors", "/api/equipment/units", "/api/equipment/types", "/api/equipment/storage-zones", "/api/equipment/warehouses"].includes(path) || path.endsWith("/contractor-items") || path.endsWith("/pings") || path.endsWith("/reminders")) return route.fulfill({ json: [] });
    return route.fulfill({ json: {} });
  });
  await page.goto(`${options.legacy ? "" : "/backoffice-v2"}/projects/${projectId}?tab=${tab}`);
  return log;
}
const reservation = (over: Record<string, unknown> = {}) => ({ id: "r1", projectId, modelId: "m1", qty: 2, isReserve: false, startsAt: project.startsAt, endsAt: project.endsAt, resolvedUnitIds: [], createdAt: at, ...over });

test("bookings add a reservation for a searched model", async ({ page }) => {
  const log = await open(page, "bookings", { reservations: [reservation()] });
  await expect(page.getByRole("spinbutton", { name: /Количество · Chauvet Batten/ })).toHaveValue("2");
  await page.getByLabel("Модель оборудования").fill("chauv");
  await page.getByRole("button", { name: "Chauvet Batten", exact: true }).click();
  await page.getByLabel("Количество брони").fill("3");
  await page.getByRole("button", { name: "+ Бронь" }).click();
  await expect.poll(() => log.filter(item => item.path === "/api/reservations").length).toBe(1);
  expect(log.find(item => item.path === "/api/reservations")!.body).toMatchObject({ projectId, modelId: "m1", qty: 3, isReserve: false });
});

test("bookings change the quantity and delete after confirmation", async ({ page }) => {
  const log = await open(page, "bookings", { reservations: [reservation()] });
  const qty = page.getByRole("spinbutton", { name: /Количество · Chauvet Batten/ });
  await expect(page.getByRole("button", { name: "Сохранить", exact: true })).toHaveCount(0);
  await qty.fill("7");
  await expect(page.getByRole("alert")).toContainText("Можно добавить ещё: 4");
  await expect(page.getByRole("alert")).toContainText("Сейчас свободно 5; на период 4; после запроса 0");
  await qty.fill("4");
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect.poll(() => log.some(item => item.method === "PATCH" && item.path === "/api/reservations/r1")).toBe(true);
  expect(log.find(item => item.method === "PATCH")!.body).toEqual({ qty: 4 });
  page.once("dialog", dialog => void dialog.accept());
  await page.getByRole("button", { name: "Удалить" }).click();
  await expect.poll(() => log.some(item => item.method === "DELETE" && item.path === "/api/reservations/r1")).toBe(true);
});

test("bookings group one model and save the selected row with Enter", async ({ page }) => {
  const log = await open(page, "bookings", { reservations: [
    reservation(), reservation({ id: "r2", isReserve: true }), reservation({ id: "r3" }),
  ] });
  await expect(page.getByText("Chauvet Batten", { exact: true })).toHaveCount(1);
  await expect(page.getByRole("spinbutton", { name: /Количество · Chauvet Batten/ })).toHaveCount(3);
  const reserve = page.getByRole("spinbutton", { name: /Chauvet Batten · Резерв/ });
  await reserve.fill("3");
  await expect(page.getByRole("button", { name: "Сохранить", exact: true })).toBeEnabled();
  await reserve.press("Enter");
  await expect.poll(() => log.filter(item => item.method === "PATCH")).toEqual([
    { method: "PATCH", path: "/api/reservations/r2", body: { qty: 3 } },
  ]);
});

test("bookings are read-only without projects.reservation.manage", async ({ page }) => {
  await open(page, "bookings", { reservations: [reservation()], permissions: ["backoffice.access", "projects.view"] });
  await expect(page.getByText("Chauvet Batten", { exact: true })).toBeVisible();
  await expect(page.getByText("2 шт.", { exact: true })).toBeVisible();
  await expect(page.getByRole("spinbutton")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "+ Бронь" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Удалить" })).toHaveCount(0);
});

test("timing adds an event", async ({ page }) => {
  const log = await open(page, "timing");
  await expect(page.getByText("Монтаж").first()).toBeVisible();
  await page.getByLabel("Название нового события").fill("Демонтаж");
  await page.getByRole("button", { name: "Добавить событие" }).click();
  await expect.poll(() => log.some(item => item.path === "/api/timings" && item.method === "POST")).toBe(true);
  expect(log.find(item => item.path === "/api/timings")!.body).toMatchObject({ projectId, title: "Демонтаж" });
});

test("crew invites a person to a role and creates a new role", async ({ page }) => {
  const role = { id: "role1", projectId, title: "Шеф монтажа", comment: null, requiredCount: 2, rateEUR: 150, dressCodeEnabled: false, startsAt: null, endsAt: null, effectiveStartsAt: project.startsAt, effectiveEndsAt: project.endsAt, timingSource: "manual" };
  const log = await open(page, "crew", { roles: [role] });
  await expect(page.getByText("0/2")).toBeVisible();
  await page.getByRole("button", { name: "Анна Ремизова" }).click();
  await page.getByRole("button", { name: "Пригласить в Telegram" }).click();
  await expect.poll(() => log.some(item => item.path === "/api/assignments")).toBe(true);
  expect(log.find(item => item.path === "/api/assignments")!.body).toMatchObject({ projectId, roleId: "role1", userId: "u1", invite: true });
  await page.getByRole("region", { name: "Новая роль" }).getByLabel("Роль", { exact: true }).fill("Звукорежиссёр");
  await page.getByRole("button", { name: "+ Роль" }).click();
  await expect.poll(() => log.some(item => item.path === `/api/projects/${projectId}/roles` && item.method === "POST")).toBe(true);
  expect(log.find(item => item.path === `/api/projects/${projectId}/roles`)!.body).toMatchObject({ title: "Звукорежиссёр", requiredCount: 1 });
});

test("crew removes only the chosen historical candidate or active role", async ({ page }) => {
  const role = (id: string, title: string) => ({ id, projectId, title, comment: null, requiredCount: 1, rateEUR: 50, dressCodeEnabled: false, startsAt: null, endsAt: null, effectiveStartsAt: project.startsAt, effectiveEndsAt: project.endsAt, timingSource: "manual" });
  const assignment = (id: string, roleId: string, status: string) => ({ id, projectId, roleId, userId: user.id, roleNote: roleId, status, rateEUR: 50, paidEUR: 0, createdAt: at });
  // Narrow screens use the existing mobile project view rather than V2 desktop.
  const legacy = (page.viewportSize()?.width ?? 1440) < 600;
  const log = await open(page, legacy ? "team" : "crew", { legacy, roles: [role("mount", "Mount"), role("dismount", "Dismount"), role("driver", "Driver")], assignments: [assignment("active-a", "mount", "accepted"), assignment("history-a", "dismount", "declined"), assignment("active-b", "driver", "added")] });
  const roleCard = (title: string) => page.locator(legacy ? ".card" : "article.bo2-crew-role").filter({ has: page.getByText(title, { exact: true }) }).last();
  const removeButton = (title: string) => roleCard(title).getByRole("button", { name: legacy ? "Снять кандидата" : `Снять ${user.displayName}` });
  await removeButton("Dismount").click();
  await expect(removeButton("Dismount")).toHaveCount(0);
  await expect(removeButton("Mount")).toBeVisible();
  await expect(removeButton("Driver")).toBeVisible();
  await expect(page.getByText("Запись о назначении удалена", { exact: true })).toBeVisible();
  await removeButton("Mount").click();
  await expect(removeButton("Mount")).toHaveCount(0);
  await expect(removeButton("Driver")).toBeVisible();
  expect(log.filter(item => item.method === "DELETE").map(item => item.path)).toEqual(["/api/assignments/history-a", "/api/assignments/active-a"]);
});

test("proposal creates a version from the saved estimate", async ({ page }) => {
  const lines = [{ id: "00000000-0000-4000-8000-000000000001", projectId, source: "manual", sourceRefId: null, section: "Свет", zone: null, dayKeys: null, isShared: false, name: "Прибор", qty: 2, priceEUR: 100, costEUR: 40, discountType: "percent", discountValue: 0, comment: "", hidden: false, sortOrder: 1, updatedAt: at }];
  const log = await open(page, "proposal", { lines });
  await page.getByRole("button", { name: "Создать версию" }).click();
  await page.getByLabel("Номер", { exact: true }).fill("КП-7");
  await page.getByRole("button", { name: "Сохранить версию" }).click();
  await expect.poll(() => log.some(item => item.path === `/api/projects/${projectId}/invoice/versions`)).toBe(true);
  const body = log.find(item => item.path === `/api/projects/${projectId}/invoice/versions`)!.body as { number: string; totalEUR: number; lines: { priceEUR: number }[] };
  expect(body.number).toBe("КП-7");
  expect(body.lines).toHaveLength(1);
  // A line stores its amount (not a unit price): 100, then the 10% project discount.
  expect(body.totalEUR).toBe(90);
});

test("proposal blocks a version when the estimate has no lines", async ({ page }) => {
  await open(page, "proposal");
  await page.getByRole("button", { name: "Создать версию" }).click();
  await expect(page.getByRole("alert")).toContainText("нет строк");
  await expect(page.getByRole("button", { name: "Сохранить версию" })).toBeDisabled();
});

test("overview changes the project status", async ({ page }) => {
  const log = await open(page, "overview");
  await page.getByRole("group", { name: "Статус проекта" }).getByRole("button", { name: "В работе" }).click();
  await expect.poll(() => log.some(item => item.method === "PATCH" && item.path === `/api/projects/${projectId}/status`)).toBe(true);
  expect(log.find(item => item.path === `/api/projects/${projectId}/status`)!.body).toEqual({ status: "in_progress" });
});

test("estimate adds a manual delivery line from the calculator", async ({ page }) => {
  await open(page, "estimate");
  await page.getByRole("button", { name: "+ Доставка" }).click();
  await page.getByRole("button", { name: "Сумма вручную" }).click();
  await page.getByPlaceholder("50").fill("80");
  await page.getByRole("button", { name: "Добавить в €" }).click();
  await expect(page.getByText("Доставка").first()).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Позиция", exact: true }).first()).toHaveValue("Доставка");
});
