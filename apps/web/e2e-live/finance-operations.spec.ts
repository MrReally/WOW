import { expect, test } from "@playwright/test";

test("finance operations use the real paged API and keep filters and actions", async ({ page }, testInfo) => {
  const apiPage = await (await page.request.get("/api/backoffice/finance/transactions?limit=30")).json() as { items: unknown[]; total: number };
  await page.goto("/backoffice-v2/finance?tab=operations");
  const screen = page.getByRole("region", { name: "Финансовые операции" });
  await expect(screen.locator("tbody tr")).toHaveCount(apiPage.items.length);
  await expect(screen.getByRole("button", { name: "Экспорт CSV" })).toBeVisible();
  await expect(screen.getByRole("button", { name: "+ Операция" })).toBeVisible();
  await expect(screen.locator(".design-tabs")).toHaveCount(0);
  await page.screenshot({ path: `../../docs/design-v2/report/51-finance-operations/live-${testInfo.project.name.slice(-4)}.png`, fullPage: true });
  const income = screen.getByRole("button", { name: "Доходы", exact: true });
  await income.click();
  await expect(income).toHaveAttribute("aria-pressed", "true");
  const deleted = screen.getByRole("checkbox", { name: "показать удалённые" });
  const response = page.waitForResponse(result => result.url().includes("/api/backoffice/finance/transactions?") && result.url().includes("includeVoided=true") && result.ok());
  await deleted.check();
  await response;
  const download = page.waitForEvent("download");
  await screen.getByRole("button", { name: "Экспорт CSV" }).click();
  await expect((await download).suggestedFilename()).toBe("finance-operations.csv");
  await screen.getByRole("button", { name: "+ Операция" }).click();
  await expect(page.locator(".sheet, [role=dialog]").first()).toBeVisible();
});
