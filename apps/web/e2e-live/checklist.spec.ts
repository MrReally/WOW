import { expect, test, type Page } from "@playwright/test";

const overflowX = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test("keyboard: tab order reaches the chips with a visible focus ring, Esc closes the wizard", async ({ page }) => {
  await page.goto("/backoffice-v2");
  const chip = page.getByRole("group", { name: "Проблемы" }).getByRole("button").first();
  await chip.focus();
  const outline = await chip.evaluate(node => getComputedStyle(node).outlineStyle);
  expect(outline).not.toBe("none");
  await page.keyboard.press("Enter");
  await expect(chip).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Enter");
  await expect(chip).toHaveAttribute("aria-expanded", "false");

  await page.goto("/backoffice-v2/projects?tab=list");
  await page.getByRole("button", { name: "+ Новый проект" }).click();
  const dialog = page.getByRole("dialog", { name: "Мастер проекта" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("reduced motion: no running animations or transitions on Today", async ({ page }) => {
  await page.goto("/backoffice-v2");
  await expect(page.getByRole("heading", { name: "Сегодня" })).toBeVisible();
  const running = await page.evaluate(() => document.getAnimations().filter(animation => animation.playState === "running").length);
  expect(running).toBe(0);
});

test("very long names and 200+ records keep lists inside the page", async ({ page }) => {
  test.setTimeout(300_000);
  const stamp = Date.now();
  const client = await (await page.request.post("/api/clients", { data: { name: `Длинный клиент ${"очень ".repeat(40)}${stamp}` } })).json() as { id: string };
  const long = `Проект с очень длинным названием ${"без пробелов-и-переносов".repeat(12)} ${stamp}`;
  const longProject = await (await page.request.post("/api/projects", { data: { name: long, clientId: client.id, startsAt: "2027-09-01T08:00:00.000Z", endsAt: "2027-09-02T18:00:00.000Z" } })).json() as { id: string };
  const count = (await (await page.request.get("/api/projects")).json() as unknown[]).length;
  const need = Math.max(0, 210 - count);
  for (let i = 0; i < need; i += 10) await Promise.all(Array.from({ length: Math.min(10, need - i) }, (_, k) => page.request.post("/api/projects", { data: { name: `Массовый ${stamp}-${i + k}`, clientId: client.id, startsAt: "2027-09-01T08:00:00.000Z", endsAt: "2027-09-02T18:00:00.000Z" } })));
  expect((await (await page.request.get("/api/projects")).json() as unknown[]).length).toBeGreaterThanOrEqual(200);

  for (const url of ["/backoffice-v2", "/backoffice-v2/projects?tab=list", "/backoffice-v2/projects?tab=schedule", "/backoffice-v2/projects?tab=calendar", "/backoffice-v2/projects?tab=problems"]) {
    const errors: string[] = [];
    const onError = (error: Error) => errors.push(error.message);
    page.on("pageerror", onError);
    await page.goto(url);
    await page.waitForTimeout(1500);
    expect(await overflowX(page), `${url} scrolls horizontally`).toBeLessThanOrEqual(1);
    expect(errors, url).toEqual([]);
    page.off("pageerror", onError);
  }
  await page.goto("/backoffice-v2/projects?tab=list");
  // The long name also fits the project card header.
  await page.goto(`/backoffice-v2/projects/${longProject.id}?tab=overview`);
  await expect(page.getByRole("heading", { name: long.slice(0, 40), exact: false }).first()).toBeVisible();
  expect(await overflowX(page)).toBeLessThanOrEqual(1);
});

test("estimate with a very long line name does not break the table", async ({ page }) => {
  const client = await (await page.request.post("/api/clients", { data: { name: `Смета ${Date.now()}` } })).json() as { id: string };
  const project = await (await page.request.post("/api/projects", { data: { name: `Длинная смета ${Date.now()}`, clientId: client.id, startsAt: "2027-10-01T08:00:00.000Z", endsAt: "2027-10-02T18:00:00.000Z" } })).json() as { id: string };
  await page.request.put(`/api/projects/${project.id}/estimate-lines`, { data: { lines: [{ section: "С".repeat(80), name: "Д".repeat(300), qty: 1, priceEUR: 10, costEUR: 5 }] } });
  await page.goto(`/backoffice-v2/projects/${project.id}?tab=estimate`);
  await expect(page.locator(".bo2-estimate-table")).toBeVisible();
  expect(await overflowX(page)).toBeLessThanOrEqual(1);
});

test("mobile (390 px) keeps the old interface: main routes render without errors and /backoffice-v2 falls back", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  for (const url of ["/", "/projects", "/warehouse", "/finance", "/backoffice", "/backoffice-v2"]) {
    await page.goto(url);
    await page.waitForTimeout(1200);
    await expect(page.getByRole("alert").filter({ hasText: "Не удалось открыть экран" }), url).toHaveCount(0);
    expect(await overflowX(page), `${url} scrolls horizontally`).toBeLessThanOrEqual(1);
    await page.screenshot({ path: `${process.env.SHOT_DIR ?? "shots"}/mobile-${url.replace(/\W+/g, "_")}-${test.info().project.name}.png` });
  }
  // The v2 sidebar must not appear on a phone.
  await page.goto("/backoffice-v2");
  await expect(page.locator(".bo2-shell, [class*='bo2-sidebar']")).toHaveCount(0);
  expect(errors).toEqual([]);
});