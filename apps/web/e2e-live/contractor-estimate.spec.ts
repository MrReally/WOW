import { expect, test } from "@playwright/test";

test("contractor price refreshes a saved estimate and overview", async ({ page, request, baseURL }, info) => {
  test.skip(process.env.SEVER_DISPOSABLE_DB !== "1" || !process.env.LIVE_BASE_URL ||
    new URL(baseURL!).hostname !== "127.0.0.1", "Disposable local database only");
  const create = async (path: string, data: object) => {
    const result = await request.post("/api/" + path, { data });
    expect(result.ok()).toBeTruthy();
    return (await result.json()).id as string;
  };
  const clientId = await create("clients", { name: "Drugstore QA " + Date.now() });
  const contractorId = await create("equipment/contractors", { name: "Supplier " + Date.now() });
  const projectId = await create("projects", {
    clientId, name: "Drugstore 20.12", startsAt: "2030-12-20T10:00:00Z", endsAt: "2030-12-20T18:00:00Z",
  });
  const sourceRefId = await create("contractor-items", {
    projectId, contractorId, name: "Wing", kind: "equipment", qty: 1, priceEUR: 0, costEUR: 0, pricingMode: "flat_total",
  });
  const tab = (name: string) => page.locator(".bo2-project-detail-tabs").getByText(name, { exact: true }).click();
  await page.goto(`/backoffice-v2/projects/${projectId}?tab=estimate`);
  const saved = page.waitForResponse(r => r.request().method() === "PUT" && r.url().endsWith("/estimate-lines"));
  await page.getByText("Сохранить", { exact: true }).click();
  expect((await saved).ok()).toBeTruthy();
  await tab("Подрядчики");
  const row = page.locator(".contractor-item-row").filter({ hasText: "Wing" });
  await row.locator("summary").click();
  await row.getByText("Изменить", { exact: true }).click();
  await page.getByPlaceholder("СС", { exact: true }).fill("33.75");
  await page.getByPlaceholder("Ц", { exact: true }).fill("43.75");
  const patched = page.waitForResponse(r => r.request().method() === "PATCH" && r.url().endsWith("/" + sourceRefId));
  await page.locator(".invoice-line").getByText("Сохранить").click();
  expect((await patched).ok()).toBeTruthy();
  for (const name of ["Смета", "Обзор"]) {
    await tab(name);
    await expect(page.getByText("43,75 €", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("33,75 €", { exact: true }).first()).toBeVisible();
    await page.screenshot({ path: info.outputPath(name + ".png") });
  }
  const lines = await request.get(`/api/projects/${projectId}/estimate-lines`);
  expect(await lines.json()).toMatchObject([{ source: "contractor", sourceRefId, priceEUR: 43.75, costEUR: 33.75 }]);
});
