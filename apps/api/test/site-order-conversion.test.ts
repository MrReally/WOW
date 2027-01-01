import { createHmac, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ALL_PERMISSIONS, SITE_CLIENT_LABEL } from "@sever/contracts";
import type { SiteConversionConfirmInput, SiteConversionPreviewDTO, SiteConversionReceiptDTO } from "@sever/contracts/site-integration";
import { pool } from "../src/core/db.js";
import { runMigrations } from "../src/core/migrate.js";
import { env } from "../src/env.js";
import { createModules } from "../src/registry.js";
import { caller, phone, seedSiteCatalog, siteOrder, siteTestApp, type Caller } from "./siteOrderFixtures.js";

const wiring = createModules();
const { app, request } = siteTestApp(wiring);
const secret = "synthetic-r6-test-secret";
const originalFlag = env.siteWorker.conversionEnabled, originalSecret = env.siteWebhook.testSecret;
const warehouse = randomUUID(), projectIds: string[] = [];
const own = new Set<string>();
let owner: Caller, manager: Caller, noFinance: Caller, operator: Caller, manageOnly: Caller, cleanCatalog: () => Promise<void>;
const preview = async (id: string, who = owner) => request(who, "GET", `/api/site-orders/${id}/conversion`);
const convert = async (id: string, input: SiteConversionConfirmInput, who = owner) => request(who, "POST", `/api/site-orders/${id}/convert`, input);
const body = (plan: SiteConversionPreviewDTO, cost = 37.25): SiteConversionConfirmInput => ({ version: plan.version, fingerprint: plan.fingerprint, supplierCostsEUR: Object.fromEntries(plan.lines.filter(line => line.targetKind === "contractor_catalog").map(line => [line.requestId, cost])), acknowledgeSupplierPlanning: true });
const row = async (projectId: string) => (await pool.query("SELECT status FROM projects.projects WHERE id=$1", [projectId])).rows[0];
const count = async (table: string, projectId: string) => Number((await pool.query(`SELECT count(*) FROM ${table} WHERE project_id=$1`, [projectId])).rows[0].count);
const state = async (projectId: string) => (await pool.query("SELECT review_status,converted_reservation_id,converted_contractor_item_id FROM projects.requested_equipment WHERE project_id=$1 ORDER BY id", [projectId])).rows;
async function noWrites(projectId: string) {
  expect(await count("projects.reservations", projectId)).toBe(0);
  expect(await count("projects.contractor_items", projectId)).toBe(0);
  expect(await count("finance.project_estimate_lines", projectId)).toBe(0);
  expect(await count("finance.transactions", projectId)).toBe(0);
  expect((await state(projectId)).every(row => row.review_status === "pending_review" && row.converted_reservation_id === null && row.converted_contractor_item_id === null)).toBe(true);
}
async function imported(rentalYear = 2030) {
  const base = siteOrder();
  const payload = siteOrder({
    items: [base.items[0]!, { id: "rcf-art-745", name: { sr: "RCF", ru: "RCF", en: "RCF" }, qty: 1, pricePerDay: 50 }],
    rental: { ...base.rental, start: `${rentalYear}-05-10`, end: `${rentalYear}-05-12`, discountPercent: 10 }, totals: { perDay: 74.7, total: 134.46, currency: "EUR" },
    customer: { ...base.customer, name: `R6 private ${randomUUID()}`, phone: phone() },
  });
  const raw = JSON.stringify(payload), timestamp = String(Math.floor(Date.now() / 1000));
  const signature = `sha256=${createHmac("sha256", secret).update(timestamp).update(".").update(raw).digest("hex")}`;
  const headers = { "content-type": "application/json", "x-sever-event": "order.created", "x-sever-timestamp": timestamp, "x-sever-delivery": randomUUID(), "x-sever-signature": signature };
  expect((await app.inject({ method: "POST", url: "/api/integrations/site/webhook", payload: raw, headers })).statusCode).toBe(200);
  expect((await app.inject({ method: "POST", url: "/api/integrations/site/webhook", payload: raw, headers })).json()).toMatchObject({ duplicate: true });
  const id = (await pool.query("SELECT id FROM site_integration.inbox WHERE external_order_id=$1 AND environment='test'", [payload.id])).rows[0].id as string;
  expect(await wiring.siteIntegration.service.createWorker().processOne()).toBe("ready_for_import");
  expect(await wiring.siteIntegration.service.createImportWorker().processOne()).toBe("imported");
  const projectId = (await wiring.projects.service.findProjectIdBySiteImport(id))!;
  projectIds.push(projectId);
  for (const { targetId, targetKind } of await wiring.projects.service.listRequestedEquipment(projectId)) if (targetKind === "own_model") own.add(targetId);
  return { id, projectId, customer: payload.customer };
}
async function setStock(qty: number) {
  for (const model of own) await pool.query("INSERT INTO equipment.model_stock(model_id,warehouse_id,total_qty) VALUES ($1,$2,$3) ON CONFLICT (model_id,warehouse_id) DO UPDATE SET total_qty=EXCLUDED.total_qty", [model, warehouse, qty]);
}

