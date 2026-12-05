import { expect, test } from "@playwright/test";

const at = "2026-06-01T10:00:00.000Z";
const created = { id: "22222222-2222-4222-8222-222222222222", name: "Новый форум", clientId: "c-new", venueId: null, status: "draft", operationStage: "prep", serviceMode: "full_service", startsAt: null, endsAt: null, note: null };
const PERMISSIONS = ["backoffice.access", "projects.view", "projects.manage", "projects.reservation.manage", "people.view", "finance.view", "finance.manage"];

test("wizard creates the client, project, reservation, role and estimate line only on the last step", async ({ page }) => {
  const calls: { method: string; path: string; body: unknown }[] = [];
  await page.route("**/api/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    if (method !== "GET") calls.push({ method, path, body: request.postDataJSON() });
    if (path === "/api/people/me") return route.fulfill({ json: { user: { id: "u", displayName: "Тест", mustChangePassword: false }, permissions: PERMISSIONS, isOwner: false } });
    if (path === "/api/app-settings/date-time") return route.fulfill({ json: { dateFormat: "DD.MM.YYYY", timeFormat: "24h" } });
    if (path === "/api/notifications") return route.fulfill({ json: [] });
    if (path === "/api/notifications/unread-count") return route.fulfill({ json: { count: 0 } });
    if (path === "/api/clients" && method === "POST") return route.fulfill({ json: { id: "c-new", name: "Belgrade Tech Week" } });
    if (path === "/api/projects" && method === "POST") return route.fulfill({ json: created });
    if (path === `/api/projects/${created.id}/invoice`) return route.fulfill({ json: { projectId: created.id, days: 1, rentalLines: [], laborLines: [{ refId: "role-1", section: "Crew", label: "Шеф", qty: 1, amountEUR: 150, costEUR: 100, detail: "" }] } });
    if (path === "/api/equipment/models") return route.fulfill({ json: [{ id: "m1", name: "Chauvet Batten", typeId: "t", trackingMode: "quantity" }] });
    if (path === "/api/backoffice/projects" || path === "/api/clients" || path === "/api/venues" || path.startsWith("/api/equipment/") || path.startsWith("/api/app-settings/dress-codes") || path === "/api/contractors/equipment") return route.fulfill({ json: [] });
    return route.fulfill({ json: {} });
  });
  await page.goto("/backoffice-v2/projects?tab=calendar");
  await page.getByRole("button", { name: "+ Новый проект" }).click();
  const dialog = page.getByRole("dialog", { name: "Мастер проекта" });
  await expect(dialog.getByRole("button", { name: "Далее" })).toBeDisabled();
  await dialog.getByLabel("Название проекта").fill("Новый форум");
  await dialog.getByLabel("Название клиента").fill("Belgrade Tech Week");
  await dialog.getByRole("button", { name: "Далее" }).click();
  await dialog.getByRole("button", { name: "Далее" }).click(); // venue
  await dialog.getByRole("button", { name: "Далее" }).click(); // time (skipped)
  await dialog.getByLabel("Найти модель").fill("chauv");
  await dialog.getByRole("button", { name: "Chauvet Batten" }).click();
  await dialog.getByLabel("Количество").fill("4");
  await dialog.getByRole("button", { name: "Далее" }).click();
  await dialog.getByLabel("Роль", { exact: true }).fill("Шеф");
  await dialog.getByLabel("Ставка, €").fill("100");
  await dialog.getByRole("button", { name: "Далее" }).click();
  await dialog.getByRole("button", { name: "Далее" }).click(); // contractors
  await dialog.getByLabel("Строка").fill("Доставка");
  await dialog.getByLabel("Клиенту, €").fill("40");
  await dialog.getByRole("button", { name: "Далее" }).click();
  await expect(dialog.getByText("без ПДВ")).toBeVisible();
  expect(calls.filter(call => call.method !== "GET")).toHaveLength(0);
  await dialog.getByRole("button", { name: "Создать проект" }).click();
  await expect(dialog.getByText("Проект «Новый форум» создан")).toBeVisible();
  await expect.poll(() => calls.some(call => call.method === "PUT")).toBe(true);
  const paths = calls.map(call => `${call.method} ${call.path}`);
  expect(paths).toEqual(expect.arrayContaining(["POST /api/clients", "POST /api/projects", "POST /api/reservations", `POST /api/projects/${created.id}/roles`, `PUT /api/projects/${created.id}/estimate-lines`]));
  expect(calls.find(call => call.path === "/api/projects" && call.method === "POST")!.body).toMatchObject({ name: "Новый форум", clientId: "c-new" });
  expect(calls.find(call => call.path === "/api/reservations")!.body).toMatchObject({ projectId: created.id, modelId: "m1", qty: 4 });
  const lines = (calls.find(call => call.method === "PUT")!.body as { lines: { name: string; priceEUR: number }[] }).lines;
  expect(lines.map(line => line.name)).toEqual(["Шеф", "Доставка"]);
  await dialog.getByRole("button", { name: "Открыть проект" }).click();
  await expect(page).toHaveURL(new RegExp(`/backoffice-v2/projects/${created.id}$`));
});

test("wizard closes without writing anything", async ({ page }) => {
  const writes: string[] = [];
  await page.route("**/api/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() !== "GET") writes.push(path);
    if (path === "/api/people/me") return route.fulfill({ json: { user: { id: "u", displayName: "Тест", mustChangePassword: false }, permissions: PERMISSIONS, isOwner: false } });
    if (path === "/api/app-settings/date-time") return route.fulfill({ json: { dateFormat: "DD.MM.YYYY", timeFormat: "24h" } });
    if (path === "/api/notifications/unread-count") return route.fulfill({ json: { count: 0 } });
    return route.fulfill({ json: [] });
  });
  await page.goto("/backoffice-v2/projects?tab=calendar");
  await page.getByRole("button", { name: "+ Новый проект" }).click();
  await page.getByRole("dialog", { name: "Мастер проекта" }).getByLabel("Название проекта").fill("Черновик");
  await page.getByRole("button", { name: "Закрыть" }).click();
  await expect(page.getByRole("dialog", { name: "Мастер проекта" })).toHaveCount(0);
  expect(writes).toEqual([]);
});
