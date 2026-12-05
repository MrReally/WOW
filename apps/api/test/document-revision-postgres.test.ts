import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closePool } from "../src/core/db.js";
import { EventBus } from "../src/core/eventBus.js";
import { runMigrations } from "../src/core/migrate.js";
import { createModules } from "../src/registry.js";

const wiring = createModules(new EventBus());
beforeAll(async () => { await runMigrations(); });
afterAll(async () => { await closePool(); });

describe("new version of a posted document", () => {
  it("moves only the difference against the posted version", async () => {
    const suffix = randomUUID().slice(0, 8), actor = randomUUID();
    const type = await wiring.equipment.service.createType({ name: `Rev ${suffix}`, trackingMode: "serial" });
    const model = await wiring.equipment.service.createModel({ typeId: type.id, name: `Model ${suffix}`, unitCostEUR: 1, dailyPriceEUR: 1, initialUnits: { count: 3, assetTagPrefix: `RV-${suffix}` } });
    const [a, b, c] = (await wiring.equipment.service.listUnits({ modelId: model.id }));
    const client = await wiring.projects.service.createClient({ name: `Client ${suffix}` });
    const project = await wiring.projects.service.createProject({ name: `Project ${suffix}`, clientId: client.id });
    await wiring.projects.service.setOperationStage(project.id, "pickup", null);
    const draft = await wiring.operations.service.create({ kind: "issue", projectId: project.id, unitIds: [a!.id, b!.id] }, actor);
    const posted = await wiring.operations.service.post(draft.id, actor);
    expect(posted.status).toBe("posted");
    const journalLength = async (id: string) => (await wiring.equipment.service.getUnitJournal(id)).length;
    const before = { a: await journalLength(a!.id), b: await journalLength(b!.id), c: await journalLength(c!.id) };

    const revised = await wiring.operations.service.revise(draft.id, { kind: "issue", projectId: project.id, unitIds: [b!.id, c!.id], note: "заменили A на C" }, actor, undefined, posted.version);
    expect(revised.version).toBe(posted.version + 1);
    expect(revised.status).toBe("posted");
    expect((await wiring.equipment.service.getUnit(a!.id))?.currentProjectId ?? null).toBeNull();
    expect((await wiring.equipment.service.getUnit(c!.id))?.currentProjectId).toBe(project.id);
    expect(await journalLength(b!.id)).toBe(before.b); // B was in both versions: untouched
    expect(await journalLength(a!.id)).toBeGreaterThan(before.a);
    expect(await journalLength(c!.id)).toBeGreaterThan(before.c);
    expect((await wiring.operations.service.history(draft.id)).map(item => item.action)).toContain("edited");

    await expect(wiring.operations.service.revise(draft.id, { kind: "issue", projectId: project.id, unitIds: [b!.id] }, actor, undefined, posted.version)).rejects.toThrow(/изменили/);
    await expect(wiring.operations.service.revise(draft.id, { kind: "issue", projectId: randomUUID(), unitIds: [b!.id] }, actor, undefined, revised.version)).rejects.toThrow();
    const stillDraft = await wiring.operations.service.create({ kind: "issue", projectId: project.id, unitIds: [a!.id] }, actor);
    await expect(wiring.operations.service.revise(stillDraft.id, { kind: "issue", projectId: project.id, unitIds: [] }, actor)).rejects.toThrow(/проведённого/);
  });
});
