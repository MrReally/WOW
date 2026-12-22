import { expect, test } from "@playwright/test";

for (const width of [1440, 1200, 390]) test(`project list sort at ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const projects = ["European Camp", "Корпоратив", "Smoke Gore", "Стойки", "Whiskerland"].map((name, i) => ({
    name, id: String(i), status: i === 1 ? "draft" : "confirmed", clientId: "c", venueId: null,
    startsAt: "2026-" + ["12-10", "12-18", "12-05", "11-29", "12-20"][i] + "T12:00:00Z",
    endsAt: "2026-" + ["12-10", "12-18", "12-05", "11-29", "12-20"][i] + "T19:00:00Z", operationStage: "prep", serviceMode: "full_service",
  }));
  const orders: Record<string, number[]> = {
    dateDesc: [4,1,0,2,3], dateAsc: [3,2,0,1,4], nameAsc: [1,3,0,2,4], nameDesc: [4,2,0,3,1],
  };
  await page.route("**/api/**", route => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname === "/api/projects") return route.fulfill({ json: projects });
    if (pathname === "/api/people/me") return route.fulfill({ json: {
      user: { id: "u", displayName: "Анна", mustChangePassword: false },
      permissions: ["backoffice.access", "projects.view", "projects.manage"], isOwner: false,
    } });
    if (pathname === "/api/backoffice/projects/page") {
      const items = orders[searchParams.get("sort")!]!.map(i => projects[i]!)
        .filter(p => searchParams.get("statuses")?.includes(p.status) && p.name.includes(searchParams.get("q") ?? ""));
      return route.fulfill({ json: { items, total: items.length, nextCursor: null } });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto("/backoffice/projects");
  if (width < 1200) {
    await page.getByRole("button", { name: /Активные проекты/ }).click();
    const mobileSort = page.getByLabel("Сортировка проектов");
    const first = page.locator(".bo-table tbody tr").first();
    await expect(first).toContainText("Whiskerland");
    await expect(mobileSort).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: "../../output/projects-390.png", fullPage: true });
    await mobileSort.selectOption({ label: "Дата ↑ Сначала старые" });
    await expect(first).toContainText("Стойки");
    await mobileSort.selectOption({ label: "Название А–Я" });
    await expect(first).toContainText("Корпоратив");
    await mobileSort.selectOption({ label: "Название Я–А" });
    await expect(first).toContainText("Whiskerland");
    return;
  }
  const sort = page.locator(".bo2-project-filters select");
  const rows = page.locator(".bo2-project-grid [role=row]");
  await expect(sort).toHaveValue("dateDesc");
  await expect(rows.nth(1)).toContainText("Whiskerland");
  await expect(rows.nth(1)).toContainText("20 дек");
  await expect(sort).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: `../../output/projects-${width}.png`, fullPage: true });
  for (const mode of ["dateAsc", "nameAsc", "nameDesc"]) {
    await sort.selectOption(mode);
    await expect(rows.nth(1)).toContainText(projects[orders[mode]![0]!]!.name);
  }
  await page.reload();
  await expect(sort).toHaveValue("nameDesc");
  await page.locator(".bo2-project-filters input").fill("о");
  await expect(rows).toHaveCount(3);
  await page.getByRole("button", { name: "Черновики" }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText("Корпоратив");
  await expect(sort).toHaveValue("nameDesc");
});
