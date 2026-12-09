import { expect, test } from "@playwright/test";

test("venue menu shows places, fleet and archive from live API", async ({ page }, testInfo) => {
  const places = await (await page.request.get("/api/venues")).json() as { archivedAt: string | null }[];
  await page.goto("/backoffice-v2/venues?tab=places");
  await expect(page.locator(".venues-v2__row:not(.venues-v2__row--head)")).toHaveCount(places.filter(place => !place.archivedAt).length);
  await expect(page.locator(".venues-v2__table [role=columnheader]")).toHaveCount(5);
  await expect(page.locator(".venues-v2 .segmented-control")).toHaveCount(0);
  await page.screenshot({ path: `../../docs/design-v2/report/venues-b-${testInfo.project.name.slice(-4)}.png`, fullPage: true });
  const vehicles = await (await page.request.get("/api/transport/vehicles?includeInactive=true")).json() as { active: boolean }[];
  await page.goto("/backoffice-v2/venues?tab=fleet");
  await expect(page.getByRole("button", { name: "+ Автомобиль" })).toBeVisible();
  await expect(page.locator(".venues-v2__row:not(.venues-v2__row--head)")).toHaveCount(vehicles.filter(vehicle => vehicle.active).length);
  await page.screenshot({ path: `../../docs/design-v2/report/venues-fleet-b-${testInfo.project.name.slice(-4)}.png`, fullPage: true });
  await page.getByRole("button", { name: "+ Автомобиль" }).click();
  await expect(page.getByRole("heading", { name: "+ Автомобиль" })).toBeVisible();
  await page.goto("/backoffice-v2/venues?tab=archive");
  await expect(page.locator(".venues-v2 .segmented-control")).toHaveCount(0);
});
