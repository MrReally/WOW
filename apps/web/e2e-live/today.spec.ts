import { expect, test } from "@playwright/test";

// Read-only: only hovers, opens popups and reads link targets. Nothing is created or changed.
test("Today shows the four directions, quick actions, profit, events and activity from the real API", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/backoffice-v2");
  const tiles = page.locator("[data-direction]");
  await expect(tiles).toHaveCount(4);
  await expect(tiles.nth(0)).toContainText("Проекты");
  await expect(tiles.nth(3)).toContainText("Деньги");
  await tiles.nth(0).hover();
  await expect(page.getByRole("dialog").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Проверить доступность" })).toHaveAttribute("href", "/backoffice-v2/resources");
  await expect(page.locator(".bo2-qa")).toHaveCount(4);
  await expect(page.getByRole("heading", { name: /Прибыль/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Ближайшие события" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Последние действия" })).toBeVisible();
  await page.getByRole("button", { name: "Выбрать период" }).click();
  await expect(page.getByRole("dialog", { name: "Выбор периода" })).toBeVisible();
  expect(errors).toEqual([]);
  await page.screenshot({ path: `${process.env.SHOT_DIR ?? "shots"}/today-${test.info().project.name}.png`, fullPage: true });
});
