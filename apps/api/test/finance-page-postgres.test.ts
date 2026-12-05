import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closePool, pool } from "../src/core/db.js";
import { EventBus } from "../src/core/eventBus.js";
import { runMigrations } from "../src/core/migrate.js";
import { createModules } from "../src/registry.js";

const wiring = createModules(new EventBus());
beforeAll(async () => { await runMigrations(); });
afterAll(async () => { await closePool(); });

describe("finance page cursor", () => {
  it("does not skip transactions with microsecond timestamps and filters deleted", async () => {
    const account = randomUUID(), ids = [randomUUID(), randomUUID(), randomUUID()];
    await pool.query("INSERT INTO finance.accounts(id,name,currency) VALUES($1,$2,'EUR')", [account, `Test ${account}`]);
    for (let i = 0; i < ids.length; i++) await pool.query("INSERT INTO finance.transactions(id,account_id,kind,category,amount,currency,fx_rate_to_eur,amount_eur,note,created_at,voided_at) VALUES($1,$2,'income','other',1,'EUR',1,1,$3,$4,$5)", [ids[i], account, `test-${i}`, `2026-06-12T10:00:00.000${i + 1}Z`, i === 2 ? "2026-06-13T00:00:00Z" : null]);
    const first = await wiring.finance.service.listTransactionsPage({ accountId: account, limit: 1 });
    expect(first.total).toBe(2);
    expect(first.deletedCount).toBe(1);
    expect(first.items[0]!.id).toBe(ids[1]);
    expect(first.nextCursor).toBe(ids[1]);
    const second = await wiring.finance.service.listTransactionsPage({ accountId: account, limit: 1, cursor: first.nextCursor! });
    expect(second.items.map(item => item.id)).toEqual([ids[0]]);
    expect(second.nextCursor).toBeNull();
    expect((await wiring.finance.service.listTransactionsPage({ accountId: account, limit: 10, includeVoided: true })).total).toBe(3);
    expect((await wiring.finance.service.listTransactionsPage({ accountId: account, limit: 10, q: "test-0" })).items.map(item => item.id)).toEqual([ids[0]]);
  });
});

describe("estimate day and zone data", () => {
  it("preserves new fields on legacy replacement and copying, while allowing explicit clearing", async () => {
    const projectId = randomUUID(), copyId = randomUUID();
    const line = { section: "Light", name: "Fixture", qty: 1, priceEUR: 10, costEUR: 2 };
    const [created] = await wiring.finance.service.replaceProjectEstimateLines(projectId, [{ ...line, zone: "Stage", dayKeys: ["2026-06-12"], isShared: true }]);
    expect(created).toMatchObject({ zone: "Stage", dayKeys: ["2026-06-12"], isShared: true });
    const [legacySaved] = await wiring.finance.service.replaceProjectEstimateLines(projectId, [{ ...line, id: created!.id }]);
    expect(legacySaved).toMatchObject({ zone: "Stage", dayKeys: ["2026-06-12"], isShared: true });
    const [copied] = await wiring.finance.service.copyProjectEstimateLines(projectId, copyId);
    expect(copied).toMatchObject({ zone: "Stage", dayKeys: ["2026-06-12"], isShared: true });
    const updated = await wiring.finance.service.updateProjectEstimateLineSchedule(projectId, created!.id, { zone: "Hall" });
    expect(updated).toMatchObject({ zone: "Hall", dayKeys: ["2026-06-12"], isShared: true });
    await expect(wiring.finance.service.updateProjectEstimateLineSchedule(copyId, created!.id, { zone: "Wrong project" })).rejects.toThrow();
    const [cleared] = await wiring.finance.service.replaceProjectEstimateLines(projectId, [{ ...line, id: created!.id, zone: null, dayKeys: null, isShared: false }]);
    expect(cleared).toMatchObject({ zone: null, dayKeys: null, isShared: false });
  });

  it("rejects a replacement edited from a stale snapshot instead of dropping a parallel change", async () => {
    const projectId = randomUUID();
    const line = { section: "Light", name: "Fixture", qty: 1, priceEUR: 10, costEUR: 2 };
    const [created] = await wiring.finance.service.replaceProjectEstimateLines(projectId, [line]);
    const snapshot = [{ id: created!.id, updatedAt: created!.updatedAt }];
    // Someone else moves the line to another zone after the editor loaded.
    await new Promise(resolve => setTimeout(resolve, 5));
    await wiring.finance.service.updateProjectEstimateLineSchedule(projectId, created!.id, { zone: "Hall" });
    await expect(wiring.finance.service.replaceProjectEstimateLines(projectId, [{ ...line, id: created!.id, qty: 5 }], undefined, snapshot)).rejects.toThrow(/изменена другим/);
    expect((await wiring.finance.service.listProjectEstimateLines(projectId))[0]).toMatchObject({ qty: 1, zone: "Hall" });
    const fresh = (await wiring.finance.service.listProjectEstimateLines(projectId)).map(item => ({ id: item.id, updatedAt: item.updatedAt }));
    const [saved] = await wiring.finance.service.replaceProjectEstimateLines(projectId, [{ ...line, id: created!.id, qty: 5 }], undefined, fresh);
    expect(saved).toMatchObject({ qty: 5, zone: "Hall" });
    await expect(wiring.finance.service.replaceProjectEstimateLines(projectId, [], undefined, [])).rejects.toThrow(/изменена другим/);
  });
});
