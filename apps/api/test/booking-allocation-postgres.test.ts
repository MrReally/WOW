import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppSettings, AuthContext, People, Permission, Projects } from "@sever/contracts";
import { closePool, pool } from "../src/core/db.js";
import { EventBus } from "../src/core/eventBus.js";
import { issuedElsewhere } from "../src/core/issuedElsewhere.js";
import { runMigrations } from "../src/core/migrate.js";
import { startTelegramBot } from "../src/core/telegramBot.js";
import { env } from "../src/env.js";
import { registerProjectsRoutes } from "../src/modules/projects/routes.js";
import { createModules } from "../src/registry.js";

// Run through scripts/run-tests.mjs: it proves that the server is the disposable one.
const isolated = !!process.env.TEST_DATABASE_URL && process.env.DATABASE_URL === process.env.TEST_DATABASE_URL;

describe.skipIf(!isolated)("a saved booking gets its units when there is nothing to choose", { timeout: 60_000 }, () => {
  const bus = new EventBus(), wiring = createModules(bus);
  const equipment = wiring.equipment.service, projects = wiring.projects.service, actor = randomUUID();
  // Nothing leaves this machine: no token, and without a mock every request fails, also when a mock has just been restored.
  const realFetch = globalThis.fetch, realToken = env.auth.telegramBotToken;
  beforeAll(async () => {
    env.auth.telegramBotToken = "";
    globalThis.fetch = async () => { throw new Error("network is off in this test"); };
    await runMigrations();
  });
  afterEach(() => { env.auth.telegramBotToken = ""; vi.restoreAllMocks(); });
  afterAll(async () => { globalThis.fetch = realFetch; env.auth.telegramBotToken = realToken; await closePool(); });

  const day = (number: number, hour = 10) => `2037-03-${String(number).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00.000Z`;
  async function world(count: number, type: { trackingMode?: "serial" | "quantity"; reservationAssignmentMode?: "planning" | "operations" } = {}) {
    const suffix = randomUUID().slice(0, 8);
    const home = await equipment.createWarehouse({ name: `Home ${suffix}` }), far = await equipment.createWarehouse({ name: `Far ${suffix}` });
    const kind = await equipment.createType({ name: `Type ${suffix}`, trackingMode: "serial", ...type });
    const model = await equipment.createModel({ typeId: kind.id, name: `Mic ${suffix}`, unitCostEUR: 1, dailyPriceEUR: 5 });
    const unit = async (warehouseId = home.id) => (await equipment.createUnit({ modelId: model.id, assetTag: `M-${randomUUID().slice(0, 12)}`, warehouseId })).id;
    const units: string[] = [];
    for (let index = 0; index < count; index++) units.push(await unit());
    const client = await projects.createClient({ name: `Client ${suffix}` });
    const project = async (from: string | null = day(10), to: string | null = day(12)) => (await projects.createProject({ name: `Project ${suffix}`, clientId: client.id, startsAt: from, endsAt: to })).id;
    const book = async (qty: number, projectId?: string, over: Partial<Projects.CreateReservationInput> = {}) => projects.createReservation({ projectId: projectId ?? await project(), modelId: model.id, qty, ...over });
    return { home, far, model, units, unit, project, book };
  }
  const sorted = (ids: string[]) => [...ids].sort();
  const stored = async (row: { id: string; projectId: string }) => (await projects.listReservations(row.projectId)).find(item => item.id === row.id)!;
  const automatic = async (id: string) => (await pool.query<{ auto_allocate: boolean }>("SELECT auto_allocate FROM projects.reservations WHERE id=$1", [id])).rows[0]!.auto_allocate;

  /** Runs `work` while another connection holds what `sql` locked. */
  async function held<T>(sql: string, params: unknown[], work: (holder: { pid: number; run(sql: string, params: unknown[]): Promise<unknown>; commit(): Promise<void> }) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    let open = false;
    const finish = async (how: "COMMIT" | "ROLLBACK") => { if (open) { open = false; await client.query(how); } };
    try {
      await client.query("BEGIN");
      open = true;
      const pid = (await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!.pid;
      await client.query(sql, params);
      return await work({ pid, run: (text, values) => client.query(text, values), commit: () => finish("COMMIT") });
    } finally {
      await finish("ROLLBACK");
      client.release();
    }
  }
  /** Resolves once some connection really waits for the holder. */
  async function waiter(pid: number) {
    for (let attempt = 0; attempt < 500; attempt++) {
      const { rows } = await pool.query("SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))", [pid]);
      if (rows.length) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error("nothing waits for the lock");
  }

  it("two microphones are added and there are only two", async () => {
    const { units, book, model } = await world(2);
    const events = bus.history().length;
    const booking = await book(2);
    expect(sorted(booking.resolvedUnitIds)).toEqual(sorted(units));
    expect((await stored(booking)).resolvedUnitIds).toEqual(booking.resolvedUnitIds);
    // Only a booking: nothing left the warehouse and nothing was announced.
    for (const id of units) {
      expect(await equipment.getUnit(id)).toMatchObject({ status: "in_stock", currentProjectId: null });
      expect((await equipment.getUnitJournal(id)).map(entry => entry.action)).toEqual(["created"]);
    }
    expect(await projects.listOperationUnitMarks(booking.projectId)).toEqual([]);
    expect((await projects.getProject(booking.projectId))?.operationStage).toBe("prep");
    expect(bus.history()).toHaveLength(events);
    // 10 March 10:00 to 12 March 10:00 is two rental days: 5 EUR × 2 units × 2 days.
    expect((await projects.getProject(booking.projectId))?.rentalDays).toBe(2);
    const invoice = await wiring.billing.projectInvoice(booking.projectId);
    expect(invoice.rentalLines).toEqual([expect.objectContaining({ refId: booking.id, qty: 2, unitEUR: 5, periods: 2, amountEUR: 20 })]);
    expect(invoice.invoiceEUR).toBe(20);
    expect(await equipment.getModel(model.id)).toMatchObject({ dailyPriceEUR: 5 });
  });

  it("leaves a choice, a shortage and an undated booking to a person", async () => {
    const three = await world(3);
    expect((await three.book(2)).resolvedUnitIds).toEqual([]);
    const one = await world(1);
    expect((await one.book(2)).resolvedUnitIds).toEqual([]);
    const undated = await world(1);
    expect((await undated.book(1, await undated.project(null, null))).resolvedUnitIds).toEqual([]);
  });

  it("counts only overlapping periods and projects that are not cancelled", async () => {
    const { units, unit, project, book } = await world(1);
    const first = await book(1);
    expect(first.resolvedUnitIds).toEqual(units);
    // The next one starts when the first ends, so the same unit is free again.
    expect((await book(1, await project(day(12), day(13)))).resolvedUnitIds).toEqual(units);
    const second = await unit();
    expect((await book(1, await project(day(11), day(12)))).resolvedUnitIds).toEqual([second]);
    expect((await book(1, await project(day(11), day(12)))).resolvedUnitIds).toEqual([]);
    const other = await world(1), dropped = await other.book(1);
    await projects.setStatus(dropped.projectId, "cancelled", actor);
    expect((await other.book(1)).resolvedUnitIds).toEqual(other.units);
  });

  it("does not take units another booking is still waiting for, also in the same project", async () => {
    const { units, project, book } = await world(3), id = await project();
    const waiting = await book(2, id);
    expect(waiting.resolvedUnitIds).toEqual([]);
    expect((await book(3)).resolvedUnitIds).toEqual([]);
    const spares = await world(2), same = await spares.project();
    await spares.book(1, same);
    expect((await spares.book(2, same, { isReserve: true })).resolvedUnitIds).toEqual([]);
    expect((await stored(waiting)).resolvedUnitIds).toEqual([]);
    expect(units).toHaveLength(3);
  });

  it("keeps what is assigned and adds only what is missing when the quantity is saved", async () => {
    const { units, book } = await world(3), [a, b, c] = units as [string, string, string];
    const booking = await book(1);
    await projects.resolveReservation(booking.id, [b], []);
    expect((await projects.updateReservation(booking.id, { qty: 2 })).resolvedUnitIds).toEqual([b]);
    const full = await projects.updateReservation(booking.id, { qty: 3 });
    expect(full.resolvedUnitIds[0]).toBe(b);
    expect(sorted(full.resolvedUnitIds)).toEqual(sorted([a, b, c]));
    await expect(projects.updateReservation(booking.id, { qty: 2 })).rejects.toThrow(/распределённого количества/);
    expect(await stored(booking)).toMatchObject({ qty: 3, resolvedUnitIds: full.resolvedUnitIds });
    // Another project that needs one more takes nothing from it.
    expect((await book(1)).resolvedUnitIds).toEqual([]);
    expect(sorted((await stored(booking)).resolvedUnitIds)).toEqual(sorted(units));
  });

  it("a unit taken off by hand never comes back by itself", async () => {
    const { units, book } = await world(2), [a, b] = units as [string, string];
    const booking = await book(2);
    expect(await automatic(booking.id)).toBe(true);
    expect((await projects.resolveReservation(booking.id, [], booking.resolvedUnitIds)).resolvedUnitIds).toEqual([]);
    expect(await automatic(booking.id)).toBe(false);
    await projects.updateReservation(booking.id, { qty: 2 });
    await projects.updateReservation(booking.id, { qty: 1 });
    await projects.updateReservation(booking.id, { qty: 2 });
    await projects.updateProject(booking.projectId, { startsAt: day(15), endsAt: day(16) });
    // After a restart: the migrations run again and the services are new.
    await runMigrations();
    const restarted = createModules(new EventBus()).projects.service;
    expect((await restarted.updateReservation(booking.id, { qty: 2 })).resolvedUnitIds).toEqual([]);
    // By hand it can be assigned as before, and stays manual.
    expect((await restarted.resolveReservation(booking.id, [a], [])).resolvedUnitIds).toEqual([a]);
    expect((await restarted.updateReservation(booking.id, { qty: 2 })).resolvedUnitIds).toEqual([a]);
    expect((await restarted.resolveReservation(booking.id, [a, b], [a])).resolvedUnitIds).toEqual([a, b]);
    expect(await automatic(booking.id)).toBe(false);

    const partly = await world(2), kept = await partly.book(2);
    await projects.resolveReservation(kept.id, [kept.resolvedUnitIds[0]!], kept.resolvedUnitIds);
    expect((await projects.updateReservation(kept.id, { qty: 2 })).resolvedUnitIds).toEqual([kept.resolvedUnitIds[0]]);
  });

  it("the older assign and unassign keep their rules; only a unit really taken off stops automatic assignment", async () => {
    const { units, unit, project, book } = await world(2), [a, b] = units as [string, string];
    const booking = await book(2), extra = await unit();
    await expect(projects.assignReservationUnits(booking.id, [extra])).rejects.toThrow("выбрано больше единиц, чем запланировано");
    expect((await projects.assignReservationUnits(booking.id, [a])).resolvedUnitIds).toEqual(booking.resolvedUnitIds);
    expect((await projects.unassignReservationUnits(booking.id, [extra])).resolvedUnitIds).toEqual(booking.resolvedUnitIds);
    expect(await automatic(booking.id)).toBe(true);
    // Units that were issued already are recorded even if another booking of the period has them.
    const other = await book(1, await project());
    expect(other.resolvedUnitIds).toEqual([extra]);
    await projects.unassignReservationUnits(other.id, [extra]);
    expect(await automatic(other.id)).toBe(false);
    expect((await projects.assignReservationUnits(other.id, [a])).resolvedUnitIds).toEqual([a]);
    expect((await projects.unassignReservationUnits(booking.id, [a])).resolvedUnitIds).toEqual([b]);
    expect((await projects.unassignReservationUnits(booking.id, [a])).resolvedUnitIds).toEqual([b]);
    expect(await automatic(booking.id)).toBe(false);
    expect((await projects.updateReservation(booking.id, { qty: 2 })).resolvedUnitIds).toEqual([b]);
  });

  it("refuses more units than booked, and a kept unit that went to repair, without changing anything", async () => {
    const { units, unit, book } = await world(2), booking = await book(2), extra = await unit();
    await expect(projects.resolveReservation(booking.id, [...units, extra], booking.resolvedUnitIds)).rejects.toThrow("выбрано больше единиц, чем запланировано");
    await equipment.changeStatus(units[0]!, "in_repair", actor);
    await expect(projects.resolveReservation(booking.id, units, booking.resolvedUnitIds)).rejects.toThrow(/сейчас недоступна/);
    expect((await stored(booking)).resolvedUnitIds).toEqual(booking.resolvedUnitIds);
    expect(await automatic(booking.id)).toBe(true);
    // Taking it off is a decision of its own.
    expect((await projects.resolveReservation(booking.id, [units[1]!, extra], booking.resolvedUnitIds)).resolvedUnitIds).toEqual([units[1], extra]);
    expect(await automatic(booking.id)).toBe(false);
  });

  it("does not touch older bookings, kits, copies and series, nor does a changed date or a read assign anything", async () => {
    const old = await world(1), oldProject = await old.project();
    // As the previous version of the server wrote it.
    const { rows } = await pool.query<{ id: string }>("INSERT INTO projects.reservations(project_id,model_id,qty,starts_at,ends_at) VALUES($1,$2,1,$3,$4) RETURNING id", [oldProject, old.model.id, day(10), day(12)]);
    expect(await automatic(rows[0]!.id)).toBe(false);
    expect((await projects.updateReservation(rows[0]!.id, { qty: 1 })).resolvedUnitIds).toEqual([]);

    const kits = await world(2), kitProject = await kits.project();
    const kit = await equipment.createKit({ name: `Kit ${randomUUID()}`, pricingMode: "sum_components", components: [{ modelId: kits.model.id, qty: 1, sortOrder: 0 }] });
    const booked = await projects.createKitReservation({ projectId: kitProject, kitId: kit.id, qty: 1 });
    await projects.updateKitReservation(booked.id, { qty: 2 });
    expect((await projects.listReservations(kitProject)).map(row => row.resolvedUnitIds)).toEqual([[]]);

    const copied = await world(1), source = await copied.book(1);
    const copy = await projects.duplicateProject(source.projectId, { name: "Copy", startsAt: day(20), endsAt: day(21) });
    const [row] = await projects.listReservations(copy.id);
    expect(row!.resolvedUnitIds).toEqual([]);
    expect(await automatic(row!.id)).toBe(false);

    const later = await world(1), undated = await later.book(1, await later.project(null, null));
    await projects.updateProject(undated.projectId, { startsAt: day(10), endsAt: day(12) });
    expect((await stored(undated)).resolvedUnitIds).toEqual([]);

    const repeated = await world(1), from = new Date(Date.now() + 86_400_000), to = new Date(from.getTime() + 3_600_000);
    const first = await repeated.book(1, await repeated.project(from.toISOString(), to.toISOString()));
    expect(first.resolvedUnitIds).toEqual(repeated.units);
    const series = await projects.createProjectSeries(first.projectId, { generateThrough: from.toISOString(), schedule: { frequency: "daily", interval: 7, weekdays: [], endMode: "count", until: null, occurrenceCount: 2, timeZone: "Europe/Belgrade" } });
    // Listing the projects creates the next one of the series.
    await projects.listProjects();
    const next = (await projects.listProjectSeriesOccurrences(series.id)).find(item => item.id !== first.projectId)!;
    expect((await projects.listReservations(next.id)).map(item => item.resolvedUnitIds)).toEqual([[]]);
    await projects.updateProjectSeries(series.id, { active: false });
  });

  it("leaves out counted and by-fact models, later stages and unclear or unavailable units", async () => {
    const byFact = await world(1, { reservationAssignmentMode: "operations" });
    expect((await byFact.book(1)).resolvedUnitIds).toEqual([]);
    const counted = await world(0, { trackingMode: "quantity" });
    await equipment.setModelStockTotal(counted.model.id, 1, counted.home.id);
    expect((await counted.book(1)).resolvedUnitIds).toEqual([]);
    const started = await world(1), pickup = await started.project();
    await projects.setOperationStage(pickup, "pickup", actor);
    expect((await started.book(1, pickup)).resolvedUnitIds).toEqual([]);

    for (const status of ["in_repair", "at_contractor", "lost"] as const) {
      const { units, book } = await world(2);
      await equipment.changeStatus(units[0]!, status, actor);
      expect((await book(1)).resolvedUnitIds, status).toEqual([units[1]]);
    }
    const archived = await world(2);
    await equipment.updateUnit(archived.units[0]!, { archived: true });
    expect((await archived.book(1)).resolvedUnitIds).toEqual([archived.units[1]]);
    const reserved = await world(1);
    await equipment.changeStatus(reserved.units[0]!, "reserved", actor);
    expect((await reserved.book(1)).resolvedUnitIds).toEqual([]);
  });

  it("uses a unit that is away only if its project booked it and ends before", async () => {
    const { units, project, book } = await world(1), now = await project(day(8), day(9));
    const booked = await book(1, now);
    await equipment.issueUnits({ projectId: now, unitIds: units, actorId: actor });
    expect((await book(1)).resolvedUnitIds).toEqual(units);
    expect(await equipment.getUnit(units[0]!)).toMatchObject({ status: "on_project", currentProjectId: now });
    expect((await stored(booked)).resolvedUnitIds).toEqual(units);
    const loose = await world(1);
    await equipment.issueUnits({ projectId: await loose.project(day(8), day(9)), unitIds: loose.units, actorId: actor });
    expect((await loose.book(1)).resolvedUnitIds).toEqual([]);
  });

  // The warehouse can issue a unit without naming a booking, and that is not refused when another project has it booked.
  it.each(["automatically", "by hand"])("a unit assigned %s and then issued to another project stays assigned, and the conflict stops the pickup", async how => {
    const { units, unit, project, book } = await world(1), [taken] = units as [string];
    const booking = await book(1);
    expect(booking.resolvedUnitIds).toEqual([taken]);
    if (how === "by hand") {
      await projects.resolveReservation(booking.id, [], [taken]);
      await projects.resolveReservation(booking.id, [taken], []);
    }
    const flag = await automatic(booking.id);
    expect(flag).toBe(how === "automatically");
    const other = await project();
    await projects.setOperationStage(other, "pickup", actor);
    const issue = await wiring.operations.service.create({ kind: "issue", projectId: other, unitIds: [taken] }, actor);
    await wiring.operations.service.post(issue.id, actor);

    const unchanged = async () => {
      expect((await stored(booking)).resolvedUnitIds).toEqual([taken]);
      expect(await automatic(booking.id)).toBe(flag);
      expect(await equipment.getUnit(taken)).toMatchObject({ status: "on_project", currentProjectId: other });
    };
    await unchanged();
    // Saving the booking again is told about the conflict; saving the quantity neither drops nor replaces the unit.
    await expect(projects.resolveReservation(booking.id, [taken], [taken])).rejects.toThrow(/уже забронирована/);
    await projects.updateReservation(booking.id, { qty: 1 });
    await unchanged();
    // The unit is not given to a third project, also not for later dates: nobody knows when it comes back.
    const later = await book(1, await project(day(20), day(21)));
    expect(later.resolvedUnitIds).toEqual([]);
    await projects.deleteReservation(later.id);
    // Another free unit does not replace it by itself.
    const free = await unit();
    await projects.updateReservation(booking.id, { qty: 1 });
    await unchanged();
    expect(await equipment.getUnit(free)).toMatchObject({ status: "in_stock", currentProjectId: null });

    // The pickup is refused and leaves nothing behind.
    await pool.query("UPDATE projects.projects SET operation_stage='pickup' WHERE id=$1", [booking.projectId]);
    const pick = () => projects.setOperationUnitMark({ projectId: booking.projectId, stage: "pickup", unitId: taken, status: "picked", actorId: actor });
    const journal = (await equipment.getUnitJournal(taken)).length;
    await expect(pick()).rejects.toThrow(/сначала оформите возврат с другого проекта/);
    expect(await projects.listOperationUnitMarks(booking.projectId)).toEqual([]);
    expect(await equipment.getUnitJournal(taken)).toHaveLength(journal);
    await expect(projects.setOperationStage(booking.projectId, "delivery", actor)).rejects.toThrow(/сначала отметьте приборы/);
    await unchanged();
    // Once it is returned, the booking that kept it can take it.
    await equipment.returnUnits({ projectId: other, returnedUnitIds: [taken], expectedUnitIds: [taken], actorId: actor });
    await pick();
    expect(await equipment.getUnit(taken)).toMatchObject({ status: "on_project", currentProjectId: booking.projectId });
    expect((await stored(booking)).resolvedUnitIds).toEqual([taken]);
  });

  it("does not choose between warehouses", async () => {
    const split = await world(1);
    await split.unit(split.far.id);
    expect((await split.book(2)).resolvedUnitIds).toEqual([]);
    expect((await split.book(1)).resolvedUnitIds).toEqual([]);
    const unknown = await world(1);
    await pool.query("UPDATE equipment.units SET warehouse_id=NULL WHERE id=$1", [unknown.units[0]]);
    expect((await unknown.book(1)).resolvedUnitIds).toEqual([]);
  });

  it("works for a booking from a plan too", async () => {
    const { units, unit, model, project } = await world(1), id = await project();
    const input = { projectId: id, modelId: model.id, startsAt: day(10), endsAt: day(12), reservationId: null, expectedTotal: 0, expectedQty: 0, add: 1 };
    const booking = await projects.addPlanBooking(input);
    expect(booking.resolvedUnitIds).toEqual(units);
    const second = await unit();
    expect((await projects.addPlanBooking({ ...input, reservationId: booking.id, expectedTotal: 1, expectedQty: 1 })).resolvedUnitIds).toEqual([...units, second]);
  });

  it("two bookings at once cannot get the same last unit", async () => {
    for (let round = 0; round < 5; round++) {
      const { units, project, book } = await world(1), ids = [await project(), await project()];
      const rows = await Promise.all(ids.map(id => book(1, id)));
      expect(rows.map(row => row.resolvedUnitIds.length).sort()).toEqual([0, 1]);
      expect(rows.flatMap(row => row.resolvedUnitIds)).toEqual(units);
    }
    // By hand at the same moment: one of them is told about the clash.
    const { units, unit, book } = await world(1);
    await unit();
    const one = await book(1), two = await book(1);
    const results = await Promise.allSettled([one, two].map(row => projects.resolveReservation(row.id, units, [])));
    expect(results.map(item => item.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("does not wait for a unit another operation holds: automatic leaves it to a person, by hand is refused", async () => {
    const { units, book } = await world(2), booking = await held("SELECT 1 FROM equipment.units WHERE id=$1 FOR UPDATE", [units[0]], () => book(2));
    expect(booking.resolvedUnitIds).toEqual([]);
    expect(await automatic(booking.id)).toBe(true);
    await held("SELECT 1 FROM equipment.units WHERE id=$1 FOR UPDATE", [units[0]], async () => {
      await expect(projects.resolveReservation(booking.id, units, [])).rejects.toMatchObject({ status: 409 });
    });
    expect((await stored(booking)).resolvedUnitIds).toEqual([]);
    // The next save finds them free.
    expect(sorted((await projects.updateReservation(booking.id, { qty: 2 })).resolvedUnitIds)).toEqual(sorted(units));
    const changed = await world(1);
    const row = await held("SELECT 1 FROM equipment.models WHERE id=$1 FOR UPDATE", [changed.model.id], () => changed.book(1));
    expect(row.resolvedUnitIds).toEqual([]);
  });

  it("waits for a change of the project and uses its result", async () => {
    const { units, project, book } = await world(1), id = await project();
    const moved = await held("UPDATE projects.projects SET starts_at=$2, ends_at=$3 WHERE id=$1", [id, day(15), day(16)], async holder => {
      const saving = book(1, id);
      saving.catch(() => undefined);
      await waiter(holder.pid);
      await holder.commit();
      return saving;
    });
    expect(moved).toMatchObject({ startsAt: day(15), endsAt: day(16), resolvedUnitIds: units });
    const other = await world(1), stopped = await other.project();
    const late = await held("UPDATE projects.projects SET status='cancelled' WHERE id=$1", [stopped], async holder => {
      const saving = other.book(1, stopped);
      saving.catch(() => undefined);
      await waiter(holder.pid);
      await holder.commit();
      return saving;
    });
    expect(late.resolvedUnitIds).toEqual([]);
  });

  /** Runs `start` while the holder has its locks, and lets the holder finish once `start` really waits for it. */
  async function afterHolder<T>(holder: { pid: number; commit(): Promise<void> }, start: () => Promise<T>): Promise<T> {
    const running = start();
    running.catch(() => undefined);
    await waiter(holder.pid);
    await holder.commit();
    return running;
  }
  const stage = async (id: string) => (await projects.getProject(id))?.operationStage;

  it("an assignment waits for a change of the stage and is not lost", async () => {
    const { units, book } = await world(1, { reservationAssignmentMode: "operations" }), booking = await book(1);
    const saved = await held("UPDATE projects.projects SET operation_stage='pickup' WHERE id=$1", [booking.projectId], holder => afterHolder(holder, () => projects.assignReservationUnits(booking.id, units)));
    expect(saved.resolvedUnitIds).toEqual(units);
    expect((await stored(booking)).resolvedUnitIds).toEqual(units);
    expect(await stage(booking.projectId)).toBe("pickup");
  });

  it("a change of the stage waits for an assignment and sees the new unit", async () => {
    const { units, book } = await world(2), booking = await book(1);
    expect(booking.resolvedUnitIds).toEqual([]);
    // The same locks and the same write as an assignment that has not finished yet.
    await held("SELECT 1 FROM projects.projects WHERE id=$1 FOR NO KEY UPDATE", [booking.projectId], async holder => {
      await holder.run("UPDATE projects.reservations SET resolved_unit_ids=$2::uuid[] WHERE id=$1", [booking.id, [units[0]]]);
      await expect(afterHolder(holder, () => projects.setOperationStage(booking.projectId, "pickup", actor))).rejects.toThrow(/сначала отметьте приборы/);
    });
    expect(await stage(booking.projectId)).toBe("prep");
    expect((await stored(booking)).resolvedUnitIds).toEqual([units[0]]);
  });

  it("nothing is assigned automatically when the stage changes at the same moment", async () => {
    const { project, book } = await world(1), id = await project();
    const booking = await held("UPDATE projects.projects SET operation_stage='pickup' WHERE id=$1", [id], holder => afterHolder(holder, () => book(1, id)));
    expect(booking.resolvedUnitIds).toEqual([]);
    expect(await automatic(booking.id)).toBe(true);
  });

  it("saving the units waits for a pickup of the same project and keeps them", async () => {
    const { units, book } = await world(1), booking = await book(1);
    await pool.query("UPDATE projects.projects SET operation_stage='pickup' WHERE id=$1", [booking.projectId]);
    const saved = await held("SELECT 1 FROM projects.projects WHERE id=$1 FOR UPDATE", [booking.projectId], async holder => {
      await holder.run("UPDATE equipment.units SET status='on_project', current_project_id=$2 WHERE id=$1", [units[0], booking.projectId]);
      return afterHolder(holder, () => projects.resolveReservation(booking.id, units, units));
    });
    expect(saved.resolvedUnitIds).toEqual(units);
    expect(await automatic(booking.id)).toBe(true);
    expect(await equipment.getUnit(units[0]!)).toMatchObject({ status: "on_project", currentProjectId: booking.projectId });
  });

  it("assignments and stage changes at once do not deadlock (smoke, the order is proved above)", async () => {
    for (let round = 0; round < 5; round++) {
      const { units, book } = await world(1, { reservationAssignmentMode: "operations" }), booking = await book(1);
      const results = await Promise.allSettled([projects.assignReservationUnits(booking.id, units), projects.setOperationStage(booking.projectId, "pickup", actor), projects.unassignReservationUnits(booking.id, [])]);
      expect(results[0]!.status).toBe("fulfilled");
      expect(results.flatMap(item => item.status === "rejected" ? [(item.reason as { code?: string }).code] : [])).not.toContain("40P01");
      expect((await stored(booking)).resolvedUnitIds).toEqual(units);
    }
  });

  /** A booking whose units are chosen in Operations, and an issue document for it. */
  async function issued(count: number, qty: number) {
    const made = await world(count, { reservationAssignmentMode: "operations" }), booking = await made.book(qty), operations = wiring.operations.service;
    const payload = (unitIds: string[]) => ({ kind: "issue" as const, projectId: booking.projectId, reservationId: booking.id, unitIds });
    const draft = await operations.create(payload([made.units[0]!]), actor);
    const actions = async (id: string, action: string) => (await equipment.getUnitJournal(id)).filter(entry => entry.action === action).length;
    return { ...made, booking, operations, payload, draft, actions, a: made.units[0]!, b: made.units[1]! };
  }

  it("posting, deleting and restoring an issue document moves the unit and the booking together", async () => {
    const { booking, operations, draft, actions, a, model } = await issued(1, 1);
    expect((await operations.post(draft.id, actor)).status).toBe("posted");
    expect((await stored(booking)).resolvedUnitIds).toEqual([a]);
    expect(await equipment.getUnit(a)).toMatchObject({ status: "on_project", currentProjectId: booking.projectId });
    expect(await automatic(booking.id)).toBe(true);

    const undone = async () => {
      expect((await stored(booking)).resolvedUnitIds).toEqual([]);
      expect(await equipment.getUnit(a)).toMatchObject({ status: "in_stock", currentProjectId: null });
      expect(await automatic(booking.id)).toBe(false);
    };
    expect((await operations.reverse(draft.id, actor)).status).toBe("reversed");
    await undone();
    const returned = await actions(a, "returned");
    await expect(operations.reverse(draft.id, actor)).rejects.toThrow(/only draft or posted/);
    await undone();
    expect(await actions(a, "returned")).toBe(returned);

    const again = await operations.restore(draft.id, actor);
    expect(again.status).toBe("draft");
    await undone();
    await operations.post(again.id, actor);
    expect((await stored(booking)).resolvedUnitIds).toEqual([a]);
    expect(await automatic(booking.id)).toBe(false);
    await operations.reverse(again.id, actor);
    // The model is assigned in advance from now on: what was taken off still does not come back by itself.
    await pool.query("UPDATE equipment.types SET reservation_assignment_mode='planning' WHERE id=$1", [model.typeId]);
    await projects.updateReservation(booking.id, { qty: 1 });
    await undone();
  });

  it("a new version of an issue document replaces the unit in the booking, or changes nothing", async () => {
    const roomy = await issued(2, 2), posted = await roomy.operations.post(roomy.draft.id, actor);
    const revised = await roomy.operations.revise(roomy.draft.id, roomy.payload([roomy.b]), actor, undefined, posted.version);
    expect(revised).toMatchObject({ status: "posted", version: posted.version + 1 });
    expect((await stored(roomy.booking)).resolvedUnitIds).toEqual([roomy.b]);
    expect(await equipment.getUnit(roomy.a)).toMatchObject({ status: "in_stock", currentProjectId: null });
    expect(await equipment.getUnit(roomy.b)).toMatchObject({ status: "on_project", currentProjectId: roomy.booking.projectId });
    expect(await automatic(roomy.booking.id)).toBe(false);

    // The new unit is added before the old one is taken off, so a full booking refuses.
    const full = await issued(2, 1), before = await full.operations.post(full.draft.id, actor);
    await expect(full.operations.revise(full.draft.id, full.payload([full.b]), actor, undefined, before.version)).rejects.toThrow("выбрано больше единиц, чем запланировано");
    expect((await stored(full.booking)).resolvedUnitIds).toEqual([full.a]);
    expect(await equipment.getUnit(full.b)).toMatchObject({ status: "in_stock", currentProjectId: null });
    expect(await full.operations.get(full.draft.id)).toMatchObject({ status: "posted", version: before.version });
    expect(await automatic(full.booking.id)).toBe(true);
  });

  // Issuing and booking are two transactions, before this change as well. These two tests describe a DEFECT, they do not
  // approve it: whoever makes the steps atomic should replace them with "nothing has changed".
  it("KNOWN DEFECT: an issue whose assignment fails leaves the unit issued, unbooked and the document a draft", async () => {
    const { booking, operations, draft, actions, a } = await issued(1, 1);
    vi.spyOn(projects, "assignReservationUnits").mockRejectedValueOnce(new Error("test: connection lost"));
    await expect(operations.post(draft.id, actor)).rejects.toThrow("connection lost");
    expect(await equipment.getUnit(a)).toMatchObject({ status: "on_project", currentProjectId: booking.projectId });
    expect((await stored(booking)).resolvedUnitIds).toEqual([]);
    expect((await operations.get(draft.id))?.status).toBe("draft");
    // The way out for a person: post the same document again.
    await operations.post(draft.id, actor);
    expect((await stored(booking)).resolvedUnitIds).toEqual([a]);
    expect(await actions(a, "issued")).toBe(1);
  });

  it("KNOWN DEFECT: deleting an issue whose unassignment fails leaves the returned unit booked and the document posted", async () => {
    const { booking, operations, draft, actions, a } = await issued(1, 1);
    await operations.post(draft.id, actor);
    vi.spyOn(projects, "unassignReservationUnits").mockRejectedValueOnce(new Error("test: connection lost"));
    await expect(operations.reverse(draft.id, actor)).rejects.toThrow("connection lost");
    expect(await equipment.getUnit(a)).toMatchObject({ status: "in_stock", currentProjectId: null });
    expect((await stored(booking)).resolvedUnitIds).toEqual([a]);
    expect((await operations.get(draft.id))?.status).toBe("posted");
    // Deleting again repairs the booking, but the journal says "returned" twice.
    await operations.reverse(draft.id, actor);
    expect((await stored(booking)).resolvedUnitIds).toEqual([]);
    expect(await automatic(booking.id)).toBe(false);
    expect(await actions(a, "returned")).toBe(2);
  });

  it("leaves nothing behind when the automatic assignment fails while saving", async () => {
    const { units, unit, project, book } = await world(1), id = await project();
    async function refusing(work: () => Promise<void>) {
      try {
        await pool.query("CREATE FUNCTION projects.test_refuse_allocation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test refusal'; END $$");
        await pool.query("CREATE TRIGGER test_refuse_allocation BEFORE UPDATE ON projects.reservations FOR EACH ROW WHEN (cardinality(NEW.resolved_unit_ids) > cardinality(OLD.resolved_unit_ids)) EXECUTE FUNCTION projects.test_refuse_allocation()");
        await work();
      } finally {
        await pool.query("DROP TRIGGER IF EXISTS test_refuse_allocation ON projects.reservations");
        await pool.query("DROP FUNCTION IF EXISTS projects.test_refuse_allocation()");
      }
    }
    const events = bus.history().length;
    await refusing(async () => { await expect(book(1, id)).rejects.toThrow("test refusal"); });
    expect(await projects.listReservations(id)).toEqual([]);
    expect(bus.history()).toHaveLength(events);
    expect(await equipment.getUnit(units[0]!)).toMatchObject({ status: "in_stock", currentProjectId: null });

    const booking = await book(1, id);
    expect(booking.resolvedUnitIds).toEqual(units);
    const second = await unit(), saved = bus.history().length;
    await refusing(async () => { await expect(projects.updateReservation(booking.id, { qty: 2 })).rejects.toThrow("test refusal"); });
    expect(await stored(booking)).toMatchObject({ qty: 1, resolvedUnitIds: units });
    expect(bus.history()).toHaveLength(saved);
    expect((await projects.updateReservation(booking.id, { qty: 2 })).resolvedUnitIds).toEqual([...units, second]);
  });

  it("the report before a project and the problems in Telegram say that an assigned unit was issued to another project", async () => {
    const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
    const { units, project, book } = await world(1), [taken] = units as [string], from = at(2), to = at(5);
    const booking = await book(1, await project(from, to)), other = await project(from, to);
    await projects.updateProject(other, { name: `Holder ${randomUUID().slice(0, 8)}` });
    const holderName = (await projects.getProject(other))!.name, tag = (await equipment.getUnit(taken))!.assetTag;
    const conflicts = async () => issuedElsewhere(booking.projectId, await projects.listReservations(booking.projectId), equipment, projects);
    expect(booking.resolvedUnitIds).toEqual([taken]);
    expect(await conflicts()).toEqual([]);

    // One made-up person gets the report, and Telegram is a mock that knows only its own address.
    const user = { id: randomUUID(), active: true, telegramId: "700001" } as unknown as People.UserDTO;
    vi.spyOn(wiring.people.service, "listWithPermission").mockImplementation(async permission => permission === "apex.projectProblems.notify" ? [user] : []);
    env.auth.telegramBotToken = "test-token";
    const sent: string[] = [], foreign: string[] = [];
    let polls = 0, finish!: () => void;
    const finished = new Promise<void>(resolve => { finish = resolve; });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const method = /^https:\/\/api\.telegram\.org\/bottest-token\/(\w+)$/.exec(String(url))?.[1];
      if (!method) { foreign.push(String(url)); throw new Error("network is off in this test"); }
      if (method === "getUpdates") {
        if (++polls > 1) { finish(); return new Promise<Response>(() => {}); }
        return Response.json({ ok: true, result: [{ update_id: 1, callback_query: { id: "a", data: `nav:project:problems:${booking.projectId}`, from: { id: 700001 } } }] });
      }
      if (method === "sendMessage") sent.push((JSON.parse(String(init?.body)) as { text: string }).text);
      return Response.json({ ok: true, result: { message_id: 10 } });
    });
    const inbox = async () => (await wiring.notifications.service.listForUser(user.id)).map(item => item.body);

    await projects.setOperationStage(other, "pickup", actor);
    const issue = await wiring.operations.service.create({ kind: "issue", projectId: other, unitIds: [taken] }, actor);
    await wiring.operations.service.post(issue.id, actor);
    // Issuing itself tells nobody more than before.
    expect(sent).toEqual([]);
    expect(await inbox()).toEqual([]);
    expect((await stored(booking)).resolvedUnitIds).toEqual([taken]);
    expect(await conflicts()).toMatchObject([{ reservationId: booking.id, assetTag: tag, holder: { id: other } }]);

    // The scheduled report. All units are assigned, so "Не распределено" is not there to warn anybody.
    const line = `Назначено, но выдано на другой проект: ${tag} — «${holderName}»`;
    const only = vi.spyOn(projects, "listProjects").mockResolvedValue([(await projects.getProject(booking.projectId))!]);
    vi.spyOn(wiring.appSettings.service, "getProjectProblemNotificationSettings").mockResolvedValue({ intervalsMinutes: [1440] });
    const timer = wiring.startProjectProblemScheduler();
    try { await vi.waitFor(() => expect(sent).toHaveLength(1), { timeout: 10_000 }); } finally { clearInterval(timer); }
    expect(sent[0]).toContain(line);
    expect(sent[0]).not.toContain("Не распределено");
    expect(await inbox()).toEqual([expect.stringContaining(line)]);
    only.mockRestore();

    // The same, asked for by a person.
    const people = {
      list: async () => [user], permissionsForUser: async () => ["apex.view", "projects.manage"], getTelegramInboxSettings: async () => ({ workUsername: null }),
      logTelegramDialogMessage: async () => undefined, markTelegramDialogMessageDeleted: async () => undefined,
    } as unknown as People.PeopleService;
    const stop = startTelegramBot({ people, appSettings: {} as AppSettings.AppSettingsService, projects, equipment });
    try { await finished; } finally { stop(); }
    expect(sent).toHaveLength(2);
    expect(sent[1]).toContain(line);
    expect(sent[1]).toContain("устранено 0 из 1 проверок");
    expect(sent[1]).not.toContain("✅");
    expect(foreign).toEqual([]);

    await wiring.operations.service.reverse(issue.id, actor);
    expect(await conflicts()).toEqual([]);
    expect((await stored(booking)).resolvedUnitIds).toEqual([taken]);
  });

  it("an earlier project is not reported as a conflict, one without dates is", async () => {
    const { units, project, book } = await world(1), early = await project(day(8), day(9)), booking = await book(1);
    await equipment.issueUnits({ projectId: early, unitIds: units, actorId: actor });
    const conflicts = async () => issuedElsewhere(booking.projectId, [await stored(booking)], equipment, projects);
    expect(await conflicts()).toEqual([]);
    await projects.updateProject(early, { startsAt: null, endsAt: null });
    expect(await conflicts()).toHaveLength(1);
  });

  it("refuses an outdated choice, also from an older client, and needs the booking right", async () => {
    const { units, unit, book } = await world(1), booking = await book(1), other = await unit();
    let permissions: Permission[] = ["projects.reservation.manage"];
    const app = Fastify();
    app.setErrorHandler((error, _request, reply) => reply.code((error as { status?: number }).status ?? 400).send({ message: (error as Error).message }));
    registerProjectsRoutes(app, { auth: async () => ({ userId: actor, permissions } as unknown as AuthContext) }, projects);
    const url = `/api/reservations/${booking.id}/resolve`, post = (payload: object) => app.inject({ method: "POST", url, payload });
    // The list was opened before the unit was assigned.
    for (const unitIds of [[], [other]]) expect((await post({ unitIds, expectedUnitIds: [] })).statusCode).toBe(409);
    expect((await stored(booking)).resolvedUnitIds).toEqual(units);
    expect(await automatic(booking.id)).toBe(true);
    permissions = ["projects.view"];
    expect((await post({ unitIds: [], expectedUnitIds: units })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/api/reservations", payload: { projectId: booking.projectId, modelId: booking.modelId, qty: 1 } })).statusCode).toBe(403);
    permissions = ["projects.reservation.manage"];
    // An older client sends no basis: it must not drop units it may never have seen, nor switch automatic assignment off.
    for (const unitIds of [[], [other]]) {
      const answer = await post({ unitIds });
      expect(answer.statusCode).toBe(409);
      expect(answer.json().message).toContain("обновите приложение");
    }
    expect((await stored(booking)).resolvedUnitIds).toEqual(units);
    expect(await automatic(booking.id)).toBe(true);
    // Saving the same units, or adding one, takes nothing away.
    expect((await post({ unitIds: units })).statusCode).toBe(200);
    await projects.updateReservation(booking.id, { qty: 2 });
    expect((await post({ unitIds: [...units, other] })).statusCode).toBe(200);
    expect(await automatic(booking.id)).toBe(true);
    expect((await post({ unitIds: [other], expectedUnitIds: [...units, other] })).statusCode).toBe(200);
    expect(await automatic(booking.id)).toBe(false);
    // Bookings assigned by hand work for older clients as before.
    expect((await post({ unitIds: units })).statusCode).toBe(200);
    expect((await post({ unitIds: [] })).statusCode).toBe(200);
    expect((await stored(booking)).resolvedUnitIds).toEqual([]);
    await app.close();
  });
});
