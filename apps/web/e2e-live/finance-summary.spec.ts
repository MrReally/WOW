import { expect, test } from "@playwright/test";

test("finance summary shows API totals and changes period", async ({ page }, testInfo) => {
  await page.goto("/backoffice-v2/finance?tab=summary");
  const summary = page.getByRole("region", { name: "Сводка" });
  await expect(summary.locator(".bo2-fin-kpis strong")).toHaveCount(5);
  await expect(summary.getByRole("heading", { name: "Доходы и расходы" })).toBeVisible();
  await expect(summary.getByRole("heading", { name: "Деньги на счетах" })).toBeVisible();
  await page.screenshot({ path: `../../docs/design-v2/report/finance-summary-b-${testInfo.project.name.slice(-4)}.png`, fullPage: true });
  const download = page.waitForEvent("download");
  await summary.getByRole("button", { name: "Экспорт CSV" }).click();
  await expect((await download).suggestedFilename()).toBe("finance.csv");
  const week = summary.getByRole("button", { name: "Неделя" });
  const month = summary.getByRole("button", { name: "Месяц" });
  await expect(month).toHaveAttribute("aria-pressed", "true");
  const response = page.waitForResponse(value => value.url().includes("/api/finance/profit-series?") && value.url().includes("bucket=day") && value.ok());
  await week.click();
  await response;
  await expect(week).toHaveAttribute("aria-pressed", "true");
  await expect(summary.locator(".bo2-fin-kpis strong")).toHaveCount(5);
});
