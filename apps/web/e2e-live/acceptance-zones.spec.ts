import { expect, test, type APIRequestContext } from "@playwright/test";

// Acceptance scenario 3: a job only in Hall 2 on day 2; the shared console is counted once; the estimate total follows.
async function call<T>(request: APIRequestContext, method: "post" | "put", url: string, data: unknown): Promise<T> {
  const response = await request[method](url, { data });
  expect(response.ok(), `${url} ${response.status()} ${await response.text()}`).toBeTruthy();
  return await response.json() as T;
}

test("zones and days in the estimate on real data: only Hall 2 / day 2, shared line once, total recalculated", async ({ page }) => {
  const stamp = Date.now();
  const client = await call<{ id: string }>(page.request, "post", "/api/clients", { name: `Zones client ${stamp}` });
  const project = await call<{ id: string }>(page.request, "post", "/api/projects", { name: `Zones ${stamp}`, clientId: client.id, startsAt: "2027-07-01T08:00:00.000Z", endsAt: "2027-07-03T18:00:00.000Z" });
  await call(page.request, "put", `/api/projects/${project.id}/estimate-lines`, { lines: [
    { section: "Свет", zone: "Зал 1", name: "Свет зал 1", qty: 1, priceEUR: 100, costEUR: 40 },
    { section: "Свет", isShared: true, name: "Пульт общий", qty: 1, priceEUR: 50, costEUR: 20 },
    { section: "Работы", zone: "Зал 2", dayKeys: ["2027-07-02"], name: "Работа зал 2 день 2", qty: 1, priceEUR: 200, costEUR: 80 },
  ] });

  // Days & zones: the job appears only in Hall 2 / day 2; the shared console is listed once above the grid.
  await page.goto(`/backoffice-v2/projects/${project.id}?tab=days`);
  const grid = page.locator(".bo2-dz-grid");
  await expect(grid.getByRole("button", { name: /Работа зал 2 день 2/ })).toHaveCount(1);
  await expect(page.locator(".bo2-dz-shared").getByText("Пульт общий")).toHaveCount(1);
  await expect(grid.getByRole("button", { name: /Пульт общий/ })).toHaveCount(0);
  await grid.getByRole("button", { name: /Работа зал 2 день 2/ }).click();
  await expect(page.locator(".bo2-dz-panel h3")).toContainText("Зал 2");

  // Estimate: zone grouping shows Hall 2; the total counts every line exactly once.
  await page.goto(`/backoffice-v2/projects/${project.id}?tab=estimate`);
  const footer = page.locator(".bo2-estimate-footer");
  await expect(footer).toContainText(/350\s*€/);
  await page.getByRole("button", { name: "Зоны", exact: true }).click();
  await expect(page.locator(".bo2-estimate-group", { hasText: "Зал 2" })).toBeVisible();

  // Editing the amount of the Hall 2 job recalculates the total.
  const amount = page.locator("tr").filter({ has: page.locator('input[value="Работа зал 2 день 2"]') }).getByLabel("Сумма").first();
  await amount.fill("300"); await amount.blur();
  await expect(footer).toContainText(/450\s*€/);
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect.poll(async () => ((await (await page.request.get(`/api/projects/${project.id}/estimate-lines`)).json()) as { name: string; priceEUR: number }[]).find(line => line.name === "Работа зал 2 день 2")?.priceEUR).toBe(300);
});
