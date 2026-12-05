import { expect, test } from "@playwright/test";

test("stage plan: create, add an element, save a new version and switch back", async ({ page }) => {
  const client = await (await page.request.get("/api/clients")).json() as { id: string }[];
  const project = await (await page.request.post("/api/projects", { data: { name: `Схема ${Date.now()}`, clientId: client[0]!.id } })).json() as { id: string };
  await page.goto(`/backoffice-v2/projects/${project.id}?tab=stage`);
  await page.getByRole("button", { name: "Создать схему" }).click();
  await expect(page.getByRole("tab", { name: /v1/ })).toBeVisible();
  await page.getByRole("button", { name: "Редактирование" }).click();
  await page.getByLabel("Подпись").first().fill("Wash 1");
  await page.getByRole("button", { name: "Поставить в центр сцены" }).click();
  await expect.poll(async () => ((await (await page.request.get(`/api/projects/${project.id}/plan`)).json()) as { elements: { label: string }[] }).elements.map(item => item.label)).toContain("Wash 1");
  await page.getByRole("button", { name: "Сохранить версию" }).click();
  await expect.poll(async () => ((await (await page.request.get(`/api/projects/${project.id}/plans`)).json()) as unknown[]).length).toBe(2);
  await page.getByRole("tab", { name: /v1/ }).click();
  await expect.poll(async () => ((await (await page.request.get(`/api/projects/${project.id}/plan`)).json()) as { version: number }).version).toBe(1);
});
