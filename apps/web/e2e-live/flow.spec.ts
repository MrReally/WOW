import { expect, test } from "@playwright/test";

test("create a project with the wizard, price it, make a proposal and change its status on the real API", async ({ page }) => {
  const stamp = Date.now();
  const name = `Приёмка ${stamp}`;
  await page.goto("/backoffice-v2/projects?tab=list");
  await page.getByRole("button", { name: "+ Новый проект" }).click();
  const dialog = page.getByRole("dialog", { name: "Мастер проекта" });
  await dialog.getByLabel("Название проекта").fill(name);
  await dialog.getByLabel("Название клиента").fill(`Клиент ${stamp}`);
  await dialog.getByRole("button", { name: "Далее" }).click();
  await dialog.getByRole("button", { name: "Далее" }).click();
  await dialog.getByRole("button", { name: "Далее" }).click();
  await dialog.getByLabel("Найти модель").fill("Chauvet");
  await dialog.locator("button", { hasText: "Chauvet" }).first().click();
  await dialog.getByLabel("Количество").fill("2");
  await dialog.getByRole("button", { name: "Далее" }).click();
  await dialog.getByLabel("Роль", { exact: true }).fill("Шеф");
  await dialog.getByLabel("Ставка, €").fill("100");
  await dialog.getByRole("button", { name: "Далее" }).click();
  await dialog.getByRole("button", { name: "Далее" }).click();
  await dialog.getByLabel("Строка").fill("Доставка");
  await dialog.getByLabel("Клиенту, €").fill("40");
  await dialog.getByRole("button", { name: "Далее" }).click();
  await dialog.getByRole("button", { name: "Создать проект" }).click();
  await expect(dialog.getByText(`Проект «${name}» создан`)).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("button", { name: "Открыть проект" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  const id = page.url().split("/").pop()!.split("?")[0]!;

  // Estimate holds the wizard lines.
  await page.goto(`/backoffice-v2/projects/${id}?tab=estimate`);
  await expect(page.getByRole("textbox", { name: "Позиция", exact: true }).filter({ hasText: "" }).first()).toBeVisible();
  const estimate = await (await page.request.get(`/api/projects/${id}/estimate-lines`)).json() as { name: string }[];
  expect(estimate.map(line => line.name)).toEqual(expect.arrayContaining(["Шеф", "Доставка"]));

  // Proposal version from the saved estimate.
  await page.goto(`/backoffice-v2/projects/${id}?tab=proposal`);
  await page.getByRole("button", { name: "Создать версию" }).click();
  await page.getByRole("button", { name: "Сохранить версию" }).click();
  await expect.poll(async () => ((await (await page.request.get(`/api/projects/${id}/invoice/versions`)).json()) as unknown[]).length, { timeout: 15_000 }).toBeGreaterThan(0);

  // Status change from the overview.
  await page.goto(`/backoffice-v2/projects/${id}?tab=overview`);
  await page.getByRole("button", { name: "Подтверждён" }).first().click();
  await expect.poll(async () => ((await (await page.request.get(`/api/projects/${id}`)).json()) as { status: string }).status, { timeout: 15_000 }).toBe("confirmed");
});
