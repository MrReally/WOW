import { expect, test } from "@playwright/test";

test("Today shows direction chips, deadlines, quick actions, profit, events and activity from the real API", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/backoffice-v2");
  const chips = page.getByRole("group", { name: "Проблемы" }).getByRole("button");
  await expect(chips).toHaveCount(4);
  await expect(chips.nth(0)).toContainText("Проекты");
  await expect(chips.nth(3)).toContainText("Деньги");

  // A chip opens its items and each leads somewhere.
  const projectsChip = chips.nth(0);
  await projectsChip.click();
  await expect(projectsChip).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".bo2-today-direction-items li").first()).toBeVisible();
  await expect(page.locator(".bo2-today-direction-items a").first()).toHaveAttribute("href", /\/backoffice-v2\/projects\//);
  await page.keyboard.press("Tab");

  await expect(page.getByRole("heading", { name: "Быстрые действия" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Проверить доступность" })).toHaveAttribute("href", "/backoffice-v2/resources");
  await expect(page.locator(".bo2-today-chart circle").first()).toBeVisible();
  await page.getByRole("button", { name: "7 дней" }).click();
  await expect(page.locator(".bo2-today-chart circle")).toHaveCount(7);
  await page.getByRole("button", { name: "Предыдущий период" }).click();
  await expect(page.getByRole("button", { name: "Следующий период" })).toBeEnabled();
  await expect(page.locator(".bo2-today-chart circle")).toHaveCount(7);
  await page.getByRole("button", { name: "Год" }).click();
  await expect.poll(() => page.locator(".bo2-today-chart circle").count()).toBeGreaterThanOrEqual(12);
  await expect(page.getByRole("heading", { name: "События на 10 дней" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Последние действия" })).toBeVisible();
  // Problems carry deadlines when a project start gives one.
  await expect(page.locator(".bo2-today li", { hasText: "до " }).first()).toBeVisible();
  expect(errors).toEqual([]);
  await page.screenshot({ path: `${process.env.SHOT_DIR ?? "shots"}/today-${test.info().project.name}.png`, fullPage: true });
});
