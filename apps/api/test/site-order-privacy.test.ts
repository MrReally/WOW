import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ALL_PERMISSIONS, SITE_CLIENT_LABEL, type AppSettings, type People, type Projects } from "@sever/contracts";
import * as backup from "../src/core/databaseBackup.js";
import { pool } from "../src/core/db.js";
import { runMigrations } from "../src/core/migrate.js";
import { startTelegramBot } from "../src/core/telegramBot.js";
import { env } from "../src/env.js";
import { createModules } from "../src/registry.js";
import { caller, day, phone, receive, seedSiteCatalog, siteTestApp, type Caller } from "./siteOrderFixtures.js";

const wiring = createModules();
const projects = wiring.projects.service;
const { app, request } = siteTestApp(wiring);
const mark = randomUUID().slice(0, 8);
const secret = { name: `Скрытов${mark} Тест`, phone: phone(), telegram: `@hidden_${mark}`, address: `Тайная ${mark}, 7` };
const PII = Object.values(secret);
const legacy = { name: `Старый${mark} Клиент`, contacts: `legacy-${mark}@example.test`, phone: phone() };

let owner: Caller, manager: Caller, crew: Caller, viewer: Caller, stranger: Caller;
let siteId: string, importId: string, legacyId: string, template: string, cleanCatalog: () => Promise<void>;

const importOne = async (id: string) => {
  expect(await wiring.siteIntegration.service.createWorker().processOne()).toBe("ready_for_import");
  expect(await wiring.siteIntegration.service.createImportWorker().processOne()).toBe("imported");
  return (await projects.findProjectIdBySiteImport(id))!;
};
const rental = { start: day(2), end: day(4), pickupTime: "10:00", returnTime: "10:00", days: 2, discountPercent: 0 };
const customer = { name: secret.name, phone: secret.phone, telegram: secret.telegram, instagram: "", other: "", preferred: [] };
const assign = (projectId: string, who: Caller) => pool.query("INSERT INTO projects.assignments (project_id,user_id,status) VALUES ($1,$2,'accepted')", [projectId, who.id]);
const clientRow = async (id: string) => (await pool.query("SELECT * FROM projects.clients WHERE id=$1", [id])).rows[0];
const expectNoPii = (text: string, where: string) => { for (const value of PII) expect(text.includes(value), `${where} contains ${value}`).toBe(false); };

const LISTS = [
  "/api/clients", "/api/projects", "/api/projects?mine=true", "/api/backoffice/projects", "/api/backoffice/projects/page?limit=100", "/api/projects-problems",
  "/api/today", "/api/today/quick-actions", "/api/backoffice/today", "/api/apex/dashboard", "/api/activity?limit=50",
  "/api/reports/full-export.csv", `/api/reports/transaction-export.csv?from=2020-01-01&to=2099-01-01`, "/api/billing/client-debts",
  "/api/finance/debts", "/api/finance/transport-debts", "/api/backoffice/finance/transactions",
];

