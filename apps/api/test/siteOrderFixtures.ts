import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import Fastify, { type FastifyInstance } from "fastify";
import { ALL_PERMISSIONS, type AuthContext, type Permission } from "@sever/contracts";
import type { SiteWebhookPayloadDTO } from "@sever/contracts/site-integration";
import { registerAdminRoutes } from "../src/admin.js";
import { registerCalendarRoutes } from "../src/calendar.js";
import { pool } from "../src/core/db.js";
import { AppError, Unauthorized } from "../src/core/errors.js";
import { registerAllRoutes, type Wiring } from "../src/registry.js";

/** Synthetic orders and callers shared by the R5 suites. Nothing here is a real customer. */
export const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
export const phone = () => `+3816${Math.floor(Math.random() * 1e10).toString().padStart(10, "0")}`;
const item = (id: string, qty: number, pricePerDay: number) => ({ id, name: { sr: id, ru: id, en: id }, qty, pricePerDay });

export function siteOrder(change: Partial<SiteWebhookPayloadDTO> = {}): SiteWebhookPayloadDTO {
  return {
    id: `r5-${randomUUID()}`, event: "order.created", createdAt: "2026-11-08T12:00:00Z", source: "test", lang: "ru",
    items: [item("akg-sr40-ht40", 2, 12.35), item("behringer-x32", 1, 50)],
    rental: { start: "2030-05-10", end: "2030-05-12", pickupTime: "10:00", returnTime: "10:00", days: 2, discountPercent: 0 },
    totals: { perDay: 74.7, total: 149.4, currency: "EUR" },
    delivery: { type: "delivery", address: "Test 1" },
    customer: { name: "Синтетический Клиент", telegram: "", phone: phone(), instagram: "", other: "", preferred: [] },
    ...change,
  };
}

export async function receive(wiring: Wiring, change: Partial<SiteWebhookPayloadDTO> = {}): Promise<string> {
  const payload = siteOrder(change);
  return (await wiring.siteIntegration.service.receiveWebhook({ deliveryId: randomUUID(), payload, rawBody: Buffer.from(JSON.stringify(payload)) })).inboxId;
}

type Target = { targetKind: string; targetId: string; contractorId?: string | null };

/** Approved mappings plus their catalog targets; the returned function removes what it added. */
export async function seedSiteCatalog(wiring: Wiring): Promise<() => Promise<void>> {
  const approved = JSON.parse(readFileSync(new URL("../../../docs/site-integration/source-materials/SEVER_site_mapping_FINAL_52_2026-11-18.json", import.meta.url), "utf8")) as { mappings: { components: Target[] }[] };
  await wiring.siteIntegration.service.importApprovedMappings(approved);
  const type = randomUUID(), added: [table: string, id: string][] = [];
  await pool.query("INSERT INTO equipment.types(id,name,tracking_mode) VALUES ($1,'R5 synthetic','quantity')", [type]);
  const add = async (table: string, id: string, sql: string, params: unknown[]) => { if ((await pool.query(sql, params)).rowCount) added.unshift([table, id]); };
  for (const { targetKind, targetId, contractorId } of approved.mappings.flatMap(mapping => mapping.components)) {
    if (targetKind === "own_model") await add("equipment.models", targetId, "INSERT INTO equipment.models(id,type_id,name) VALUES ($1,$2,'R5 synthetic') ON CONFLICT DO NOTHING", [targetId, type]);
    else {
      await add("equipment.contractors", contractorId!, "INSERT INTO equipment.contractors(id,name) VALUES ($1,'R5 supplier') ON CONFLICT DO NOTHING", [contractorId]);
      await add("contractors.equipment", targetId, "INSERT INTO contractors.equipment(id,contractor_id,name) VALUES ($1,$2,'R5 synthetic') ON CONFLICT DO NOTHING", [targetId, contractorId]);
    }
  }
  // Earlier suites may leave claimable synthetic orders in the shared queue.
  for (const worker of [wiring.siteIntegration.service.createWorker(), wiring.siteIntegration.service.createImportWorker()]) while (await worker.processOne() !== "idle");
  return async () => {
    for (const [table, id] of added) await pool.query(`DELETE FROM ${table} WHERE id=$1`, [id]);
    await pool.query("DELETE FROM equipment.types WHERE id=$1", [type]);
  };
}

export interface Caller { id: string; permissions: Permission[]; token: string }

/** A stored user with a role, so tokens, assignments and permissions are all real. */
export async function caller(wiring: Wiring, permissions: Permission[]): Promise<Caller> {
  const role = await wiring.people.service.createRole({ name: `R5 ${randomUUID()}`, permissions });
  const { user } = await wiring.people.service.create({ displayName: "R5 user", email: `r5-${randomUUID()}@example.test`, roleId: role.id });
  return { id: user.id, permissions, token: await wiring.people.service.ensureCalendarToken(user.id) };
}

/** Every production route with the production error envelope; only session lookup is replaced. */
export function siteTestApp(wiring: Wiring) {
  const app: FastifyInstance = Fastify();
  const callers = new Map<string, Caller>();
  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof AppError) return reply.status(error.status).send({ error: { code: error.code, message: error.message } });
    return reply.status((error as { name?: string }).name === "ZodError" ? 400 : 500).send({ error: { message: (error as Error).message } });
  });
  const ctx = {
    auth: async (req: { headers: Record<string, unknown> }) => {
      const found = callers.get(String(req.headers["x-test-user"]));
      if (!found) throw Unauthorized();
      return { userId: found.id, permissions: found.permissions, isOwner: ALL_PERMISSIONS.every(key => found.permissions.includes(key)), telegramId: null, operationsShowAllProjects: false } as unknown as AuthContext;
    },
  };
  registerAllRoutes(app, wiring, ctx);
  registerAdminRoutes(app, ctx, wiring);
  registerCalendarRoutes(app, ctx, wiring);
  return {
    app,
    async request(who: Caller, method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: object) {
      callers.set(who.id, who);
      return app.inject({ method, url, payload, headers: { "x-test-user": who.id } });
    },
  };
}
