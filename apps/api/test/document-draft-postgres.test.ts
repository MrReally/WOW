import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closePool, pool } from "../src/core/db.js";
import { EventBus } from "../src/core/eventBus.js";
import { runMigrations } from "../src/core/migrate.js";
import { createModules } from "../src/registry.js";

const wiring = createModules(new EventBus());
beforeAll(async () => { await runMigrations(); });
afterAll(async () => { await closePool(); });

describe("draft document deletion and recovery", () => {
  it("creates a new draft without any equipment movements", async () => {
    const suffix = randomUUID().slice(0, 8), actor = randomUUID();
    const type = await wiring.equipment.service.createType({ name: `Draft ${suffix}`, trackingMode: "serial" });
    const model = await wiring.equipment.service.createModel({ typeId: type.id, name: `Model ${suffix}`, unitCostEUR: 1, dailyPriceEUR: 1, initialUnits: { count: 1, assetTagPrefix: `DR-${suffix}` } });
    const unit = (await wiring.equipment.service.listUnits({ modelId: model.id }))[0]!;
    const client = await wiring.projects.service.createClient({ name: `Client ${suffix}` });
    const project = await wiring.projects.service.createProject({ name: `Project ${suffix}`, clientId: client.id });
    const before = await wiring.equipment.service.getUnitJournal(unit.id);
    const draft = await wiring.operations.service.create({ kind: "issue", projectId: project.id, unitIds: [unit.id] }, actor);
    const deleted = await wiring.operations.service.reverse(draft.id, actor);
    expect(deleted.status).toBe("reversed");
    expect((await wiring.operations.service.listForBackoffice(false)).items.some(item => item.id === draft.id)).toBe(false);
    const withDeleted = await wiring.operations.service.listForBackoffice(true);
    expect(withDeleted.items.some(item => item.id === draft.id)).toBe(true);
    expect(withDeleted.deletedCount).toBeGreaterThanOrEqual(1);
    const restored = await wiring.operations.service.restore(draft.id, actor);
    expect(restored.status).toBe("draft");
    expect(restored.id).not.toBe(draft.id);
    expect(restored.payload).toEqual(draft.payload);
    expect(await wiring.equipment.service.getUnitJournal(unit.id)).toEqual(before);
    expect((await wiring.operations.service.history(draft.id)).map(revision => revision.action)).toContain("reversed");
    expect((await wiring.operations.service.history(restored.id)).map(revision => revision.action)).toContain("created");
    await pool.query("UPDATE operations.documents SET status='posted' WHERE id=$1", [restored.id]);
    await expect(wiring.operations.service.deleteDraft(restored.id, actor)).rejects.toThrow();
    expect((await wiring.operations.service.get(restored.id))?.status).toBe("posted");
    expect(await wiring.equipment.service.getUnitJournal(unit.id)).toEqual(before);
  });
});

