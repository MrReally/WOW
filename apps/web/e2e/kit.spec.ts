import { expect, test } from "@playwright/test";

test("design v2 component kit renders and responds", async ({ page }, testInfo) => {
  await page.goto("/backoffice/_kit");
  await expect(page.getByRole("heading", { name: "Компоненты design v2" })).toBeVisible();
  await expect(page.getByText("Internal Server Error")).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: testInfo.outputPath("kit.png"), fullPage: true });
  const segment = page.getByRole("button", { name: "Второй" }).first();
  await segment.click();
  await expect(segment).toHaveAttribute("aria-pressed", "true");
  const tab = page.getByRole("tab", { name: "Второй" });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
});

