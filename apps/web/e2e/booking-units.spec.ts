import { expect, test, type Page } from "@playwright/test";

const id = "11111111-1111-4111-8111-111111111111";
const startsAt = "2026-06-11T05:00:00.000Z", endsAt = "2026-06-13T20:00:00.000Z", createdAt = "2026-06-01T10:00:00.000Z";
const project = { id, name: "Свадьба на Аде", baseName: "Свадьба на Аде", clientId: "c1", venueId: null, status: "confirmed", operationStage: "prep", serviceMode: "full_service", startsAt, endsAt, note: null, seriesId: null };
const units = [1, 2, 3].map(number => ({ id: `u${number}`, modelId: "mic", assetTag: `MIC-0${number}`, serial: null, notes: null, status: "in_stock", currentProjectId: null, warehouseId: null, installedVenueId: null, archivedAt: null, createdAt }));

/** Two microphones are booked and the first one is assigned. */
async function open(page: Page) {
  const booking = { id: "r1", projectId: id, modelId: "mic", qty: 2, isReserve: false, startsAt, endsAt, resolvedUnitIds: ["u1"], kitReservationId: null, createdAt };
  const saves: unknown[] = [], unexpected: string[] = [];
  const server = { booking, saves, unexpected, refuse: false };
  await page.route("**/api/**", route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    if (request.method() !== "GET") {
      if (request.method() !== "POST" || path !== "/api/reservations/r1/resolve") { unexpected.push(`${request.method()} ${path}`); return route.abort(); }
      const body = request.postDataJSON() as { unitIds: string[] };
      saves.push(body);
      if (server.refuse) return route.fulfill({ status: 409, json: { error: { code: "conflict", message: "распределение брони уже изменилось" } } });
      booking.resolvedUnitIds = body.unitIds;
      return route.fulfill({ json: booking });
    }
    const answers: Record<string, unknown> = {
      "/api/people/me": { user: { id: "u", displayName: "Тест", mustChangePassword: false }, permissions: ["projects.view", "projects.reservation.manage", "warehouse.view"], isOwner: false },
      "/api/app-settings/date-time": { dateFormat: "DD.MM.YYYY", timeFormat: "24h" },
      "/api/notifications/unread-count": { count: 0 },
      "/api/projects": [project],
      [`/api/projects/${id}`]: project,
      [`/api/projects/${id}/reservations`]: [booking],
      "/api/equipment/models": [{ id: "mic", typeId: "t1", name: "Микрофон", manufacturer: null, imageUrl: null, unitCostEUR: 100, dailyPriceEUR: 5, attrs: null, requiredComponentModelIds: [], createdAt, trackingMode: "serial", effectiveReservationAssignmentMode: "planning" }],
      "/api/equipment/units": units,
      "/api/equipment/units/u1": units[0],
      "/api/reservations/availability": { modelId: "mic", startsAt, endsAt, total: 3, booked: 2, free: 1, shortage: 0 },
    };
    return route.fulfill({ json: answers[path] ?? [] });
  });
  await page.goto(`/projects/${id}?tab=reservations`);
  return server;
}
const sheet = (page: Page) => page.getByRole("dialog");
async function openSheet(page: Page) {
  await page.getByRole("button", { name: "Изменить номера" }).click();
  await expect(sheet(page).getByText("MIC-01", { exact: true })).toBeVisible();
}
async function startEditing(page: Page) {
  await page.getByRole("button", { name: "Изменить", exact: true }).click();
  await openSheet(page);
}
const save = (page: Page, name: string) => sheet(page).getByRole("button", { name });

test("an unsaved choice survives a look at the unit card and is saved with what it was based on", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const server = await open(page);
  await startEditing(page);
  await sheet(page).getByText("MIC-02", { exact: true }).click();
  await sheet(page).getByRole("button", { name: "Открыть карточку единицы" }).first().click();
  await expect(page).toHaveURL(/\/warehouse\/units\/u1$/);
  await page.getByRole("button", { name: "← Назад" }).click();
  await expect(save(page, "Распределить 2 / 2")).toBeEnabled();
  await save(page, "Распределить 2 / 2").click();
  await expect(sheet(page)).toHaveCount(0);
  expect(server.saves).toEqual([{ unitIds: ["u1", "u2"], expectedUnitIds: ["u1"] }]);
  expect(server.unexpected).toEqual([]);
});

test("the way back opens the choice once: after a reload it is gone and nothing is saved", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const server = await open(page);
  await startEditing(page);
  await sheet(page).getByText("MIC-02", { exact: true }).click();
  await sheet(page).getByRole("button", { name: "Открыть карточку единицы" }).first().click();
  await page.getByRole("button", { name: "← Назад" }).click();
  await expect(save(page, "Распределить 2 / 2")).toBeEnabled();
  await page.reload();
  await expect(page.getByRole("button", { name: "Изменить", exact: true })).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);
  await startEditing(page);
  await expect(save(page, "Распределить 1 / 2")).toBeEnabled();
  expect(server.saves).toEqual([]);
  expect(server.unexpected).toEqual([]);
});

test("a history entry of the previous version starts from the booking, not from its old choice", async ({ page }) => {
  const server = await open(page);
  await expect(page.getByRole("button", { name: "Изменить", exact: true })).toBeVisible();
  await page.evaluate(() => window.history.replaceState({ ...window.history.state, usr: { reopenReservationId: "r1", selectedUnitIds: ["u3"] } }, ""));
  await page.reload();
  await expect(save(page, "Распределить 1 / 2")).toBeEnabled();
  await save(page, "Распределить 1 / 2").click();
  await expect(sheet(page)).toHaveCount(0);
  expect(server.saves).toEqual([{ unitIds: ["u1"], expectedUnitIds: ["u1"] }]);
  expect(server.unexpected).toEqual([]);
});

test("a refused save keeps the choice in sight, and opening again starts from the new assignment", async ({ page }) => {
  const server = await open(page);
  await startEditing(page);
  await sheet(page).getByText("MIC-02", { exact: true }).click();
  server.refuse = true;
  server.booking.resolvedUnitIds = ["u1", "u3"];
  await save(page, "Распределить 2 / 2").click();
  await expect.poll(() => server.saves).toEqual([{ unitIds: ["u1", "u2"], expectedUnitIds: ["u1"] }]);
  await expect(save(page, "Распределить 2 / 2")).toBeEnabled();
  // The booking behind the sheet is read again.
  await expect(page.getByText("MIC-03", { exact: true })).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
  server.refuse = false;
  await openSheet(page);
  await save(page, "Распределить 2 / 2").click();
  await expect(sheet(page)).toHaveCount(0);
  expect(server.saves[1]).toEqual({ unitIds: ["u1", "u3"], expectedUnitIds: ["u1", "u3"] });
  expect(server.unexpected).toEqual([]);
});
