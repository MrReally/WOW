import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

/** The stage change needs checklist work; documents only need the stage itself, so set it on the isolated test database. */
function setStage(projectId: string, stage: string) {
  const url = new URL(process.env.LIVE_DATABASE_URL ?? "postgres://sever:sever@localhost:54399/sever_accept");
  execFileSync(process.env.PSQL ?? "psql", ["-h", url.hostname, "-p", url.port, "-U", url.username, "-d", url.pathname.slice(1), "-c", `UPDATE projects.projects SET operation_stage='${stage}' WHERE id='${projectId}'`], { env: { ...process.env, PGPASSWORD: url.password } });
}

test("document: edit a draft, post it, save a new version with only the difference, delete and restore", async ({ page }) => {
  const api = page.request;
  const clients = await (await api.get("/api/clients")).json() as { id: string }[];
  const units = await (await api.get("/api/equipment/units")).json() as { id: string; modelId: string; status: string; currentProjectId: string | null; archivedAt: string | null; assetTag: string; serial: string | null }[];
  const byModel = new Map<string, typeof units>();
  for (const unit of units.filter(item => item.status === "in_stock" && !item.currentProjectId && !item.archivedAt)) byModel.set(unit.modelId, [...(byModel.get(unit.modelId) ?? []), unit]);
  // A fresh date window per run so units of earlier runs on the same database do not overlap.
  const start = new Date(Date.UTC(2028, 0, 1) + (Date.now() % 1_000_000) * 60_000), end = new Date(start.getTime() + 2 * 86_400_000);
  const [modelId, pool] = [...byModel.entries()].find(([, list]) => list.length >= 3)!;
  const [a, b, c] = pool.slice(0, 3) as [typeof pool[0], typeof pool[0], typeof pool[0]];
  const project = await (await api.post("/api/projects", { data: { name: `Документ ${Date.now()}`, clientId: clients[0]!.id, startsAt: start.toISOString(), endsAt: end.toISOString() } })).json() as { id: string };
  const reservation = await (await api.post("/api/reservations", { data: { projectId: project.id, modelId, qty: 3, startsAt: start.toISOString(), endsAt: end.toISOString(), isReserve: false } })).json() as { id: string };
  expect((await api.post(`/api/reservations/${reservation.id}/resolve`, { data: { unitIds: [a.id, b.id, c.id] } })).ok()).toBeTruthy();
  setStage(project.id, "pickup");
  const draft = await (await api.post("/api/operations/documents", { data: { kind: "issue", projectId: project.id, unitIds: [a.id, b.id], reservationId: reservation.id } })).json() as { id: string };

  await page.goto(`/backoffice-v2/warehouse/documents/${draft.id}`);
  await expect(page.getByRole("region", { name: "Редактирование документа" })).toBeVisible();
  await page.getByLabel("Комментарий").fill("первичная выдача");
  await page.getByRole("button", { name: "Провести" }).click();
  await expect.poll(async () => ((await (await api.get(`/api/operations/documents/${draft.id}`)).json()) as { status: string }).status).toBe("posted");

  // Posted: swap B for C. The preview names only the difference.
  await expect(page.getByRole("heading", { name: "Новая версия" })).toBeVisible();
  const boxes = page.locator(".bo2-doc-units input[type=checkbox]");
  const labels = await page.locator(".bo2-doc-units label").allInnerTexts();
  const bIndex = labels.findIndex(text => text.includes(b.serial ?? b.assetTag)), cIndex = labels.findIndex(text => text.includes(c.serial ?? c.assetTag));
  await boxes.nth(bIndex).uncheck(); await boxes.nth(cIndex).check();
  await expect(page.getByRole("status")).toContainText("добавится 1");
  await expect(page.getByRole("status")).toContainText("снимется 1");
  await page.getByRole("button", { name: "Сохранить новую версию" }).click();
  await expect.poll(async () => ((await (await api.get(`/api/operations/documents/${draft.id}`)).json()) as { version: number }).version).toBeGreaterThan(3);
  const after = await (await api.get("/api/equipment/units")).json() as typeof units;
  expect(after.find(unit => unit.id === c.id)!.currentProjectId).toBe(project.id);
  expect(after.find(unit => unit.id === b.id)!.currentProjectId).toBeNull();
  await expect(page.getByRole("list").filter({ hasText: "изменён" }).first()).toBeVisible();

  // Delete the posted document (units return), then restore it as a new draft.
  await page.getByRole("button", { name: "Удалить" }).first().click();
  await page.locator(".bo2-confirm").getByRole("button", { name: "Удалить" }).click();
  await expect.poll(async () => ((await (await api.get(`/api/operations/documents/${draft.id}`)).json()) as { status: string }).status).toBe("reversed");
  const returned = await (await api.get("/api/equipment/units")).json() as typeof units;
  expect(returned.find(unit => unit.id === a.id)!.currentProjectId).toBeNull();
  await page.goto(`/backoffice-v2/warehouse/documents/${draft.id}`);
  await page.getByRole("button", { name: "Восстановить" }).click();
  await expect(page).toHaveURL(/warehouse\/documents\/(?!.*draft.id)/);
  await expect(page.getByRole("heading", { name: "Черновик" })).toBeVisible();
});
