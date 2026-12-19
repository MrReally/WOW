import { expect, test } from "@playwright/test";

const projectId = "11111111-1111-4111-8111-111111111111";
const startsAt = "2026-12-19T08:00:00Z", endsAt = "2026-12-20T08:00:00Z";
const current = { id: projectId, clientId: "client", name: "Тестовая бронь", status: "confirmed", operationStage: "prep", serviceMode: "dry_rental", startsAt, endsAt };
const other = { ...current, id: "p2", name: "Другой проект" };
const qtyRow = { id: "qty-row", projectId, modelId: "bars", qty: 4, startsAt, endsAt, resolvedUnitIds: [], isReserve: false };

test("bookings distinguishes an assignable screen at zero surplus from a real bar conflict and a picked unit", async ({ page }) => {
  test.setTimeout(120000);
  const reservation = { id: "r", projectId, modelId: "screen", qty: 1, startsAt, endsAt, resolvedUnitIds: [] as string[], isReserve: false };
  let confirmedPickup = false;
  let writes = 0;
  await page.route("**/api/**", async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    if (path === "/api/people/me") return route.fulfill({ json: { user: { id: "user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "projects.view", "projects.reservation.manage", "operations.view"], isOwner: false } });
    if (path === "/api/app-settings/date-time") return route.fulfill({ json: { dateFormat: "DD.MM.YYYY", timeFormat: "24h" } });
    if (path === "/api/projects") return route.fulfill({ json: [current, other] });
    if (path === `/api/backoffice/projects/${projectId}` || path === `/api/projects/${projectId}`) return route.fulfill({ json: current });
    if (path.endsWith("/operation-unit-marks")) return route.fulfill({ json: confirmedPickup ? [{ unitId:"screen-1", stage:"pickup",status:"picked" }] : [{ unitId:"screen-1", stage:"prep",status:"ready" }] });
    if (path.endsWith("/reservations")) return route.fulfill({ json: [reservation, qtyRow] });
    if (path === "/api/equipment/models") return route.fulfill({ json: [{ id:"screen", name:"Ширма", trackingMode:"serial" },{ id:"bars", name:"LED Bar 96W", trackingMode:"quantity" }] });
    if (path === "/api/equipment/units") return route.fulfill({ json: [{ id:"screen-1", modelId:"screen", assetTag:"SCREEN-001-001", status: reservation.resolvedUnitIds.length ? "on_project" : "in_stock", currentProjectId: reservation.resolvedUnitIds.length ? projectId : null }] });
    if (path === "/api/reservations/availability") return route.fulfill({ json: url.searchParams.get("modelId") === "screen" ? { total:1,booked:1,free:0,shortage:0 } : { total:10,booked:14,free:0,shortage:4 } });
    if (path === "/api/reservations/overlap") return route.fulfill({ json: url.searchParams.get("modelId") === "screen" ? [reservation] : [qtyRow,{...qtyRow,id:"other-row",projectId:other.id,qty:10}] });
    if (path === "/api/reservations/r/resolve" && req.method() === "POST") {
      writes++;
      expect(req.postDataJSON()).toEqual({ unitIds:["screen-1"] });
      reservation.resolvedUnitIds = ["screen-1"];
      return route.fulfill({ json: reservation });
    }
    if (path === "/api/reservations/qty-row" && req.method() === "PATCH") {
      writes++;
      expect(req.postDataJSON()).toEqual({ qty: 3 });
      qtyRow.qty = 3;
      return route.fulfill({ json: qtyRow });
    }
    if (path === "/api/notifications/unread-count") return route.fulfill({ json: { count:0 } });
    return route.fulfill({ json: [] });
  });
  await page.goto(`/backoffice-v2/projects/${projectId}?tab=bookings`, {waitUntil:"domcontentloaded", timeout: 90000});
  const screen = page.locator("article").filter({ hasText: "Ширма" });
  await expect(screen.getByText("Ширма × 1")).toBeVisible();
  await expect(screen.getByText("Дефицит")).toHaveCount(0);
  await expect(screen.getByRole("spinbutton")).toHaveCount(0);
  await expect(screen.getByRole("button", { name: "Назначить SCREEN-001-001" })).toHaveCount(0);
  await screen.getByRole("button", { name: "Изменить", exact: true }).click();
  await expect(screen.getByRole("spinbutton")).toBeVisible();
  await screen.getByRole("button", { name: "Назначить SCREEN-001-001" }).click();
  await expect(screen.getByText("SCREEN-001-001", { exact:true })).toBeVisible();
  await screen.getByRole("button", { name: "Готово", exact: true }).click();
  await expect(screen.getByRole("spinbutton")).toHaveCount(0);
  confirmedPickup = true;
  await page.reload({waitUntil:"domcontentloaded", timeout: 90000});
  await expect(screen.getByText("SCREEN-001-001", { exact:true })).toBeVisible();
  await expect(screen.getByText("Выдано", { exact:true })).toHaveCount(0);
  const bars = page.locator("article").filter({ hasText:"LED Bar 96W" });
  await expect(bars.getByText("Дефицит: 4 ед.")).toBeVisible();
  await bars.getByText("Брони на пересекающиеся даты").click();
  await expect(bars.getByRole("link",{ name:"Другой проект" })).toBeVisible();
  await bars.getByRole("button", { name: "Изменить", exact:true }).click();
  await bars.getByRole("spinbutton").fill("3");
  await bars.getByRole("button", { name: "Сохранить количество" }).click();
  await expect(bars.getByText("LED Bar 96W × 3")).toBeVisible();
  await expect(bars.getByRole("button", { name: "Удалить", exact:true })).toBeVisible();
  await bars.getByRole("button", { name: "Готово", exact:true }).click();
  await expect(bars.getByRole("button", { name: "Удалить", exact:true })).toHaveCount(0);
  expect(writes).toBe(2);
});