describe.sequential("R5 site customer data outside the review queue", () => {
  beforeAll(async () => {
    await runMigrations();
    cleanCatalog = await seedSiteCatalog(wiring);
    template = (await wiring.appSettings.service.getProjectNameTemplateSettings()).template;
    await wiring.appSettings.service.updateProjectNameTemplateSettings({ template: "[name] — [client]" });
    const all = ["projects.view", "apex.view", "finance.view", "finance.manage", "projects.note.view"] as const;
    owner = await caller(wiring, [...ALL_PERMISSIONS]);
    // Everything a full manager has today, except the new permission.
    manager = await caller(wiring, ALL_PERMISSIONS.filter(key => key !== "siteOrders.view" && key !== "siteOrders.manage"));
    crew = await caller(wiring, [...all, "operations.view"]);
    viewer = await caller(wiring, ["projects.view", "siteOrders.view"]);
    stranger = await caller(wiring, [...all, "projects.timing.viewAll"]);

    importId = await receive(wiring, { rental, customer, delivery: { type: "delivery", address: secret.address } });
    siteId = await importOne(importId);
    await assign(siteId, crew);
    await assign(siteId, viewer);
    const legacyClient = await projects.createClient({ name: legacy.name, contacts: legacy.contacts });
    legacyId = (await projects.createProject({ name: `Legacy ${mark}`, clientId: legacyClient.id, startsAt: `${day(2)}T10:00:00.000Z`, endsAt: `${day(4)}T10:00:00.000Z` })).id;
    const account = await wiring.finance.service.createAccount({ name: `R5 ${mark}`, currency: "EUR" } as never);
    for (const projectId of [siteId, legacyId]) {
      await wiring.finance.service.createTransaction({ accountId: account.id, projectId, kind: "income", category: "prepayment", amount: 10, currency: "EUR", createdByUserId: owner.id });
    }
  }, 60_000);
  afterAll(async () => {
    await wiring.appSettings.service.updateProjectNameTemplateSettings({ template });
    await app.close();
    await cleanCatalog();
  });

  it("keeps the real client intact and never renders it into a project title", async () => {
    const project = (await projects.getProject(siteId))!;
    expect(await clientRow(project.clientId)).toMatchObject({ name: secret.name, site_origin: true });
    expect((await clientRow(project.clientId)).contacts).toContain(secret.phone);
    expect(project.name).toContain(SITE_CLIENT_LABEL);
    expect((await projects.getProject(legacyId))!.name).toContain(legacy.name);
    await projects.refreshProjectNames();
    expectNoPii((await projects.getProject(siteId))!.name, "refreshed title");
    expectNoPii((await projects.updateProject(siteId, { name: "Переименован" })).name, "edited title");
    expect((await projects.updateProject(siteId, { name: project.baseName })).name).toBe(project.name);
  });

  it("shows no exact customer value in any list, search, dashboard or export without siteOrders.view", async () => {
    for (const who of [manager, crew, stranger]) for (const url of LISTS) {
      const response = await request(who, "GET", url);
      // The manager may open all of them, so none is skipped by a refusal.
      expect(who === manager ? [200] : [200, 403], url).toContain(response.statusCode);
      expectNoPii(response.body, url);
    }
    for (const url of ["/api/clients", "/api/backoffice/today", "/api/apex/dashboard"]) expect((await request(owner, "GET", url)).body, url).toContain(secret.name);
    // Exports leave the app, so they stay neutral for the owner too, and still add up.
    for (const url of LISTS.filter(entry => entry.includes("export"))) {
      const { body } = await request(owner, "GET", url);
      expectNoPii(body, url);
      expect(body).toContain(siteId);
      expect(body).toContain(SITE_CLIENT_LABEL);
      expect(body).toContain(legacy.name);
    }
  }, 60_000);

  it("does not expose transport debt free text of an inaccessible site project", async () => {
    const facts = await Promise.all([siteId, legacyId].map(async (projectId) => {
      const id = randomUUID();
      await pool.query("INSERT INTO finance.transport_cost_facts(id,project_id,line_id,kind,fact_date,direction,payee,note,amount,currency,amount_eur,settlement) VALUES ($1,$2,$3,'external_carrier','2030-01-01','outbound',$4,$5,10,'EUR',10,'owed')",[id,projectId,randomUUID(),projectId===siteId?"hidden synthetic carrier":"ordinary synthetic carrier",projectId===siteId?"hidden synthetic note":"ordinary synthetic note"]);
      return id;
    }));
    try {
      const url="/api/finance/transport-debts";
      const allowed=await request(owner,"GET",url); expect(allowed.statusCode).toBe(200); expect(allowed.body).toContain(facts[0]!);
      for(const who of [manager,stranger]) { const result=await request(who,"GET",url); expect(result.statusCode).toBe(200); expect(result.body).not.toContain(facts[0]!); expect(result.body).not.toContain("hidden synthetic"); expect(result.body).toContain(facts[1]!); }
    } finally { await pool.query("DELETE FROM finance.transport_cost_facts WHERE id=ANY($1::uuid[])",[facts]); }
  });

  it("filters hidden projects before search, totals and pages", async () => {
    const page = async (who: Caller, q: string) => (await request(who, "GET", `/api/backoffice/projects/page?limit=1&q=${encodeURIComponent(q)}`)).json() as { total: number; items: { id: string }[]; nextCursor: string | null };
    const siteName = (await projects.getProject(siteId))!.baseName;
    expect(await page(manager, secret.name)).toEqual({ total: 0, items: [], nextCursor: null });
    expect(await page(manager, siteName)).toEqual({ total: 0, items: [], nextCursor: null });
    // Assigned, but a match on the real name would confirm who the client is.
    expect((await page(crew, secret.name)).total).toBe(0);
    expect((await page(crew, siteName)).items.map(found => found.id)).toEqual([siteId]);
    expect((await page(owner, secret.name)).items.map(found => found.id)).toEqual([siteId]);
    expect((await page(manager, legacy.name)).items.map(found => found.id)).toEqual([legacyId]);
  });

  it("answers direct project IDs only within scope", async () => {
    const routes = [
      `/api/projects/${siteId}`, `/api/backoffice/projects/${siteId}`, `/api/projects/${siteId}/reservations`, `/api/projects/${siteId}/invoice`, `/api/projects/${siteId}/invoice/versions`,
      `/api/projects/${siteId}/completion-check`, `/api/projects/${siteId}/plans`, `/api/finance/projects/${siteId}`, `/api/equipment/projects/${siteId}/turnover-review`,
      `/api/equipment/journal?projectId=${siteId}`, `/api/projects/${siteId}/estimate-lines`, `/api/projects/${siteId}/assignments`,
    ];
    for (const url of routes) {
      expect((await request(manager, "GET", url)).statusCode, url).toBe(404);
      expect((await request(owner, "GET", url)).statusCode, url).toBe(200);
      expect((await request(manager, "GET", url.replace(siteId, legacyId))).statusCode, url).toBe(200);
    }
    expect((await request(manager, "PATCH", `/api/projects/${siteId}`, { name: "x" })).statusCode).toBe(404);
    expect((await request(manager, "POST", "/api/reservations", { projectId: siteId, modelId: randomUUID(), qty: 1 })).statusCode).toBe(404);
    const own = await request(crew, "GET", `/api/projects/${siteId}`);
    expect(own.statusCode).toBe(200);
    expectNoPii(own.body, "assigned project");
  });

  it("returns real, masked or no client depending on scope", async () => {
    const clientId = (await projects.getProject(siteId))!.clientId;
    const seen = async (who: Caller) => ((await request(who, "GET", "/api/clients")).json() as Projects.ClientDTO[]).find(client => client.id === clientId);
    expect(await seen(owner)).toMatchObject({ name: secret.name });
    expect(await seen(viewer)).toMatchObject({ name: secret.name });
    expect(await seen(crew)).toMatchObject({ name: SITE_CLIENT_LABEL, contacts: null });
    expect(await seen(manager)).toBeUndefined();
    expect(await seen(stranger)).toBeUndefined();
    for (const who of [manager, crew, stranger]) {
      expect((await request(who, "GET", "/api/clients")).json()).toContainEqual(expect.objectContaining({ name: legacy.name, contacts: legacy.contacts }));
    }
  });

  it("shows the full signed order only through the scoped order routes", async () => {
    const projectOrder = `/api/projects/${siteId}/site-order`, queueOrder = `/api/site-orders/${importId}`;
    const full = (await request(owner, "GET", queueOrder)).json();
    expect(full).toMatchObject({
      projectId: siteId, state: "imported", quoteHidden: false,
      source: { customer, delivery: { address: secret.address }, rental: { start: rental.start } },
      quote: { total: 149.4, verified: true, lines: [{ quantity: 2, unitDailyPrice: 12.35 }, { quantity: 1, unitDailyPrice: 50 }] },
    });
    // The pair is one priced line and two requested items that carry no price.
    expect(full.requestedEquipment).toHaveLength(3);
    expect(Object.keys(full.requestedEquipment[0]).join()).not.toMatch(/price|eur|cost/i);
    expect(full.requestedEquipment.every((row: { name: string | null }) => !!row.name)).toBe(true);
    expect(JSON.stringify(full)).not.toMatch(/raw_?payload|raw_?body|digest|lease/i);

    const scoped = (await request(viewer, "GET", projectOrder)).json();
    expect(scoped).toMatchObject({ source: { customer }, quote: null, quoteHidden: true, review: { canRetry: false, canDismiss: false } });
    expect(JSON.stringify(scoped)).not.toContain("149.4");
    for (const [who, url, status] of [
      [viewer, queueOrder, 403], [viewer, "/api/site-orders", 403], [viewer, "/api/site-orders/summary", 403], [viewer, `/api/projects/${legacyId}/site-order`, 404],
      [manager, queueOrder, 403], [manager, projectOrder, 404], [crew, projectOrder, 403], [crew, queueOrder, 403], [stranger, projectOrder, 404], [owner, `/api/projects/${legacyId}/site-order`, 404],
    ] as const) expect((await request(who, "GET", url)).statusCode, url).toBe(status);
    const outsider = await caller(wiring, ["projects.view", "siteOrders.view"]);
    expect((await request(outsider, "GET", projectOrder)).statusCode).toBe(404);
    const list = (await request(owner, "GET", "/api/site-orders?limit=100")).body;
    expect(list).toContain(secret.name);
    for (const value of [secret.phone, secret.telegram, secret.address, "149.4"]) expect(list).not.toContain(value);
  });

  it("issues client documents with the real name or not at all", async () => {
    const body = { number: `R5-${mark}`, date: "2026-12-31", place: "", clientName: secret.name, totalEUR: 10, currency: "EUR", lang: "RU", lines: [], totalDiscountType: "percent", totalDiscountValue: 0 };
    const versions = `/api/projects/${siteId}/invoice/versions`;
    expect((await request(owner, "POST", versions, body)).statusCode).toBe(200);
    expect((await request(owner, "GET", versions)).json()[0]).toMatchObject({ clientName: secret.name });
    for (const url of [versions, `/api/projects/${siteId}/invoice/pdf`, `/api/projects/${siteId}/invoice/pdf/telegram`]) {
      const denied = await request(crew, "POST", url, { ...body, clientName: SITE_CLIENT_LABEL });
      expect(denied.statusCode, url).toBe(403);
    }
    expect((await request(crew, "GET", versions)).statusCode).toBe(403);
    // Totals carry no client data and stay available to an assigned accountant.
    const invoice = await request(crew, "GET", `/api/projects/${siteId}/invoice`);
    expect(invoice.statusCode).toBe(200);
    expectNoPii(invoice.body, "invoice totals");
    expectNoPii((await request(crew, "GET", "/api/reports/full-export.csv")).body, "export after an invoice");
    expect((await request(manager, "GET", `/api/projects/${legacyId}/invoice/versions`)).statusCode).toBe(200);
  });

  it("keeps calendar feeds neutral and within the token owner's scope", async () => {
    const feed = async (who: Caller, all: boolean) => (await app.inject(`/calendar/${all ? "all/" : ""}${who.token}.ics`)).body.replace(/\\/g, "");
    for (const who of [manager, stranger]) {
      const text = await feed(who, true);
      expect(text).toContain(legacyId);
      expect(text).not.toContain(siteId);
      expect(text).toContain(legacy.name);
    }
    for (const text of [await feed(crew, false), await feed(owner, true)]) {
      expect(text).toContain(siteId);
      expect(text).toContain(SITE_CLIENT_LABEL);
      for (const value of PII) expect(text).not.toContain(value);
    }
  });

  it("finds no site project or customer through the Telegram bot", async () => {
    const token = env.auth.telegramBotToken;
    env.auth.telegramBotToken = "test-token";
    const siteName = (await projects.getProject(siteId))!.baseName;
    const chat = { id: 987654, type: "private" };
    const steps = [secret.name, siteName, legacy.name].flatMap(text => [{ callback_query: { id: randomUUID(), data: "nav:projects", from: { id: chat.id } } }, { message: { message_id: 1, text, from: { id: chat.id }, chat } }]);
    const updates = [...steps, { callback_query: { id: "direct", data: `nav:project:open:${siteId}`, from: { id: chat.id } } }].map((update, index) => ({ update_id: index + 1, ...update }));
    const sent: string[] = [];
    let polled = false;
    const mocked = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (String(url).endsWith("/getUpdates")) {
        if (polled) return new Promise<Response>(() => {});
        polled = true;
        return Response.json({ ok: true, result: updates });
      }
      if (String(url).endsWith("/sendMessage")) sent.push(String(init?.body));
      return Response.json({ ok: true, result: { message_id: 10 } });
    });
    const people = {
      list: async () => [{ id: manager.id, active: true, telegramId: String(chat.id), displayName: "R5" }], permissionsForUser: async () => manager.permissions,
      getTelegramInboxSettings: async () => ({ workUsername: null }), logTelegramDialogMessage: async () => undefined, markTelegramDialogMessageDeleted: async () => undefined,
    } as unknown as People.PeopleService;
    try {
      startTelegramBot({ people, appSettings: {} as AppSettings.AppSettingsService, projects });
      await vi.waitFor(() => expect(sent.at(-1)).toContain("Проект больше недоступен"), { timeout: 10_000 });
      const text = sent.join("\n");
      expect(text).toContain(legacyId);
      expect(text).not.toContain(siteId);
      expectNoPii(text, "bot");
    } finally { env.auth.telegramBotToken = token; mocked.mockRestore(); }
  });

  it("lets only the owner download a database holding site orders", async () => {
    const tools = vi.spyOn(backup, "databaseToolsStatus").mockResolvedValue({ available: false } as never);
    try {
      expect((await request(manager, "GET", "/api/admin/backup")).statusCode).toBe(403);
      expect((await request(manager, "POST", "/api/admin/backup/telegram")).statusCode).toBe(403);
      expect((await request(owner, "GET", "/api/admin/backup")).statusCode).toBe(503);
    } finally { tools.mockRestore(); }
  });

  it("links repeat orders by identity and leaves a reused legacy client untouched", async () => {
    const siteClient = (await projects.getProject(siteId))!.clientId;
    const repeat = await importOne(await receive(wiring, { customer }));
    expect((await projects.getProject(repeat))!.clientId).toBe(siteClient);

    const client = await projects.createClient({ name: legacy.name, contacts: legacy.contacts });
    await pool.query("INSERT INTO projects.client_contact_identities (client_id,identity_type,normalized_value,original_value) VALUES ($1,'phone',$2,$2)", [client.id, legacy.phone]);
    const before = await clientRow(client.id);
    const reused = await importOne(await receive(wiring, { customer: { ...customer, name: legacy.name, phone: legacy.phone, telegram: "" } }));
    expect((await projects.getProject(reused))!.clientId).toBe(client.id);
    expect(await clientRow(client.id)).toEqual(before);
    expect(before.site_origin).toBe(false);
    // The client was public before the order; only the site project is hidden.
    expect((await request(stranger, "GET", "/api/clients")).body).toContain(client.id);
    expect((await request(manager, "GET", `/api/projects/${reused}`)).statusCode).toBe(404);
    expect((await projects.getProject(reused))!.name).not.toContain(legacy.name);
  });

  it("protects copies of a site project and the client of a deleted draft", async () => {
    const copy = await projects.duplicateProject(siteId, { name: "Копия", startsAt: "2030-06-01T10:00:00.000Z", endsAt: "2030-06-02T10:00:00.000Z" });
    expect(copy.name).toBe(`Копия — ${SITE_CLIENT_LABEL}`);
    expect((await request(manager, "GET", `/api/projects/${copy.id}`)).statusCode).toBe(404);

    const name = `Удалён${randomUUID().slice(0, 8)}`;
    const draft = await importOne(await receive(wiring, { customer: { ...customer, name, phone: phone() } }));
    await pool.query("DELETE FROM projects.projects WHERE id=$1", [draft]);
    for (const who of [manager, crew, stranger]) expect((await request(who, "GET", "/api/clients")).body).not.toContain(name);
    expect(JSON.stringify(await projects.listClients())).not.toContain(name);
  });

  it("never lets the site's order ID out of the order queue", async () => {
    // The contract only requires non-empty text, so the ID itself may hold personal data.
    const id = `Утечка${randomUUID().slice(0, 8)} +381600000000`, planned = `Заказ с сайта ${id}`;
    const order = await receive(wiring, { id, rental, customer: { ...customer, name: "Обычное Имя", phone: phone() } });
    const neutral = `Заказ с сайта ${order.slice(0, 8)}`;
    const draft = await importOne(order);
    await assign(draft, crew);
    expect((await projects.getProject(draft))!.baseName).toBe(neutral);
    for (const who of [owner, crew]) {
      for (const url of [...LISTS, `/api/projects/${draft}`]) expect((await request(who, "GET", url)).body, url).not.toContain("Утечка");
      expect((await app.inject(`/calendar/all/${who.token}.ics`)).body.replace(/\r\n /g, "")).not.toContain("Утечка");
      expect((await request(who, "GET", `/api/backoffice/projects/page?q=${encodeURIComponent(id)}`)).json().total).toBe(0);
    }
    expect((await request(owner, "GET", `/api/site-orders/${order}`)).json()).toMatchObject({ externalOrderId: id, projectId: draft });

    // The frozen plan keeps its content and digest, and still replays to the same draft.
    const frozen = async () => (await pool.query("SELECT import_id::text, digest, draft FROM site_integration.import_snapshots WHERE inbox_id=$1", [order])).rows[0];
    const snapshot = await frozen();
    expect(snapshot.draft.name).toBe(planned);
    const replay = () => projects.importSiteDraft({ ...snapshot.draft, sourceImportId: snapshot.import_id, digest: snapshot.digest });
    expect(await replay()).toMatchObject({ outcome: "existing", projectId: draft });

    // What R4 stored: the ID in the draft, its copy and a series with a saved preview.
    const dates = { startsAt: "2030-06-01T10:00:00.000Z", endsAt: "2030-06-02T10:00:00.000Z" };
    const copy = (await projects.duplicateProject(draft, { name: planned, ...dates })).id, renamed = (await projects.duplicateProject(draft, { name: "Свадьба", ...dates })).id;
    const series = await projects.createProjectSeries(draft, { schedule: { frequency: "daily", interval: 7, weekdays: [], endMode: "count", until: null, occurrenceCount: 1, timeZone: "Europe/Belgrade" } });
    await pool.query("UPDATE projects.project_series SET name=$2 WHERE id=$1", [series.id, planned]);
    await pool.query("UPDATE projects.projects SET base_name=$2, name=$2 || ' — Обычное Имя', series_baseline=jsonb_set(series_baseline,'{name}',to_jsonb($2::text)) WHERE id=$1", [draft, planned]);
    await pool.query("UPDATE projects.projects SET name=base_name || ' — Обычное Имя' WHERE id=ANY($1::uuid[])", [[copy, renamed]]);
    await projects.previewProjectSeriesChange(series.id, { sourceProjectId: draft, scope: "this_and_future", projectPatch: { note: "x" } });
    const history = async () => (await pool.query(
      "SELECT to_jsonb(s) AS row FROM projects.project_series s WHERE id=$1 UNION ALL SELECT to_jsonb(x) FROM projects.series_change_sets x WHERE series_id=$1 UNION ALL SELECT series_baseline FROM projects.projects WHERE id=$2", [series.id, draft])).rows;
    const before = { history: await history(), legacy: await projects.getProject(legacyId) };
    expect(JSON.stringify(before.history)).toContain("Утечка");

    // Dark startup refuses historical provenance without silently changing titles,
    // customer markers or frozen records. Restore the synthetic marker column only
    // as test cleanup, not as runtime migration behaviour.
    const flags = (await pool.query<{id:string;site_origin:boolean}>("SELECT id::text,site_origin FROM projects.clients")).rows;
    const rawTitles = async () => (await pool.query("SELECT id::text,name,base_name FROM projects.projects WHERE id=ANY($1::uuid[]) ORDER BY id", [[draft,copy,renamed,legacyId]])).rows;
    const originals = await rawTitles();
    await pool.query("ALTER TABLE projects.clients DROP COLUMN site_origin");
    try {
      await expect(runMigrations()).rejects.toThrow("historical site provenance requires separately approved review");
      expect(await rawTitles()).toEqual(originals);
      expect(await history()).toEqual(before.history);
      expect(await frozen()).toEqual(snapshot);
      expect((await pool.query("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema='projects' AND table_name='clients' AND column_name='site_origin'")).rows[0].n).toBe(0);
    } finally {
      await pool.query("ALTER TABLE projects.clients ADD COLUMN IF NOT EXISTS site_origin boolean NOT NULL DEFAULT false");
      for (const row of flags.filter(x=>x.site_origin)) await pool.query("UPDATE projects.clients SET site_origin=true WHERE id=$1",[row.id]);
    }
    expect(await projects.getProject(legacyId)).toEqual(before.legacy);
    await runMigrations();
    expect(await rawTitles()).toEqual(originals);
    for (const who of [manager, crew, stranger]) expect((await request(who, "GET", `/api/project-series/${series.id}`)).statusCode).toBe(404);
    expect((await request(owner, "GET", `/api/project-series/${series.id}`)).statusCode).toBe(200);
  }, 60_000);

});
