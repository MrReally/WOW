import { test } from "@playwright/test";
const OUT = process.env.SHOT_DIR ?? "shots";
test("screenshots", async ({ page }) => {
  const list = await (await page.request.get("/api/projects")).json() as { id: string }[];
  const id = list[0]!.id;
  const urls: [string, string][] = [["today", "/backoffice-v2"], ["projects", "/backoffice-v2/projects?tab=list"], ["overview", `/backoffice-v2/projects/${id}?tab=overview`], ["estimate", `/backoffice-v2/projects/${id}?tab=estimate`], ["crew", `/backoffice-v2/projects/${id}?tab=crew`], ["resources", "/backoffice-v2/resources"], ["warehouse-docs", "/backoffice-v2/warehouse?tab=documents"], ["finance", "/backoffice-v2/finance"]];
  for (const [name, url] of urls) { await page.goto(url); await page.waitForLoadState("networkidle"); await page.screenshot({ path: `${OUT}/${name}.png` }); }
});
