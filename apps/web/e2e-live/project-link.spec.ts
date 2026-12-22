import { expect, test } from "@playwright/test";

for (const width of [1440, 390]) test("manual project link " + width, async ({ page, request, baseURL }, info) => {
  test.setTimeout(120000);
  test.skip(process.env.SEVER_DISPOSABLE_DB !== "1" || !process.env.LIVE_BASE_URL || new URL(baseURL!).hostname !== "127.0.0.1", "Disposable local database only");
  await page.setViewportSize({ width, height: 900 });
  const get = async (path: string) => (await request.get("/api/" + path)).json();
  const projects = await get("projects");
  const account = (await get("finance/accounts"))[0];
  const note = "link-" + Date.now();
  const result = await request.post("/api/finance/transactions", { data: {
    note, accountId: account.id, amount: 123, currency: account.currency, category: "other", kind: "expense",
  } });
  expect(result.ok()).toBeTruthy();
  const original = await result.json();
  const balances = await get("finance/accounts");
  const apex = await get("apex/dashboard");
  const a = (apex.current[0] ?? apex.upcoming[0]).project;
  const b = projects.find((p: { id: string }) => p.id !== a.id);
  const from = new Date(Date.now() - 86400000).toISOString();
  const to = new Date(Date.now() + 86400000).toISOString();
  const series = "finance/profit-series?from=" + from + "&to=" + to;
  const period = await get(series);
  expect(period.total).toBeDefined();
  await page.goto(width === 390 ? "/finance" : "/backoffice/finance?tab=operations");
  const openRegister = async () => {
    if (width === 390) await page.getByRole("button", { name: "Транзакции" }).click();
  };
  await openRegister();
  const row = page.locator(width === 390 ? ".finance-transaction" : "tbody tr").filter({ hasText: note });
  await expect(row).toBeVisible({ timeout: 12000 });
  for (const project of [a,b,null]) {
    await row.getByRole("button", { name: "Исправить", exact: true }).click();
    await page.getByRole("button", { name: "Изменить проект" }).click();
    await page.getByRole("combobox", { name: "Изменить проект" }).selectOption(project?.id ?? "");
    if (project) await page.getByRole("combobox", { name: "Как учесть расход?" }).selectOption("planned");
    await page.getByRole("button", { name: "Сохранить привязку" }).evaluate(el => el.scrollIntoView({ block: "center" }));
    if (project === a) await page.screenshot({ path: info.outputPath("link.png") });
    const saved = page.waitForResponse(r => r.url().endsWith("/transactions/" + original.id) && r.request().method() === "PATCH");
    await page.getByRole("button", { name: "Сохранить привязку" }).click();
    expect((await saved).ok()).toBeTruthy();
    await page.reload();
    await openRegister();
    await expect(row).toBeVisible();
    const entries = (await get("finance/transactions?includeVoided=true")).filter((t: { note: string }) => t.note === note);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ ...original, projectId: project?.id ?? null, includedInEstimate: !!project,
      updatedAt: expect.any(String), updatedByUserId: expect.any(String) });
    expect(await get("finance/accounts")).toEqual(balances);
    expect((await get(series)).total).toEqual(period.total);
    expect((await get("apex/dashboard")).financeSummary).toEqual(apex.financeSummary);
  }
});
