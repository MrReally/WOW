import { expect, test } from "@playwright/test";

test("warehouse overview uses live unit counts and retains warehouse actions", async ({ page }) => {
  const units = await (await page.request.get("/api/equipment/units")).json() as { status: string }[];
  await page.goto("/backoffice-v2/warehouse?tab=overview");
  const stats = page.locator(".bo2-wh-stats");
  await expect(stats.locator(".bo2-wh-stat")).toHaveCount(6);
  await expect(stats.locator(".bo2-wh-stat").first().locator("strong")).toHaveText(String(units.filter(unit => unit.status === "in_stock").length));
  await expect(page.getByRole("heading", { name: "Операции на сегодня и завтра" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Требует внимания" })).toBeVisible();
  await expect(page.locator(".warehouse-location-card").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Новая инвентаризация" })).toBeVisible();
  await expect(page.getByRole("button", { name: "+ Перемещение" })).toBeVisible();
});
