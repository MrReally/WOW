import { expect, test, type Page } from "@playwright/test";

async function freshProject(page: Page) {
  const client = await (await page.request.get("/api/clients")).json() as { id: string }[];
  const response = await page.request.post("/api/projects", { data: { name: `Вкладки ${Date.now()}`, clientId: client[0]!.id, startsAt: "2026-12-10T10:00:00.000Z", endsAt: "2026-12-12T20:00:00.000Z" } });
  expect(response.ok()).toBeTruthy();
  return (await response.json() as { id: string }).id;
}

test("bookings: add, change quantity and delete a reservation", async ({ page }) => {
  const id = await freshProject(page);
  await page.goto(`/backoffice-v2/projects/${id}?tab=bookings`);
  await page.getByLabel("Модель оборудования").fill("Chauvet");
  await page.locator("button", { hasText: "Chauvet" }).first().click();
  await page.getByLabel("Количество брони").fill("2");
  await page.getByRole("button", { name: "+ Бронь" }).click();
  await expect.poll(async () => ((await (await page.request.get(`/api/projects/${id}/reservations`)).json()) as unknown[]).length).toBe(1);
  await page.getByLabel("Количество", { exact: true }).fill("3");
  await page.getByRole("button", { name: "Сохранить количество" }).click();
  await expect.poll(async () => ((await (await page.request.get(`/api/projects/${id}/reservations`)).json()) as { qty: number }[])[0]?.qty).toBe(3);
  page.once("dialog", dialog => void dialog.accept());
  await page.getByRole("button", { name: "Удалить" }).click();
  await expect.poll(async () => ((await (await page.request.get(`/api/projects/${id}/reservations`)).json()) as unknown[]).length).toBe(0);
});

test("timing: add an event and crew: add a role", async ({ page }) => {
  const id = await freshProject(page);
  await page.goto(`/backoffice-v2/projects/${id}?tab=timing`);
  await page.getByLabel("Название нового события").fill("Монтаж");
  await page.getByRole("button", { name: "Добавить событие" }).click();
  await expect.poll(async () => ((await (await page.request.get(`/api/projects/${id}/timings`)).json()) as unknown[]).length).toBe(1);
  await page.goto(`/backoffice-v2/projects/${id}?tab=crew`);
  await page.getByRole("region", { name: "Новая роль" }).getByLabel("Роль", { exact: true }).fill("Звукорежиссёр");
  await page.getByRole("button", { name: "+ Роль" }).click();
  await expect.poll(async () => ((await (await page.request.get(`/api/projects/${id}/roles`)).json()) as unknown[]).length).toBe(1);
});

test("estimate: edit a line, save, reload and keep it", async ({ page }) => {
  const id = await freshProject(page);
  await page.goto(`/backoffice-v2/projects/${id}?tab=estimate`);
  await page.getByRole("button", { name: "+ Позиция" }).click();
  await page.getByRole("textbox", { name: "Позиция", exact: true }).first().fill("Тестовая строка");
  await page.getByRole("textbox", { name: "Сумма" }).first().fill("120");
  await page.getByRole("textbox", { name: "Сумма", exact: false }).first().blur();
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect.poll(async () => ((await (await page.request.get(`/api/projects/${id}/estimate-lines`)).json()) as { name: string; priceEUR: number }[]).map(line => `${line.name}:${line.priceEUR}`)).toEqual(["Тестовая строка:120"]);
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Позиция", exact: true }).first()).toHaveValue("Тестовая строка");
});
