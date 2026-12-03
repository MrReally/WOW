import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/people/me") {
      await route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access", "apex.view", "projects.view", "warehouse.view"], isOwner: false } });
    } else {
      await route.fulfill({ json: {} });
    }
  });
});

test("navigation respects permissions and URL tabs", async ({ page }, testInfo) => {
  await page.goto("/backoffice/projects?tab=calendar");
  await expect(page.getByRole("link", { name: "Календарь" })).toHaveClass(/is-active/);
  await expect(page.getByRole("link", { name: "Финансы" })).toHaveCount(0);
  await page.getByRole("link", { name: "Проблемы" }).click();
  await expect(page).toHaveURL(/tab=problems/);
  await expect(page.getByRole("link", { name: "Проблемы" })).toHaveClass(/is-active/);
  await page.screenshot({ path: testInfo.outputPath("shell.png") });
  await expect(page.getByRole("link", { name: "Старый интерфейс" })).toHaveAttribute("href", "/backoffice-old");
});

test("narrow viewport keeps the previous backoffice", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/people/me", route => route.fulfill({ json: { user: { id: "test-user", displayName: "Тест", mustChangePassword: false }, permissions: ["backoffice.access"], isOwner: false } }));
  await page.goto("/backoffice");
  await expect(page.locator(".bo2-shell")).toHaveCount(0);
  await expect(page.locator(".bo-workspace")).toBeVisible();
});

