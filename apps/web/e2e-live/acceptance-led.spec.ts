import { expect, test, type APIRequestContext } from "@playwright/test";

// Acceptance scenario 1: a call about LED bars. A booking ends 13 June 18:00, so a period that starts later promises more.
// The app works in Europe/Belgrade (UTC+2 in June): 13 June 18:00 local = 16:00Z.

async function post<T>(request: APIRequestContext, url: string, data: unknown): Promise<T> {
  const response = await request.post(url, { data });
  expect(response.ok(), `${url} ${response.status()} ${await response.text()}`).toBeTruthy();
  return await response.json() as T;
}

test("LED availability: 6 for 12–14 June, 12 when pickup is 13 June 19:00, with the reason shown", async ({ page }) => {
  const stamp = Date.now();
  const type = await post<{ id: string }>(page.request, "/api/equipment/types", { name: `LED-ACC-${stamp}`, trackingMode: "serial" });
  const model = await post<{ id: string }>(page.request, "/api/equipment/models", { typeId: type.id, name: `LED bar acceptance ${stamp}`, unitCostEUR: 100, dailyPriceEUR: 10 });
  for (let i = 0; i < 12; i++) await post(page.request, "/api/equipment/units", { modelId: model.id, assetTag: `LEDACC-${stamp}-${i}` });
  const client = await post<{ id: string }>(page.request, "/api/clients", { name: `LED client ${stamp}` });
  const project = await post<{ id: string }>(page.request, "/api/projects", { name: `LED project ${stamp}`, clientId: client.id, startsAt: "2027-06-12T06:00:00.000Z", endsAt: "2027-06-13T16:00:00.000Z" });
  await post(page.request, "/api/reservations", { projectId: project.id, modelId: model.id, qty: 6, startsAt: "2027-06-12T06:00:00.000Z", endsAt: "2027-06-13T16:00:00.000Z" });

  await page.goto("/backoffice-v2/resources");
  await page.getByLabel("Добавить модель").selectOption({ label: `LED bar acceptance ${stamp}` });
  const pickup = page.getByLabel("Забор", { exact: true }), back = page.getByLabel("Возврат", { exact: true });
  await pickup.fill("2027-06-12T10:00"); await back.fill("2027-06-14T20:00");
  const details = page.locator(".bo2-resource-details");
  await expect(details.locator(".bo2-resource-promise strong")).toHaveText("6");
  await expect(details.getByText("Всего")).toBeVisible();
  await expect(details.getByText(`LED project ${stamp}`)).toBeVisible();

  await pickup.fill("2027-06-13T19:00");
  await expect(details.locator(".bo2-resource-promise strong")).toHaveText("12");
});
