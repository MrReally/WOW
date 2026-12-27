import { expect, test } from "@playwright/test";

test("operation bulk preview and selected confirmation are auditable, and dates preserve a saved estimate", async ({ page, request, baseURL }) => {
  test.skip(process.env.SEVER_DISPOSABLE_DB !== "1" || new URL(baseURL!).hostname !== "127.0.0.1", "Disposable local database only");
  const stamp = Date.now();
  const call = async (method: "post" | "patch" | "put" | "get", url: string, data?: unknown) => {
    const res = await request[method](url, data === undefined ? {} : { data });
    expect(res.ok(), url + ": " + await res.text()).toBeTruthy();
    return res.json();
  };
  const client = await call("post", "/api/clients", { name: "QA client " + stamp });
  const project = await call("post", "/api/projects", { clientId: client.id, name: "QA operation " + stamp, startsAt: "2031-06-10T08:00:00Z", endsAt: "2031-06-11T08:00:00Z", serviceMode: "full_service" });
  const url = "/api/projects/" + project.id;
  const type = await call("post", "/api/equipment/types", { name: "QA type " + stamp, trackingMode: "serial" });
  const model = await call("post", "/api/equipment/models", { typeId: type.id, name: "QA model " + stamp, unitCostEUR: 50, dailyPriceEUR: 10 });
  const units = [await call("post", "/api/equipment/units", { modelId: model.id, assetTag: "QA-" + stamp + "-001" }), await call("post", "/api/equipment/units", { modelId: model.id, assetTag: "QA-" + stamp + "-002" })];
  const reservation = await call("post", "/api/reservations", { projectId: project.id, modelId: model.id, qty: 2 });
  await call("post", "/api/reservations/" + reservation.id + "/resolve", { unitIds: units.map(u => u.id) });
  await call("put", url + "/estimate-lines", { lines: [{ section: "Equipment", name: "Fixed line", qty: 1, priceEUR: 54, costEUR: 30 }] });
  const saved = await call("get", url + "/estimate-lines");
  // A logistical extension alone must not silently change the bill.
  await call("patch", url, { endsAt: "2031-06-12T08:00:00Z" });
  expect(await call("get", url + "/estimate-lines")).toEqual(saved);
  expect((await call("get", url)).rentalDays).toBe(project.rentalDays);
  // Warehouse prep & pickup remain individually verified.
  const setStage = (stage: string) => call("patch", url + "/operation-stage", { stage });
  const mark = (stage: string, unitId: string, status: string) => call("put", url + "/operation-unit-marks", { stage, unitId, status });
  for (const unit of units) { await mark("prep", unit.id, "ready"); await mark("prep", unit.id, "packed"); }
  await setStage("pickup");
  await call("post", "/api/operations/issue", { projectId: project.id, unitIds: units.map(u => u.id) });
  for (const unit of units) await mark("pickup", unit.id, "picked");
  await setStage("delivery");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/operations/projects/" + project.id);
  await page.getByRole("button", { name: "Отметить все", exact: true }).click();
  await expect(page.getByText("Предпросмотр: 2 из 2")).toBeVisible();
  expect((await call("get", url + "/operation-unit-marks")).filter((m: any) => m.stage === "delivery")).toHaveLength(0);
  await page.getByRole("checkbox", { name: new RegExp(units[1].assetTag) }).uncheck();
  await page.getByRole("button", { name: "Подтвердить 1" }).click();
  await expect.poll(async () => (await call("get", url + "/operation-unit-marks")).filter((m: any) => m.stage === "delivery").map((m: any) => m.unitId)).toEqual([units[0].id]);
  expect(await call("get", url + "/operation-bulk-mark-events")).toMatchObject([{ stage: "delivery", status: "delivered", unitIds: [units[0].id] }]);
  await page.reload();
  await expect(page.getByText(/Журнал массовых отметок/)).toBeVisible();
});
