import { expect, test, type APIRequestContext } from "@playwright/test";
import { readFileSync } from "node:fs";

// Acceptance scenario 4: estimate → proposal → A4 print: no row sticks out of its page, and the PDF is A4.
async function call<T>(request: APIRequestContext, method: "post" | "put", url: string, data: unknown): Promise<T> {
  const response = await request[method](url, { data });
  expect(response.ok(), `${url} ${response.status()} ${await response.text()}`).toBeTruthy();
  return await response.json() as T;
}

test("proposal prints on A4 pages with every row inside its page", async ({ page }) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  const client = await call<{ id: string }>(page.request, "post", "/api/clients", { name: `Print client ${stamp}` });
  const project = await call<{ id: string }>(page.request, "post", "/api/projects", { name: `Print ${stamp}`, clientId: client.id, startsAt: "2027-08-01T08:00:00.000Z", endsAt: "2027-08-02T18:00:00.000Z" });
  const long = "Очень длинное название позиции которое должно переноситься по словам и не вылезать за границы страницы A4 ".repeat(3).trim();
  const lines = Array.from({ length: 60 }, (_, index) => ({ section: `Категория ${1 + (index % 4)}`, name: index === 7 ? long : `Позиция ${index + 1}`, qty: 1 + (index % 3), priceEUR: 10 + index, costEUR: 5 }));
  await call(page.request, "put", `/api/projects/${project.id}/estimate-lines`, { lines });

  await page.goto(`/backoffice-v2/projects/${project.id}?tab=proposal`);
  await page.getByRole("button", { name: "Создать версию" }).click();
  await page.getByRole("button", { name: "Сохранить версию" }).click();
  await expect.poll(async () => ((await (await page.request.get(`/api/projects/${project.id}/invoice/versions`)).json()) as unknown[]).length, { timeout: 20_000 }).toBeGreaterThan(0);

  await page.goto(`/backoffice-v2/projects/${project.id}?tab=print`);
  const sheets = page.locator(".bo2-print-page");
  await expect(sheets.first()).toBeVisible({ timeout: 20_000 });
  expect(await sheets.count()).toBeGreaterThan(1);
  const overflow = await sheets.evaluateAll(nodes => nodes.flatMap((sheet, index) => {
    const box = sheet.getBoundingClientRect();
    return [...sheet.querySelectorAll<HTMLElement>(".bo2-print-row, .bo2-print-group, .bo2-print-total, .bo2-print-foot")]
      .filter(node => { const rect = node.getBoundingClientRect(); return rect.bottom > box.bottom + 0.5 || rect.right > box.right + 0.5 || rect.left < box.left - 0.5 || node.scrollWidth > node.clientWidth + 1; })
      .map(node => `page ${index + 1}: ${node.textContent?.slice(0, 40)}`);
  }));
  expect(overflow).toEqual([]);
  const ratio = await sheets.first().evaluate(node => node.getBoundingClientRect().width / node.getBoundingClientRect().height);
  expect(ratio).toBeCloseTo(210 / 297, 2);

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Скачать PDF" }).click()]);
  const bytes = readFileSync(await download.path());
  expect(bytes.subarray(0, 4).toString()).toBe("%PDF");
  expect(bytes.toString("latin1")).toMatch(/MediaBox\s*\[\s*0\s+0\s+(595|594)(\.\d+)?\s+(842|841)(\.\d+)?\s*\]/);
});