// Sequential: exact synthetic stock and fixture project IDs, no production, no real external requests.
describe.sequential("R6 explicit site conversion", () => {
  beforeAll(async () => {
    await runMigrations();
    env.siteWorker.conversionEnabled = true;
    env.siteWebhook.testSecret = secret;
    cleanCatalog = await seedSiteCatalog(wiring);
    await pool.query("INSERT INTO equipment.warehouses(id,name) VALUES ($1,'R6 test warehouse')", [warehouse]);
    owner = await caller(wiring, [...ALL_PERMISSIONS]);
    manager = await caller(wiring, ALL_PERMISSIONS.filter(p => p !== "siteOrders.view" && p !== "siteOrders.manage"));
    noFinance = await caller(wiring, ALL_PERMISSIONS.filter(p => p !== "finance.manage"));
    operator = await caller(wiring, ALL_PERMISSIONS.filter(p => !["finance.view","finance.manage","siteOrders.view","siteOrders.manage"].includes(p)));
    manageOnly = await caller(wiring, ALL_PERMISSIONS.filter(p => p !== "finance.view"));
  }, 60_000);
  afterAll(async () => {
    env.siteWorker.conversionEnabled = originalFlag; env.siteWebhook.testSecret = originalSecret;
    // Remove only test-created operational rows so older full-suite catalog fixtures can be cleaned safely.
    for (const id of projectIds) {
      await pool.query("DELETE FROM projects.requested_equipment WHERE project_id=$1", [id]);
      await pool.query("DELETE FROM finance.project_estimate_lines WHERE project_id=$1", [id]);
      await pool.query("DELETE FROM finance.project_estimate_settings WHERE project_id=$1", [id]);
      await pool.query("DELETE FROM projects.contractor_order_lines WHERE order_id IN (SELECT id FROM projects.contractor_orders WHERE project_id=$1)", [id]);
      await pool.query("DELETE FROM projects.contractor_items WHERE project_id=$1", [id]);
      await pool.query("DELETE FROM projects.contractor_orders WHERE project_id=$1", [id]);
      await pool.query("DELETE FROM projects.reservations WHERE project_id=$1", [id]);
      // Keep immutable inbox/receipt test history and its draft project, but avoid later active project side effects.
      await pool.query("UPDATE projects.projects SET status='cancelled' WHERE id=$1", [id]);
    }
    await pool.query("DELETE FROM equipment.model_stock WHERE warehouse_id=$1", [warehouse]);
    await pool.query("DELETE FROM equipment.warehouses WHERE id=$1", [warehouse]);
    await cleanCatalog?.(); await app.close();
  });

  it("signed HTTP → exactly one draft, guarded read-only preview, shortage and permission checks", async () => {
    const { id, projectId } = await imported();
    await setStock(0);
    await noWrites(projectId);
    const originalClientId = (await pool.query("SELECT client_id FROM projects.projects WHERE id=$1", [projectId])).rows[0].client_id;
    const wrongClient = await wiring.projects.service.createClient({ name: "R6 synthetic wrong client" });
    await expect(wiring.projects.service.updateProject(projectId, { clientId: wrongClient.id })).rejects.toThrow("пересогласования");
    // Simulate a historical reassignment through a previous writer. No snapshot client identity is guessed.
    await pool.query("UPDATE projects.projects SET client_id=$2 WHERE id=$1", [projectId, wrongClient.id]);
    try {
      const wrong = (await preview(id)).json() as SiteConversionPreviewDTO;
      expect(wrong.canConvert).toBe(false); expect(wrong.blockers).toContain("client_binding_changed");
      await expect(pool.query("UPDATE projects.projects SET source_import_client_id=$2 WHERE id=$1", [projectId, wrongClient.id])).rejects.toThrow("immutable");
      await noWrites(projectId);
    } finally { await pool.query("UPDATE projects.projects SET client_id=$2 WHERE id=$1", [projectId, originalClientId]); }
    env.siteWorker.conversionEnabled = false;
    try { expect((await preview(id)).statusCode).toBe(404); }
    finally { env.siteWorker.conversionEnabled = true; }
    for (const who of [manager, noFinance]) expect((await preview(id, who)).statusCode).toBe(403);
    const blocked = (await preview(id)).json() as SiteConversionPreviewDTO;
    expect(blocked.canConvert).toBe(false);
    expect(blocked.lines.flatMap(line => line.blockers)).toContain("stock_shortage");
    expect((await convert(id, body(blocked))).statusCode).toBe(409);
    await noWrites(projectId);
    await setStock(20);
    const supplier = (await wiring.projects.service.listRequestedEquipment(projectId)).find(item => item.targetKind === "contractor_catalog")!;
    const originalAvailable = (await pool.query("SELECT available_qty FROM contractors.equipment WHERE id=$1", [supplier.targetId])).rows[0].available_qty;
    await pool.query("UPDATE contractors.equipment SET available_qty=0 WHERE id=$1", [supplier.targetId]);
    try { expect(((await preview(id)).json() as SiteConversionPreviewDTO).lines.flatMap(line => line.blockers)).toContain("supplier_limit"); }
    finally { await pool.query("UPDATE contractors.equipment SET available_qty=$2 WHERE id=$1", [supplier.targetId, originalAvailable]); }
    await pool.query("UPDATE contractors.equipment SET archived_at=now() WHERE id=$1", [supplier.targetId]);
    try { expect(((await preview(id)).json() as SiteConversionPreviewDTO).lines.flatMap(line => line.blockers)).toContain("target_unavailable"); }
    finally { await pool.query("UPDATE contractors.equipment SET archived_at=NULL WHERE id=$1", [supplier.targetId]); }
    await pool.query("INSERT INTO finance.project_estimate_settings(project_id,total_discount_type,total_discount_value) VALUES ($1,'percent',0)", [projectId]);
    try { expect(((await preview(id)).json() as SiteConversionPreviewDTO).blockers).toContain("finance_exists"); }
    finally { await pool.query("DELETE FROM finance.project_estimate_settings WHERE project_id=$1", [projectId]); }
    const response = await preview(id);
    expect(response.statusCode, response.body).toBe(200);
    const plan = response.json() as SiteConversionPreviewDTO;
    expect(plan.canConvert).toBe(true);
    expect(plan.lines).toHaveLength(3);
    expect(plan.lines.filter(line => line.targetKind === "own_model").map(line => line.quantity)).toEqual([2, 2]);
    expect(plan.lines.find(line => line.targetKind === "contractor_catalog")?.quantity).toBe(1); // catalog bundle, not two physical rows
    expect(plan.lines.reduce((sum, line) => sum + line.priceEUR, 0)).toBeCloseTo(149.4, 2);
    expect(plan.quoteTotalEUR).toBe(134.46);
    expect((await convert(id, { ...body(plan), supplierCostsEUR: {} })).statusCode).toBe(400);
    expect((await convert(id, { ...body(plan), acknowledgeSupplierPlanning: false })).statusCode).toBe(400);
    expect((await convert(id, body(plan), manager)).statusCode).toBe(403);
    await setStock(21); // even enough stock can change the plan the manager saw
    expect((await convert(id, body(plan))).statusCode).toBe(409);
    await noWrites(projectId);
  });

  it("atomic confirm preserves one signed bundle price, exact rounded total and supplier plan; repeat cannot duplicate", async () => {
    const { id, projectId, customer } = await imported();
    await setStock(20);
    const plan = (await preview(id)).json() as SiteConversionPreviewDTO;
    expect(plan.canConvert).toBe(true);
    const beforeJournal = Number((await pool.query("SELECT count(*) FROM equipment.journal")).rows[0].count);
    const beforeNotifications = Number((await pool.query("SELECT count(*) FROM notifications.notifications")).rows[0].count);
    const replies = await Promise.all([convert(id, body(plan)), convert(id, body(plan))]);
    expect(replies.map(r => r.statusCode), replies.map(r => r.body).join("\n")).toEqual([200, 200]);
    const receipt = replies[0]!.json() as SiteConversionReceiptDTO;
    expect(replies[1]!.json()).toEqual(receipt);
    await expect(pool.query("UPDATE site_integration.conversion_receipts SET request_digest=request_digest WHERE inbox_id=$1", [id])).rejects.toThrow("immutable");
    expect(receipt.reservations).toHaveLength(2); expect(receipt.contractorItems).toHaveLength(1);
    expect((await convert(id, body(plan, 39))).statusCode).toBe(409);
    expect((await row(projectId)).status).toBe("draft");
    expect(await count("projects.reservations", projectId)).toBe(2);
    expect(await count("projects.contractor_items", projectId)).toBe(1);
    expect(await count("finance.project_estimate_lines", projectId)).toBe(3);
    expect(await count("finance.transactions", projectId)).toBe(0);
    expect((await state(projectId)).every(row => row.review_status === "converted")).toBe(true);
    const orders = await wiring.projects.service.listContractorOrders(projectId);
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ booked: false, clientPriceEUR: 100, supplierPriceEUR: 37.25, fulfillmentMode: "dry_rental" });
    expect(orders[0]!.lines[0]!.qty).toBe(1);
    const contractorId = orders[0]!.contractorId;
    expect((await wiring.projects.service.listContractorItems(projectId))[0]).toMatchObject({ booked: false, sitePlanningOnly: true });
    expect((await wiring.billing.contractorDebts()).find(item => item.contractorId === contractorId)).toBeUndefined();
    const csv = (await wiring.billing.fullExportCsv(false)).replace(/^\uFEFF/, "").split("\r\n");
    const parse = (line: string) => {
      const cells: string[] = []; let cell = "", quoted = false;
      for (let index = 0; index < line.length; index++) {
        const char = line[index]!;
        if (char === '"' && quoted && line[index + 1] === '"') { cell += '"'; index++; }
        else if (char === '"') quoted = !quoted;
        else if (char === ";" && !quoted) { cells.push(cell); cell = ""; }
        else cell += char;
      }
      cells.push(cell); return cells;
    };
    const headers = parse(csv[0]!);
    const plannedRow = csv.slice(1).map(parse).find(row => row[headers.indexOf("Запись ID")] === receipt.contractorItems[0]);
    expect(plannedRow).toBeDefined();
    expect(plannedRow![headers.indexOf("Траты записи, EUR")]).toBe("37.25");
    expect(plannedRow![headers.indexOf("Остаток к оплате, EUR")]).toBe("0");
    const account = await wiring.finance.service.createAccount({ name: "R6 synthetic", currency: "EUR" } as never);
    await expect(wiring.finance.service.createTransaction({ accountId: account.id, projectId, contractorId, kind: "expense", category: "other", amount: 37.25, currency: "EUR", createdByUserId: owner.id })).rejects.toThrow("пока только в плане");
    expect(await count("finance.transactions", projectId)).toBe(0);
    const reservation = (await wiring.projects.service.listReservations(projectId))[0]!;
    expect((await wiring.projects.service.updateReservation(reservation.id, { qty: reservation.qty })).qty).toBe(reservation.qty);
    await expect(wiring.projects.service.updateReservation(reservation.id, { qty: reservation.qty + 1 })).rejects.toThrow("пересогласования");
    await expect(wiring.projects.service.deleteReservation(reservation.id)).rejects.toThrow("пересогласования");
    await expect(wiring.projects.service.updateProject(projectId, { rentalDays: 3 })).rejects.toThrow("пересогласования");
    await expect(wiring.projects.service.updateContractorOrder(orders[0]!.id, { ...orders[0]!, lines: orders[0]!.lines, clientPriceEUR: 101 })).rejects.toThrow("пересогласования");
    // Only the explicit vendor booking decision makes the planned supplier cost payable.
    await wiring.projects.service.updateContractorOrder(orders[0]!.id, { ...orders[0]!, lines: orders[0]!.lines, booked: true });
    expect((await wiring.billing.contractorDebts()).find(item => item.contractorId === contractorId)?.debtEUR).toBe(37.25);
    await wiring.projects.service.updateContractorOrder(orders[0]!.id, { ...orders[0]!, lines: orders[0]!.lines, booked: false });
    const invoice = await wiring.billing.projectInvoice(projectId);
    expect(invoice.subtotalEUR).toBe(149.4); expect(invoice.discountEUR).toBe(14.94); expect(invoice.rentalEUR).toBe(134.46);
    expect(invoice.contractorCostEUR).toBe(37.25);
    expect(Number((await pool.query("SELECT count(*) FROM equipment.journal")).rows[0].count)).toBe(beforeJournal);
    expect(Number((await pool.query("SELECT count(*) FROM notifications.notifications")).rows[0].count)).toBe(beforeNotifications);
    expect((await request(manager, "GET", `/api/projects/${projectId}`)).statusCode).toBe(404);
    expect((await request(owner, "GET", `/api/site-orders/${id}`)).json().conversion).toEqual({ canPrepare: false, converted: true });
    // Actual project confirmation remains a distinct owner decision; only then operational roles see it, still masked.
    const confirmed = await request(owner, "PATCH", `/api/projects/${projectId}/status`, { status: "confirmed" });
    expect(confirmed.statusCode, confirmed.body).toBe(200);
    const operational = await request(manager, "GET", `/api/projects/${projectId}`);
    expect(operational.statusCode, operational.body).toBe(200);
    expect(operational.body).not.toContain(customer.name); expect(operational.body).not.toContain(customer.phone);
    const clients = await request(manager, "GET", "/api/clients");
    expect(clients.body).not.toContain(customer.name); expect(clients.body).not.toContain(customer.phone); expect(clients.body).toContain(SITE_CLIENT_LABEL);
    expect((await request(manager, "GET", `/api/projects/${projectId}/site-order`)).statusCode).toBe(403);
    const operatorItems=await request(operator,"GET",`/api/projects/${projectId}/contractor-items`);
    expect(operatorItems.statusCode,operatorItems.body).toBe(200);
    expect(operatorItems.json()[0]).toMatchObject({priceEUR:0,costEUR:0,financialsHidden:true,siteConverted:true});
    const orderPath=`/api/projects/${projectId}/contractor-orders`;
    const operatorOrders=await request(operator,"GET",orderPath);
    expect(operatorOrders.statusCode,operatorOrders.body).toBe(200);
    expect(operatorOrders.json()[0]).toMatchObject({clientPriceEUR:0,supplierPriceEUR:0,financialsHidden:true,financialEditRestricted:true});
    expect((await request(owner,"GET",orderPath)).json()[0]).toMatchObject({clientPriceEUR:100,supplierPriceEUR:37.25});
    const orderId=orders[0]!.id, lineId=orders[0]!.lines[0]!.id;
    const linePath=`/api/contractor-orders/${orderId}/lines/${lineId}/received`;
    expect((await request(operator,"PUT",linePath,{active:true})).json()).toMatchObject({financialsHidden:true,clientPriceEUR:0,supplierPriceEUR:0});
    expect((await request(operator,"PUT",linePath,{active:false})).statusCode).toBe(200);
    const bookingPath=`/api/contractor-orders/${orderId}/site-booked`;
    expect((await request(operator,"PUT",bookingPath,{booked:true})).statusCode).toBe(403);
    expect((await request(operator,"PATCH",`/api/contractor-orders/${orderId}`,orders[0])).statusCode).toBe(403);
    for(const who of [operator,manageOnly]) for(const path of [`/api/projects/${projectId}/invoice`,`/api/projects/${projectId}/estimate-lines`,`/api/finance/projects/${projectId}`]) expect((await request(who,"GET",path)).statusCode).toBe(403);
    const apex=await request(operator,"GET","/api/apex/dashboard");
    expect(apex.statusCode,apex.body).toBe(200);
    const operatorFinance=apex.json().upcoming.find((item:{project:{id:string}})=>item.project.id===projectId);
    expect(operatorFinance?.finance).toBeNull();
    const ownerApex=await request(owner,"GET","/api/apex/dashboard");
    expect(ownerApex.json().upcoming.find((item:{project:{id:string}})=>item.project.id===projectId)?.finance).not.toBeNull();
    expect((await request(owner,"PUT",bookingPath,{booked:true})).statusCode).toBe(200);
    const partial=await wiring.finance.service.createTransaction({accountId:account.id,projectId,contractorId,kind:"expense",category:"other",amount:10,currency:"EUR",createdByUserId:owner.id});
    expect((await request(owner,"PUT",bookingPath,{booked:false})).statusCode).toBe(409);
    const global=await request(manageOnly,"GET","/api/backoffice/finance/transactions");
    expect(global.statusCode).toBe(200);expect(global.json().items.some((item:{id:string})=>item.id===partial.id)).toBe(false);
    expect((await request(manageOnly,"GET","/api/reports/transaction-export.csv?from=2026-01-01&to=2026-12-31")).statusCode).toBe(403);
    await wiring.finance.service.voidTransaction(partial.id,owner.id);
    expect((await request(owner,"PUT",bookingPath,{booked:false})).statusCode).toBe(200);
    expect((await request(owner, "PATCH", `/api/projects/${projectId}/status`, { status: "cancelled" })).statusCode).toBe(200);
  }, 40_000);

  it("rolls back all booking, supplier and finance changes if final estimate write fails", async () => {
    const { id, projectId } = await imported(); await setStock(20);
    const plan = (await preview(id)).json() as SiteConversionPreviewDTO;
    expect(plan.canConvert).toBe(true);
    // Synthetic failure only, scoped to this synthetic project, removed in finally.
    const tag = `r6_test_${randomUUID().replaceAll("-", "")}`;
    await pool.query(`CREATE FUNCTION finance.${tag}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.project_id='${projectId}'::uuid THEN RAISE EXCEPTION 'synthetic R6 failure'; END IF; RETURN NEW; END $$`);
    await pool.query(`CREATE TRIGGER ${tag} BEFORE INSERT ON finance.project_estimate_lines FOR EACH ROW EXECUTE FUNCTION finance.${tag}()`);
    try {
      expect((await convert(id, body(plan))).statusCode).toBe(500);
      await noWrites(projectId);
      expect((await pool.query("SELECT 1 FROM site_integration.conversion_receipts WHERE inbox_id=$1", [id])).rowCount).toBe(0);
    } finally {
      await pool.query(`DROP TRIGGER ${tag} ON finance.project_estimate_lines`);
      await pool.query(`DROP FUNCTION finance.${tag}()`);
    }
    expect((await convert(id, body(plan))).statusCode).toBe(200);
    await pool.query("UPDATE projects.projects SET status='cancelled' WHERE id=$1", [projectId]);
  });

  it("two different orders competing for the same last stock cannot both convert", async () => {
    const a = await imported(2031), b = await imported(2031);
    await setStock(2);
    const first = (await preview(a.id)).json() as SiteConversionPreviewDTO, second = (await preview(b.id)).json() as SiteConversionPreviewDTO;
    expect(first.canConvert).toBe(true); expect(second.canConvert).toBe(true);
    const responses = await Promise.all([convert(a.id, body(first)), convert(b.id, body(second))]);
    expect(responses.map(response => response.statusCode).sort(), responses.map(response => response.body).join("\n")).toEqual([200, 409]);
    const loser = responses[0]!.statusCode === 409 ? a : b;
    await noWrites(loser.projectId);
    const winner = loser === a ? b : a;
    expect(await count("projects.reservations", winner.projectId)).toBe(2);
    // Free synthetic stock for subsequent cases, not silently editing any receipt.
    await pool.query("UPDATE projects.projects SET status='cancelled' WHERE id=$1", [winner.projectId]);
  });

  it("ordinary plan booking and site conversion contend for the same last stock", async () => {
    const a = await imported(2032), b = await imported(2032);
    await setStock(2);
    const first = (await preview(a.id)).json() as SiteConversionPreviewDTO;
    expect(first.canConvert).toBe(true);
    const modelId = [...own][0]!;
    const outcomes = await Promise.allSettled([
      convert(a.id, body(first)),
      wiring.projects.service.addPlanBooking({ projectId: b.projectId, modelId, startsAt: first.startsAt, endsAt: first.endsAt, reservationId: null, expectedTotal: 0, expectedQty: 0, add: 2 }),
    ]);
    expect(outcomes[0].status).toBe("fulfilled");
    const site = outcomes[0].status === "fulfilled" ? outcomes[0].value.statusCode : 0;
    expect([200, 409]).toContain(site);
    expect(Number(site === 200) + Number(outcomes[1].status === "fulfilled")).toBe(1);
    if (site === 409) await noWrites(a.projectId);
    else expect(await count("projects.reservations", b.projectId)).toBe(0);
    await pool.query("UPDATE projects.projects SET status='cancelled' WHERE id=ANY($1::uuid[])", [[a.projectId,b.projectId]]);
  });

  it("normal finance writers share the conversion lock; concurrent manual changes block conversion rather than being overwritten", async () => {
    const { id, projectId } = await imported(); await setStock(20);
    const plan = (await preview(id)).json() as SiteConversionPreviewDTO;
    expect(plan.canConvert).toBe(true);
    const held = await pool.connect();
    let settled = false;
    await held.query("BEGIN");
    await held.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [projectId]);
    const setting = wiring.finance.service.setProjectEstimateSettings(projectId, { totalDiscountType: "percent", totalDiscountValue: 5 }).finally(() => { settled = true; });
    try {
      await new Promise(resolve => setTimeout(resolve, 75));
      expect(settled).toBe(false);
    } finally { await held.query("COMMIT"); held.release(); }
    await setting;
    expect((await convert(id, body(plan))).statusCode).toBe(409);
    expect(await count("projects.reservations", projectId)).toBe(0);
    expect((await wiring.finance.service.getProjectEstimateSettings(projectId)).totalDiscountValue).toBe(5);
    await pool.query("DELETE FROM finance.project_estimate_settings WHERE project_id=$1", [projectId]);
    // A durable client-presentation decision is also a preexisting finance change.
    const exclusion = randomUUID();
    await pool.query("INSERT INTO finance.project_estimate_exclusions(project_id,source,ref_id) VALUES ($1,'equipment',$2)", [projectId, exclusion]);
    expect(((await preview(id)).json() as SiteConversionPreviewDTO).blockers).toContain("finance_exists");
    expect((await convert(id, body(plan))).statusCode).toBe(409);
    await pool.query("DELETE FROM finance.project_estimate_exclusions WHERE project_id=$1 AND source='equipment' AND ref_id=$2", [projectId, exclusion]);
    // A partially restored or imported transport fact alone also prevents initialization.
    const transport = randomUUID();
    await pool.query("INSERT INTO finance.transport_cost_facts(id,project_id,line_id,kind,fact_date,direction,amount,currency,amount_eur,settlement) VALUES($1,$2,$3,'external_carrier','2030-01-01','outbound',12,'EUR',12,'owed')",[transport,projectId,randomUUID()]);
    expect(((await preview(id)).json() as SiteConversionPreviewDTO).blockers).toContain("finance_exists");
    expect((await convert(id, body(plan))).statusCode).toBe(409);
    await pool.query("DELETE FROM finance.transport_cost_facts WHERE id=$1",[transport]);
    const account = await wiring.finance.service.createAccount({ name: "R6 lock test", currency: "EUR" } as never);
    const heldTx = await pool.connect(); let transactionSettled = false;
    await heldTx.query("BEGIN"); await heldTx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [projectId]);
    const cash = wiring.finance.service.createTransaction({ accountId: account.id, projectId, kind: "income", category: "prepayment", amount: 1, currency: "EUR", createdByUserId: owner.id }).finally(() => { transactionSettled = true; });
    try { await new Promise(resolve => setTimeout(resolve, 75)); expect(transactionSettled).toBe(false); }
    finally { await heldTx.query("COMMIT"); heldTx.release(); }
    const transaction = await cash;
    expect(((await preview(id)).json() as SiteConversionPreviewDTO).blockers).toContain("finance_exists");
    expect(await count("projects.reservations", projectId)).toBe(0);
    await wiring.finance.service.voidTransaction(transaction.id, owner.id);
  });
});
