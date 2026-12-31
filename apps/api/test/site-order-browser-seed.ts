import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { ALL_PERMISSIONS, type Permission } from "@sever/contracts";
import { closePool, pool } from "../src/core/db.js";
import { EventBus } from "../src/core/eventBus.js";
import { runMigrations } from "../src/core/migrate.js";
import { createModules } from "../src/registry.js";
import { phone, receive, seedSiteCatalog, siteOrder } from "./siteOrderFixtures.js";

/**
 * Synthetic data for apps/web/e2e-live/site-orders.spec.ts:
 *   DATABASE_URL=…/sever_test tsx test/site-order-browser-seed.ts <output.json>
 * Writes session tokens and IDs. The rows stay, so recreate the database before the API suite.
 */
const output = process.argv[2];
if (!output) throw new Error("Output file is required.");
const { hostname, pathname, port } = new URL(process.env.DATABASE_URL ?? "");
if (hostname !== "127.0.0.1" || port !== "55486" || pathname !== "/sever_test") throw new Error("Only the isolated 55486 sever_test database is allowed.");

await runMigrations();
const wiring = createModules(new EventBus());
await seedSiteCatalog(wiring);

const customer = (name: string) => ({ ...siteOrder().customer, name, phone: phone() });
const imported = await receive(wiring, { customer: customer("Браузер Импорт") });
await wiring.siteIntegration.service.createWorker().processOne();
await wiring.siteIntegration.service.createImportWorker().processOne();
const projectId = (await wiring.projects.service.findProjectIdBySiteImport(imported))!;
const unknown = [{ ...siteOrder().items[0]!, id: "unknown-product", name: { ru: "Неизвестный товар", sr: "x", en: "x" } }];
const totals = { perDay: 24.7, total: 49.4, currency: "EUR" as const };
const review: Record<string, string> = {};
for (const project of ["desktop-1440", "desktop-1280", "mobile-390"]) {
  review[project] = await receive(wiring, { id: `browser-${project}-${randomUUID()}`, customer: customer(`Браузер ${project}`), items: unknown, totals });
  await wiring.siteIntegration.service.createWorker().processOne();
}

const conversion: Record<string, { id: string; projectId: string }> = {};
const stockWarehouse = randomUUID();
await pool.query("INSERT INTO equipment.warehouses(id,name) VALUES ($1,'R6 browser synthetic warehouse')", [stockWarehouse]);
const stockModels = new Set<string>();
for (const viewport of ["desktop-1440", "desktop-1280", "mobile-390"]) {
  const base = siteOrder();
  const id = await receive(wiring, {
    customer: customer(`Браузер перенос ${viewport}`),
    items: [base.items[0]!, { id: "rcf-art-745", name: { ru: "RCF", sr: "RCF", en: "RCF" }, qty: 1, pricePerDay: 50 }],
    rental: { ...base.rental, discountPercent: 10 }, totals: { perDay: 74.7, total: 134.46, currency: "EUR" },
  });
  await wiring.siteIntegration.service.createWorker().processOne();
  await wiring.siteIntegration.service.createImportWorker().processOne();
  const projectId = (await wiring.projects.service.findProjectIdBySiteImport(id))!;
  if (!projectId) throw new Error("Synthetic conversion draft missing");
  conversion[viewport] = { id, projectId };
  for (const item of await wiring.projects.service.listRequestedEquipment(projectId)) if (item.targetKind === "own_model") stockModels.add(item.targetId);
}
for (const model of stockModels) await pool.query("INSERT INTO equipment.model_stock(model_id,warehouse_id,total_qty) VALUES ($1,$2,100)", [model, stockWarehouse]);
async function token(permissions: readonly Permission[]) {
  const role = await wiring.people.service.createRole({ name: `Browser ${randomUUID()}`, permissions: [...permissions] });
  const email = `browser-${randomUUID()}@example.test`;
  const { user, temporaryPassword } = await wiring.people.service.create({ displayName: "Browser user", email, roleId: role.id });
  await pool.query("UPDATE people.users SET must_change_password=false WHERE id=$1", [user.id]);
  return { id: user.id, token: (await wiring.people.service.loginWithPassword(email, temporaryPassword!)).token };
}
const [owner, manager, crew] = [
  await token(ALL_PERMISSIONS),
  await token(["backoffice.access", "projects.view", "projects.manage", "apex.view"]),
  await token(["projects.view", "siteOrders.view"]),
];
await pool.query("INSERT INTO projects.assignments (project_id, user_id, status) VALUES ($1,$2,'accepted')", [projectId, crew.id]);
writeFileSync(output, JSON.stringify({ owner: owner.token, manager: manager.token, crew: crew.token, imported, projectId, review, conversion }));
await closePool();
