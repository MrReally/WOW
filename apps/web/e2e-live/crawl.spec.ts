import { expect, test, type Page } from "@playwright/test";

const SECTIONS: [string, string[]][] = [
  ["", []], ["resources", []],
  ["projects", ["list", "schedule", "calendar", "problems"]],
  ["operations", []],
  ["warehouse", ["overview", "equipment", "repair", "installations", "cables", "inventory", "documents"]],
  ["supplies", ["stock", "buy", "history", "thresholds"]],
  ["finance", ["summary", "operations", "debts", "accounts", "payback", "invoices"]],
  ["venues", ["places", "fleet", "archive"]], ["contractors", []],
  ["people", ["people", "applications", "deleted"]], ["settings", []],
];
const PROJECT_TABS = ["overview", "bookings", "timing", "crew", "contractors", "days", "estimate", "proposal", "print", "stage"];

async function visit(page: Page, url: string, problems: string[]) {
  const failed: string[] = [];
  const onResponse = (response: { status(): number; url(): string }) => { if (response.status() >= 500) failed.push(`${response.status()} ${response.url()}`); };
  page.on("response", onResponse);
  const errors: string[] = [];
  const onError = (error: Error) => errors.push(error.message);
  page.on("pageerror", onError);
  await page.goto(url);
  await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => undefined);
  await page.waitForTimeout(500);
  const crashed = await page.getByRole("alert").filter({ hasText: "Не удалось открыть экран" }).count();
  if (crashed) problems.push(`CRASH ${url}`);
  if (await page.getByText("Раздел в разработке").count()) problems.push(`PENDING ${url}`);
  for (const item of failed) problems.push(`HTTP ${url} ${item}`);
  for (const item of errors) problems.push(`JS ${url} ${item}`);
  page.off("response", onResponse); page.off("pageerror", onError);
}

test("every v2 section and tab opens on real data without crashing", async ({ page }) => {
  test.setTimeout(300_000);
  const problems: string[] = [];
  for (const [section, tabs] of SECTIONS) {
    if (!tabs.length) await visit(page, `/backoffice-v2/${section}`, problems);
    for (const tab of tabs) await visit(page, `/backoffice-v2/${section}?tab=${tab}`, problems);
  }
  const list = await (await page.request.get("/api/projects")).json() as { id: string }[];
  expect(list.length).toBeGreaterThan(0);
  for (const project of list.slice(0, 3)) for (const tab of PROJECT_TABS) await visit(page, `/backoffice-v2/projects/${project.id}?tab=${tab}`, problems);
  expect(problems).toEqual([]);
});
