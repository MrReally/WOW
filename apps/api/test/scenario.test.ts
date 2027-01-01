import * as telegram from "../src/core/telegram.js";
import { randomUUID } from "node:crypto";
import { createProjectsService } from "../src/modules/projects/service.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { runMigrations } from "../src/core/migrate.js";
import { pool, closePool } from "../src/core/db.js";
import { EventBus, type DomainEvent } from "../src/core/eventBus.js";
import { createModules } from "../src/registry.js";
import type { Projects } from "@sever/contracts";

// Scenario #7 from the architecture addendum:
//   warehouse prepares -> tech confirms pickup -> journal -> partial return
//   -> некомплект Problem (not a block) -> Apex shows it.
//
// This doubles as a contract test: it exercises modules only through their
// public services + the event bus, never their internals.

const bus = new EventBus();
const events: DomainEvent[] = [];
const wiring = createModules(bus);
let techRoleId = "";

/** Create a tech user with the default role (people API needs a roleId now). */
async function makeTech(name: string) {
  const created = await wiring.people.service.create({
    displayName: name,
    roleId: techRoleId,
    telegramId: `tg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  });
  return created.user;
}

beforeAll(async () => {
  await runMigrations();
  await wiring.people.service.ensureDefaultRoles();
  techRoleId = (await wiring.people.service.getRoleByName("Монтажник"))!.id;
  bus.on("equipment.unit.issued", (e) => void events.push(e));
  bus.on("equipment.unit.returned", (e) => void events.push(e));
  bus.on("equipment.return.incomplete", (e) => void events.push(e));
});

afterAll(async () => {
  await closePool();
});

describe("Tech pickup/return → некомплект", () => {
  it("previews and atomically bulk-marks only the current delivery stage", async () => {
    const suffix = randomUUID().slice(0, 8);
    const client = await wiring.projects.service.createClient({ name: `Bulk client ${suffix}` });
    const project = await wiring.projects.service.createProject({ name: `Bulk project ${suffix}`, clientId: client.id, startsAt: "2031-01-10T10:00:00Z", endsAt: "2031-01-11T10:00:00Z" });
    const type = await wiring.equipment.service.createType({ name: `Bulk type ${suffix}`, trackingMode: "serial" });
    const model = await wiring.equipment.service.createModel({ typeId: type.id, name: `Bulk model ${suffix}`, unitCostEUR: 10, dailyPriceEUR: 1, initialUnits: { count: 2, assetTagPrefix: `BULK-${suffix}` } });
    const units = await wiring.equipment.service.listUnits({ modelId: model.id });
    const reservation = await wiring.projects.service.createReservation({ projectId: project.id, modelId: model.id, qty: 2 });
    await wiring.projects.service.resolveReservation(reservation.id, units.map(unit => unit.id));
    await wiring.equipment.service.issueUnits({ projectId: project.id, unitIds: units.map(unit => unit.id), actorId: randomUUID() });
    await pool.query(`UPDATE projects.projects SET operation_stage='pickup' WHERE id=$1`, [project.id]);
    for (const unit of units) await wiring.projects.service.setOperationUnitMark({ projectId: project.id, stage: "pickup", unitId: unit.id, status: "picked", actorId: randomUUID() });
    await wiring.projects.service.setOperationStage(project.id, "delivery", randomUUID());

    const input = { projectId: project.id, stage: "delivery" as const, status: "delivered" as const, unitIds: units.map(unit => unit.id), confirm: false };
    const preview = await wiring.projects.service.bulkOperationUnitMark(input);
    expect(preview).toMatchObject({ preview: true, requested: 2, marked: 2, skipped: [] });
    expect((await wiring.projects.service.listOperationUnitMarks(project.id)).filter(mark => mark.stage === "delivery")).toEqual([]);
    expect((await wiring.projects.service.listOperationUnitMarks(project.id)).filter(mark => mark.stage === "pickup" && mark.status === "picked")).toHaveLength(2);
    await expect(wiring.projects.service.bulkOperationUnitMark({ ...input, confirm: true, previewCandidateUnitIds: preview.candidateUnitIds, expectedCandidateUnitIds: preview.candidateUnitIds })).resolves.toMatchObject({ preview: false, marked: 2 });
    expect((await wiring.projects.service.listOperationUnitMarks(project.id)).filter(mark => mark.status === "delivered")).toHaveLength(2);
    await expect(wiring.projects.service.bulkOperationUnitMark({ ...input, confirm: false })).resolves.toMatchObject({ marked: 0, skipped: expect.arrayContaining([expect.objectContaining({ reason: expect.stringContaining("уже отмечен") })]) });
    await expect(wiring.projects.service.bulkOperationUnitMark({ ...input, status: "lost" as Projects.OperationUnitMarkStatus })).rejects.toThrow(/массово разрешены/);
    await expect(wiring.projects.service.bulkOperationUnitMark({ ...input, stage: "mount", status: "mounted" })).rejects.toThrow(/текущем этапе/);
  });

  it("rejects bulk delivery before pickup and rejects a stale candidate snapshot", async () => {
    const suffix = randomUUID().slice(0, 8);
    const client = await wiring.projects.service.createClient({ name: `Bulk guard client ${suffix}` });
    const project = await wiring.projects.service.createProject({ name: `Bulk guard project ${suffix}`, clientId: client.id, startsAt: "2031-02-10T10:00:00Z", endsAt: "2031-02-11T10:00:00Z" });
    const type = await wiring.equipment.service.createType({ name: `Bulk guard type ${suffix}`, trackingMode: "serial" });
    const model = await wiring.equipment.service.createModel({ typeId: type.id, name: `Bulk guard model ${suffix}`, unitCostEUR: 10, dailyPriceEUR: 1, initialUnits: { count: 1, assetTagPrefix: `BULK-GUARD-${suffix}` } });
    const unit = (await wiring.equipment.service.listUnits({ modelId: model.id }))[0]!;
    const reservation = await wiring.projects.service.createReservation({ projectId: project.id, modelId: model.id, qty: 1 });
    await wiring.projects.service.resolveReservation(reservation.id, [unit.id]);
    await wiring.equipment.service.issueUnits({ projectId: project.id, unitIds: [unit.id], actorId: randomUUID() });
    await pool.query(`UPDATE projects.projects SET operation_stage='delivery' WHERE id=$1`, [project.id]);
    const input = { projectId: project.id, stage: "delivery" as const, status: "delivered" as const, unitIds: [unit.id], confirm: false };
    const beforePickup = await wiring.projects.service.bulkOperationUnitMark(input);
    expect(beforePickup).toMatchObject({ marked: 0, skipped: [{ reason: "нет отметки «забрано» на этапе «Забор»" }] });
    await wiring.projects.service.setOperationUnitMark({ projectId: project.id, stage: "pickup", unitId: unit.id, status: "picked", actorId: randomUUID() });
    const preview = await wiring.projects.service.bulkOperationUnitMark(input);
    expect(preview.candidateUnitIds).toEqual([unit.id]);
    await wiring.projects.service.setOperationUnitMark({ projectId: project.id, stage: "delivery", unitId: unit.id, status: "delivered", actorId: randomUUID() });
    await expect(wiring.projects.service.bulkOperationUnitMark({ ...input, confirm: true, previewCandidateUnitIds: preview.candidateUnitIds, expectedCandidateUnitIds: preview.candidateUnitIds })).rejects.toThrow(/состав приборов изменился/);
  });

  it("creates numbered serial units together with a model atomically", async () => {
    const suffix = randomUUID().slice(0, 8).toUpperCase();
    const prefix = `BATCH-${suffix}`;
    const type = await wiring.equipment.service.createType({ name: `Batch type ${suffix}`, trackingMode: "serial" });
    const model = await wiring.equipment.service.createModel({
      typeId: type.id,
      name: `Batch model ${suffix}`,
      unitCostEUR: 100,
      dailyPriceEUR: 10,
      initialUnits: { count: 3, assetTagPrefix: prefix },
    });

    const units = await wiring.equipment.service.listUnits({ modelId: model.id });
    expect(units.map((unit) => unit.assetTag)).toEqual([`${prefix}-001`, `${prefix}-002`, `${prefix}-003`]);
    await expect(Promise.all(units.map((unit) => wiring.equipment.service.getUnitJournal(unit.id)))).resolves.toEqual(
      units.map(() => [expect.objectContaining({ action: "created", toStatus: "in_stock" })])
    );

    const failedName = `Conflicting batch ${suffix}`;
    await expect(wiring.equipment.service.createModel({
      typeId: type.id,
      name: failedName,
      unitCostEUR: 100,
      dailyPriceEUR: 10,
      initialUnits: { count: 1, assetTagPrefix: prefix },
    })).rejects.toThrow(`инвентарный номер уже используется: ${prefix}-001`);
    expect((await wiring.equipment.service.listModels(type.id)).some((candidate) => candidate.name === failedName)).toBe(false);
  });

  it("keeps the stable Telegram chat link when an admin edits the username", async () => {
    const username = `nathy_${Date.now()}`;
    const chatId = String(Date.now());
    const renamedUsername = `${username}_new`;
    const legacyUsername = `${username}_final`;
    const created = await wiring.people.service.create({
      displayName: "Nathy",
      roleId: techRoleId,
      telegramUsername: `@${username}`,
    });
    const linked = await wiring.people.service.resolveTelegramUser(chatId, "Nathy", username.toUpperCase());
    expect(linked?.user.id).toBe(created.user.id);
    expect(linked?.user.telegramId).toBe(chatId);
    expect(linked?.user.telegramUsername).toBe(username);

    const renamed = await wiring.people.service.update(created.user.id, { telegramUsername: `@${renamedUsername.toUpperCase()}` });
    expect(renamed.telegramId).toBe(chatId);
    expect(renamed.telegramUsername).toBe(renamedUsername);
    const legacyClientEdit = await wiring.people.service.update(created.user.id, { telegramId: `@${legacyUsername.toUpperCase()}` });
    expect(legacyClientEdit.telegramId).toBe(chatId);
    expect(legacyClientEdit.telegramUsername).toBe(legacyUsername);
  });

  it("releases a Telegram identity from an archived card for reassignment", async () => {
    const username = `reassign_${Date.now()}`;
    const chatId = String(Date.now() + 1);
    const oldCard = await wiring.people.service.create({
      displayName: "Wrong card",
      roleId: techRoleId,
      telegramUsername: username,
    });
    await wiring.people.service.resolveTelegramUser(chatId, "Crew member", username);
    await wiring.people.service.archive(oldCard.user.id);

    const detached = await wiring.people.service.unlinkTelegram(oldCard.user.id);
    expect(detached.telegramId).toBeNull();
    expect(detached.telegramUsername).toBeNull();

    const currentCard = await wiring.people.service.create({
      displayName: "Current card",
      roleId: techRoleId,
      telegramUsername: username,
    });
    const linked = await wiring.people.service.resolveTelegramUser(chatId, "Crew member", username);
    expect(linked?.user.id).toBe(currentCard.user.id);
    expect(linked?.user.telegramId).toBe(chatId);
  });

  it("duplicates a project as an editable plan without people, unit allocations or confirmations", async () => {
    const { projects, equipment, finance, plans } = wiring;
    const client = await projects.service.createClient({ name: `Copy client ${Date.now()}` });
    const start = new Date("2026-08-10T10:00:00.000Z").toISOString();
    const end = new Date("2026-08-11T10:00:00.000Z").toISOString();
    const source = await projects.service.createProject({ name: "Source", clientId: client.id, startsAt: start, endsAt: end });
    const role = await projects.service.createProjectRole({ projectId: source.id, title: "Световик", requiredCount: 2, rateEUR: 180 });
    const person = await makeTech("Copy Person");
    await projects.service.addAssignment({ projectId: source.id, roleId: role.id, userId: person.id });
    const type = await equipment.service.createType({ name: `Copy type ${Date.now()}`, trackingMode: "serial" });
    const model = await equipment.service.createModel({ typeId: type.id, name: "Copy model", unitCostEUR: 100, dailyPriceEUR: 10 });
    const unit = await equipment.service.createUnit({ modelId: model.id, assetTag: `COPY-${Date.now()}` });
    const reservation = await projects.service.createReservation({ projectId: source.id, modelId: model.id, qty: 1, startsAt: start, endsAt: end });
    await projects.service.resolveReservation(reservation.id, [unit.id]);
    await projects.service.addTiming({ projectId: source.id, title: "Монтаж", startsAt: new Date("2026-08-10T08:00:00.000Z").toISOString(), endsAt: new Date("2026-08-10T09:00:00.000Z").toISOString(), assigneeIds: [person.id], roleIds: [role.id] });
    const contractor = await equipment.service.createContractor({ name: `Copy contractor ${Date.now()}` });
    const contractorItem = await projects.service.addContractorItem({ projectId: source.id, contractorId: contractor.id, name: "Пульт", qty: 1, priceEUR: 200, costEUR: 120 });
    await projects.service.updateContractorItem(contractorItem.id, { booked: true });
    await finance.service.replaceProjectEstimateLines(source.id, [{ source: "equipment", sourceRefId: reservation.id, section: "Свет", name: "Комплект", qty: 1, priceEUR: 500, costEUR: 220 }]);
    const plan = await plans.service.createPlan({ projectId: source.id, name: "Сцена" });
    await plans.service.addElement({ planId: plan.id, layer: "light", kind: "fixture", label: "MH", x: 20, y: 20, modelId: model.id, unitId: unit.id });

    const newStart = new Date("2026-09-01T10:00:00.000Z").toISOString();
    const copy = await projects.service.duplicateProject(source.id, { name: "Copy", startsAt: newStart, endsAt: new Date("2026-09-02T10:00:00.000Z").toISOString() });
    expect(copy.status).toBe("draft");
    expect(await projects.service.listAssignments(copy.id)).toEqual([]);
    const copiedRoles = await projects.service.listProjectRoles(copy.id);
    expect(copiedRoles).toEqual([expect.objectContaining({ title: "Световик", requiredCount: 2, rateEUR: 180 })]);
    const copiedReservations = await projects.service.listReservations(copy.id);
    expect(copiedReservations).toEqual([expect.objectContaining({ modelId: model.id, resolvedUnitIds: [], startsAt: newStart })]);
    expect(await projects.service.listTimings(copy.id)).toEqual([expect.objectContaining({ title: "Монтаж", startsAt: new Date("2026-09-01T08:00:00.000Z").toISOString(), assigneeIds: [], roleIds: [copiedRoles[0]!.id] })]);
    expect(await projects.service.listContractorItems(copy.id)).toEqual([expect.objectContaining({ name: "Пульт", booked: false, returnedAt: null, paidAt: null })]);
    expect(await finance.service.listProjectEstimateLines(copy.id)).toEqual([expect.objectContaining({ name: "Комплект", priceEUR: 500, costEUR: 220, sourceRefId: copiedReservations[0]!.id })]);
    expect(await plans.service.getCurrentPlan(copy.id)).toEqual(expect.objectContaining({ elements: [expect.objectContaining({ modelId: model.id, unitId: null })] }));
  });

  it("issues units, journals movement, raises a Problem on partial return", async () => {
    const { equipment, projects } = wiring;

    const tech = await makeTech("Test Tech");

    const type = await equipment.service.createType({ name: `T-${Date.now()}`, trackingMode: "serial" });
    const model = await equipment.service.createModel({
      typeId: type.id,
      name: "Test Fixture",
      unitCostEUR: 1000,
      dailyPriceEUR: 50,
    });
    const u1 = await equipment.service.createUnit({ modelId: model.id, assetTag: `A-${Date.now()}-1` });
    const u2 = await equipment.service.createUnit({ modelId: model.id, assetTag: `A-${Date.now()}-2` });

    const client = await projects.service.createClient({ name: "Test Client" });
    const project = await projects.service.createProject({
      name: "Test Project",
      clientId: client.id,
      startsAt: new Date().toISOString(),
      endsAt: new Date(Date.now() + 86_400_000).toISOString(),
    });

    // Tech confirms pickup of both units.
    const issued = await equipment.service.issueUnits({
      projectId: project.id,
      unitIds: [u1.id, u2.id],
      actorId: tech.id,
    });
    expect(issued.every((u) => u.status === "on_project")).toBe(true);
    expect(await equipment.service.countUnitsOnProject(project.id)).toBe(2);

    // Journal recorded the issue with actor + project.
    const journal1 = await equipment.service.getUnitJournal(u1.id);
    expect(journal1.map((e) => e.action)).toContain("issued");
    expect(journal1.find((e) => e.action === "issued")?.actorId).toBe(tech.id);

    // Partial return: only u1 comes back, u2 is missing.
    const result = await equipment.service.returnUnits({
      projectId: project.id,
      returnedUnitIds: [u1.id],
      expectedUnitIds: [u1.id, u2.id],
      actorId: tech.id,
    });
    expect(result.returned).toEqual([u1.id]);
    expect(result.missing).toEqual([u2.id]);
    expect(result.problemId).not.toBeNull();

    // Returned unit is back in stock; missing unit was NOT blocked from staying out.
    expect((await equipment.service.getUnit(u1.id))?.status).toBe("in_stock");
    expect((await equipment.service.getUnit(u2.id))?.status).toBe("on_project");

    // A Problem is visible to Apex.
    const problems = await equipment.service.listProblems();
    expect(problems.some((p) => p.kind === "incomplete_return")).toBe(true);

    // Events fired across the bus.
    expect(events.some((e) => e.type === "equipment.unit.issued")).toBe(true);
    expect(events.some((e) => e.type === "equipment.return.incomplete")).toBe(true);
  });

  it("clears an incomplete-return problem after the remaining unit is returned", async () => {
    const { equipment, projects, apex } = wiring;
    const tech = await makeTech("Late return");
    const type = await equipment.service.createType({ name: `Late-return-${Date.now()}`, trackingMode: "serial" });
    const model = await equipment.service.createModel({ typeId: type.id, name: "LED bar", unitCostEUR: 100, dailyPriceEUR: 10 });
    const first = await equipment.service.createUnit({ modelId: model.id, assetTag: `LED-${Date.now()}-1` });
    const second = await equipment.service.createUnit({ modelId: model.id, assetTag: `LED-${Date.now()}-2` });
    const client = await projects.service.createClient({ name: `Late-return client ${Date.now()}` });
    const project = await projects.service.createProject({ name: "Late LED bar return", clientId: client.id });

    await equipment.service.issueUnits({ projectId: project.id, unitIds: [first.id, second.id], actorId: tech.id });
    await equipment.service.returnUnits({
      projectId: project.id,
      returnedUnitIds: [first.id],
      expectedUnitIds: [first.id, second.id],
      actorId: tech.id,
    });
    expect((await equipment.service.listProblems()).some((problem) => problem.kind === "incomplete_return" && problem.refs.projectId === project.id)).toBe(true);

    await equipment.service.returnUnits({
      projectId: project.id,
      returnedUnitIds: [second.id],
      expectedUnitIds: [second.id],
      actorId: tech.id,
    });

    expect((await equipment.service.getUnit(second.id))?.status).toBe("in_stock");
    expect((await equipment.service.listProblems()).some((problem) => problem.kind === "incomplete_return" && problem.refs.projectId === project.id)).toBe(false);
    expect((await apex.dashboard()).problems.some((problem) => problem.kind === "incomplete_return" && problem.refs.projectId === project.id)).toBe(false);
  });

  it("freezes FX snapshot on transactions and never recalculates", async () => {
    const { finance } = wiring;
    await finance.service.setFxRate("RSD", 0.0085);
    const account = await finance.service.createAccount({ name: `RSD-${Date.now()}`, currency: "RSD" });

    const tx = await finance.service.createTransaction({
      accountId: account.id,
      kind: "income",
      category: "prepayment",
      amount: 10000,
      currency: "RSD",
    });
    expect(tx.fxRateToEUR).toBe(0.0085);
    expect(tx.amountEUR).toBe(85);

    // Change the rate afterwards — the old transaction must keep its snapshot.
    await finance.service.setFxRate("RSD", 0.02);
    const again = (await finance.service.listTransactions()).find((t) => t.id === tx.id)!;
    expect(again.amountEUR).toBe(85);
  });

  it("adjusts an account to a target balance with one audited transaction", async () => {
    const service = wiring.finance.service;
    const actor = await makeTech("Balance Adjuster");
    const account = await service.createAccount({ name: `Adjustment ${Date.now()}`, currency: "EUR" });
    await service.createTransaction({ accountId: account.id, kind: "income", category: "prepayment", amount: 100, currency: "EUR" });
    const adjustment = await service.adjustAccountBalance({ requestKey: randomUUID(), accountId: account.id, targetBalance: 62.5, note: "Сверка", createdByUserId: actor.id });
    expect(adjustment).toMatchObject({ category: "adjustment", kind: "expense", amount: 37.5, adjustmentBalanceAfter: 62.5, createdByUserId: actor.id });
    expect((await service.listAccounts()).find(row => row.id === account.id)?.balance).toBe(62.5);
    await expect(service.adjustAccountBalance({ accountId: account.id, targetBalance: 62.5 })).rejects.toThrow("уже установлен");
    await service.voidTransaction(adjustment.id, actor.id);
    expect((await service.listAccounts()).find(row => row.id === account.id)?.balance).toBe(100);
  });

  it("posts a currency transfer once and reverses both sides together", async () => {
    const service = wiring.finance.service;
    const actor = await makeTech("Transfer operator");
    await service.setFxRate("RSD", 0.0085);
    const from = await service.createAccount({ name: `Transfer EUR ${randomUUID()}`, currency: "EUR" });
    const to = await service.createAccount({ name: `Transfer RSD ${randomUUID()}`, currency: "RSD" });
    await service.createTransaction({ accountId: from.id, kind: "income", category: "prepayment", amount: 100, currency: "EUR" });
    const input = { requestKey: randomUUID(), fromAccountId: from.id, toAccountId: to.id, amount: 20, receivedAmount: 2300, createdByUserId: actor.id };
    const [first, retry] = await Promise.all([service.createTransfer(input), service.createTransfer(input)]);
    expect(first.map(t => t.id).sort()).toEqual(retry.map(t => t.id).sort());
    expect(first.every(t => t.transferId === input.requestKey)).toBe(true);
    let accounts = await service.listAccounts();
    expect(accounts.find(a => a.id === from.id)?.balance).toBe(80);
    expect(accounts.find(a => a.id === to.id)?.balance).toBe(2300);
    await expect(service.createTransfer({ ...input, receivedAmount: 2400 })).rejects.toThrow("другими данными");
    await expect(service.updateTransaction(first[0]!.id, { accountId: from.id, amount: 10 }, actor.id)).rejects.toThrow("по частям");
    await service.voidTransaction(first[0]!.id, actor.id);
    await service.voidTransaction(first[1]!.id, actor.id);
    accounts = await service.listAccounts();
    expect(accounts.find(a => a.id === from.id)?.balance).toBe(100);
    expect(accounts.find(a => a.id === to.id)?.balance).toBe(0);
    expect((await service.listTransactions({ includeVoided: true })).filter(t => t.transferId === input.requestKey).every(t => t.voidedAt)).toBe(true);
  });

  it("keeps category identity through renaming, correction and archiving", async () => {
    const service = wiring.finance.service;
    const actor = await makeTech("Category operator");
    const account = await service.createAccount({ name: `Category ${randomUUID()}`, currency: "EUR" });
    const category = await service.createTransactionCategory({ name: "Аренда склада", kind: "expense" });
    const input = { accountId: account.id, kind: "expense" as const, category: category.semantic, categoryId: category.id, amount: 10, currency: "EUR" as const };
    const created = await service.createTransaction(input);
    await service.updateTransactionCategory(category.id, { name: "Склад", active: false });
    await expect(service.createTransaction(input)).rejects.toThrow("категория недоступна");
    const replacement = await service.updateTransaction(created.id, { accountId: account.id, amount: 12 }, actor.id);
    const listed = (await service.listTransactions()).find(t => t.id === replacement.id);
    expect(listed).toMatchObject({ categoryId: category.id, categoryName: "Склад" });
  });

  it("edits and voids payments while keeping account balances and audit data consistent", async () => {
    const { finance } = wiring;
    const actor = await makeTech("Payment Editor");
    const first = await finance.service.createAccount({ name: `Cash A ${Date.now()}`, currency: "EUR" });
    const second = await finance.service.createAccount({ name: `Cash B ${Date.now()}`, currency: "EUR" });
    const payment = await finance.service.createTransaction({ accountId: first.id, kind: "expense", category: "salary", amount: 40, currency: "EUR", createdByUserId: actor.id });
    const edited = await finance.service.updateTransaction(payment.id, { accountId: second.id, amount: 25, note: "исправлено" }, actor.id);
    expect(edited.amount).toBe(25);
    expect(edited.accountId).toBe(second.id);
    expect(edited.updatedByUserId).toBe(actor.id);
    let accounts = await finance.service.listAccounts();
    expect(accounts.find(account => account.id === first.id)?.balance).toBe(0);
    expect(accounts.find(account => account.id === second.id)?.balance).toBe(-25);

    expect(edited.id).not.toBe(payment.id);
    expect(edited.replacesTransactionId).toBe(payment.id);
    const original = (await finance.service.listTransactions({ includeVoided: true })).find(t => t.id === payment.id)!;
    expect(original.amount).toBe(40);
    expect(original.amountEUR).toBe(40);
    const voided = await finance.service.voidTransaction(edited.id, actor.id);
    expect(voided.voidedByUserId).toBe(actor.id);
    expect((await finance.service.listTransactions()).some(transaction => transaction.id === payment.id)).toBe(false);
    expect((await finance.service.listTransactions({ includeVoided: true })).find(transaction => transaction.id === payment.id)?.voidedAt).not.toBeNull();
    accounts = await finance.service.listAccounts();
    expect(accounts.find(account => account.id === second.id)?.balance).toBe(0);
  });

  it("rejects invalid money and currency without changing balances", async () => {
    const service = wiring.finance.service;
    const account = await service.createAccount({ name: "Currency validation", currency: "EUR" });
    const input = { accountId: account.id, kind: "income" as const, category: "prepayment" as const, amount: 10, currency: "EUR" as const };
    await expect(service.createTransaction({ ...input, currency: "RSD" })).rejects.toThrow("валюта");
    for (const amount of [0, -1, NaN, Infinity, 1.001]) await expect(service.createTransaction({ ...input, amount })).rejects.toThrow("сумма");
    await expect(service.createTransaction({ ...input, kind: "expense" })).rejects.toThrow("категория");
    await expect(service.createTransaction({ ...input, projectId: randomUUID() })).rejects.toThrow("not found");
    expect((await service.listAccounts()).find(a => a.id === account.id)?.balance).toBe(0);
  });

  it("preserves original FX through corrections and repeated cancellation", async () => {
    const service = wiring.finance.service;
    const actor = await makeTech("FX correction");
    const account = await service.createAccount({ name: "FX correction", currency: "RSD" });
    await service.setFxRate("RSD", 0.01);
    const original = await service.createTransaction({ accountId: account.id, kind: "income", category: "prepayment", amount: 100, currency: "RSD" });
    await service.setFxRate("RSD", 0.02);
    const corrected = await service.updateTransaction(original.id, { accountId: account.id, amount: 200 }, actor.id);
    expect(corrected.amountEUR).toBe(2);
    expect(corrected.fxRateToEUR).toBe(0.01);
    const history = await service.listTransactions({ includeVoided: true });
    expect(history.find(t => t.id === original.id)).toMatchObject({ amount: 100, amountEUR: 1 });
    await expect(service.updateTransaction(original.id, { accountId: account.id, amount: 500 }, actor.id)).rejects.toThrow("отменённую");
    await Promise.all([service.voidTransaction(corrected.id, actor.id), service.voidTransaction(corrected.id, actor.id)]);
    expect((await service.listAccounts()).find(a => a.id === account.id)?.balance).toBe(0);
  });

  it("moves a corrected transaction to an account in another currency", async () => {
    const service = wiring.finance.service;
    const actor = await makeTech("Currency correction");
    const eur = await service.createAccount({ name: `Currency EUR ${Date.now()}`, currency: "EUR" });
    const rsd = await service.createAccount({ name: `Currency RSD ${Date.now()}`, currency: "RSD" });
    await service.setFxRate("RSD", 0.01);
    const original = await service.createTransaction({ accountId: eur.id, kind: "income", category: "prepayment", amount: 20, currency: "EUR" });
    const corrected = await service.updateTransaction(original.id, { accountId: rsd.id, amount: 3000 }, actor.id);
    expect(corrected).toMatchObject({ accountId: rsd.id, currency: "RSD", amount: 3000, amountEUR: 30, fxRateToEUR: 0.01 });
    const accounts = await service.listAccounts();
    expect(accounts.find(account => account.id === eur.id)?.balance).toBe(0);
    expect(accounts.find(account => account.id === rsd.id)?.balance).toBe(3000);
  });

  it("concurrent retries of one payment move cash exactly once", async () => {
    const service = wiring.finance.service;
    const account = await service.createAccount({ name: "Idempotency", currency: "EUR" });
    const input = { requestKey: randomUUID(), accountId: account.id, kind: "income" as const, category: "prepayment" as const, amount: 100, currency: "EUR" as const };
    const results = await Promise.all([service.createTransaction(input), service.createTransaction(input)]);
    expect(results[0]!.id).toBe(results[1]!.id);
    expect((await service.listAccounts()).find(a => a.id === account.id)?.balance).toBe(100);
    await expect(service.createTransaction({ ...input, amount: 200 })).rejects.toThrow("другими данными");
  });

  it("rounds FX half-cents with decimal arithmetic", async () => {
    const service = wiring.finance.service;
    const account = await service.createAccount({ name: "Decimal FX", currency: "RSD" });
    await service.setFxRate("RSD", 0.005);
    const payment = await service.createTransaction({ accountId: account.id, kind: "income", category: "prepayment", amount: 201, currency: "RSD" });
    expect(payment.amountEUR).toBe(1.01);
  });

  it("stores estimate rows and discount atomically and freezes document settings", async () => {
    const service = wiring.finance.service;
    const client = await wiring.projects.service.createClient({ name: "Atomic estimate" });
    const project = await wiring.projects.service.createProject({ name: "Atomic estimate", clientId: client.id });
    const lines = [{ id: randomUUID(), source: "manual" as const, section: "Services", name: "Show", qty: 1, priceEUR: 100, costEUR: 40 }];
    await service.replaceProjectEstimateLines(project.id, lines, { totalDiscountType: "fixed_eur", totalDiscountValue: 10 });
    await expect(service.replaceProjectEstimateLines(project.id, [lines[0]!, lines[0]!], { totalDiscountType: "fixed_eur", totalDiscountValue: 50 })).rejects.toThrow();
    expect(await service.listProjectEstimateLines(project.id)).toHaveLength(1);
    expect((await service.getProjectEstimateSettings(project.id)).totalDiscountValue).toBe(10);
    await service.setFxRate("RSD", 0.01);
    const company = { name: "Snapshot", requisites: "Original", phone: "", email: "", telegram: "", website: "https://severbeo.rs", logoDataUrl: null };
    const saved = await service.createInvoiceVersion({ projectId: project.id, number: "TEST", documentTitle: "Snapshot title", date: "2026-10-06", place: "Belgrade", clientName: "Client", totalEUR: 90, currency: "RSD", lang: "RU", lines: [{ id: "line", section: "Services", name: "Show", count: "1", priceEUR: 100, costEUR: 40, comment: "" }], totalDiscountType: "fixed_eur", totalDiscountValue: 10, company, rentalPeriodDays: 2, templateId: "sever_a4", templateVersion: 1 });
    await service.setFxRate("RSD", 0.02);
    const restored = (await service.listInvoiceVersions(project.id)).find(v => v.id === saved.id)!;
    expect(restored).toMatchObject({ totalEUR: 90, rateToEUR: 0.01, company, documentTitle: "Snapshot title", rentalPeriodDays: 2, templateId: "sever_a4" });
  });

  it("tracks cables by quantity (no serials) through issue/return", async () => {
    const { equipment, projects } = wiring;
    const type = await equipment.service.createType({ name: `Cables-${Date.now()}`, trackingMode: "cable" });
    const model = await equipment.service.createModel({
      typeId: type.id,
      name: "DMX 10m",
      unitCostEUR: 20,
      dailyPriceEUR: 2,
      attrs: { cableType: "DMX", lengthM: 10, sideAConnector: "XLR 5 pin male", sideAQty: 1, sideBConnector: "XLR 5 pin female", sideBQty: 1 },
    });
    expect(model.trackingMode).toBe("cable");

    await equipment.service.setModelStockTotal(model.id, 50);
    let stock = await equipment.service.modelStock(model.id);
    expect(stock).toMatchObject({ total: 50, inStock: 50, onProjects: 0 });

    const client = await projects.service.createClient({ name: "Cable Client" });
    const project = await projects.service.createProject({
      name: "Cable Project",
      clientId: client.id,
      startsAt: new Date().toISOString(),
      endsAt: new Date(Date.now() + 86_400_000).toISOString(),
    });

    stock = await equipment.service.issueQuantity({ projectId: project.id, modelId: model.id, qty: 30, actorId: "00000000-0000-0000-0000-000000000000" });
    expect(stock).toMatchObject({ inStock: 20, onProjects: 30 });

    // Cannot over-issue beyond available stock.
    await expect(
      equipment.service.issueQuantity({ projectId: project.id, modelId: model.id, qty: 25, actorId: "00000000-0000-0000-0000-000000000000" })
    ).rejects.toThrow();

    await expect(
      equipment.service.returnQuantity({ projectId: project.id, modelId: model.id, qty: 31, actorId: "00000000-0000-0000-0000-000000000000" })
    ).rejects.toThrow(/На проект выдано: 30/);

    stock = await equipment.service.returnQuantity({ projectId: project.id, modelId: model.id, qty: 30, actorId: "00000000-0000-0000-0000-000000000000" });
    expect(stock).toMatchObject({ inStock: 50, onProjects: 0 });

    await expect(
      equipment.service.returnQuantity({ projectId: project.id, modelId: model.id, qty: 1, actorId: "00000000-0000-0000-0000-000000000000" })
    ).rejects.toThrow(/На проект выдано: 0/);
  });

  it("imports a catalog from CSV rows (serial units + cable stock)", async () => {
    const { equipment } = wiring;
    const tag = `CSV-${Date.now()}`;
    const result = await equipment.service.importCatalog([
      { type: `ImpFix-${Date.now()}`, trackingMode: "serial", model: "Imp Fixture", unitCostEUR: 100, dailyPriceEUR: 5, assetTag: `${tag}-1` },
      { type: `ImpFix-${Date.now()}`, trackingMode: "serial", model: "Imp Fixture", unitCostEUR: 100, dailyPriceEUR: 5, assetTag: `${tag}-2` },
      { type: `ImpCab-${Date.now()}`, trackingMode: "cable", model: "Imp Cable", qty: 25, cableType: "DMX", lengthM: 3, sideAConnector: "XLR 3 pin male", sideAQty: 1, sideBConnector: "XLR 3 pin female", sideBQty: 1 },
    ]);
    expect(result.unitsCreated).toBe(2);
    expect(result.stockUpdated).toBe(1);
    expect(result.errors).toEqual([]);
  });

  it("enforces date ranges, no duplicate assignments, idempotent issue, unique resolve", async () => {
    const { projects, equipment } = wiring;
    const client = await projects.service.createClient({ name: `V-${Date.now()}` });
    const now = Date.now();
    const start = new Date(now).toISOString();
    const end = new Date(now + 3_600_000).toISOString();

    // end must be after start
    await expect(
      projects.service.createProject({ name: "bad", clientId: client.id, startsAt: end, endsAt: start })
    ).rejects.toThrow();

    const project = await projects.service.createProject({ name: "ok", clientId: client.id, startsAt: start, endsAt: end });

    // updateProject changes the window
    const later = new Date(now + 7_200_000).toISOString();
    const updated = await projects.service.updateProject(project.id, { endsAt: later, name: "renamed" });
    expect(updated.name).toBe("renamed");
    expect(updated.endsAt).toBe(later);

    // duplicate assignment rejected
    const tech = await makeTech("T");
    await projects.service.addAssignment({ projectId: project.id, userId: tech.id });
    await expect(projects.service.addAssignment({ projectId: project.id, userId: tech.id })).rejects.toThrow();

    // issue idempotency + cross-project block
    const type = await equipment.service.createType({ name: `IT-${Date.now()}`, trackingMode: "serial" });
    const model = await equipment.service.createModel({ typeId: type.id, name: "M", unitCostEUR: 1, dailyPriceEUR: 1 });
    const u = await equipment.service.createUnit({ modelId: model.id, assetTag: `IU-${Date.now()}` });
    await equipment.service.issueUnits({ projectId: project.id, unitIds: [u.id], actorId: tech.id });
    // issuing again to the same project is a no-op (no throw)
    await equipment.service.issueUnits({ projectId: project.id, unitIds: [u.id], actorId: tech.id });
    // issuing to a different project is blocked
    const other = await projects.service.createProject({ name: "other", clientId: client.id, startsAt: start, endsAt: end });
    await expect(equipment.service.issueUnits({ projectId: other.id, unitIds: [u.id], actorId: tech.id })).rejects.toThrow();

    // resolve uniqueness: a unit already resolved on an overlapping reservation can't be reused
    const u2 = await equipment.service.createUnit({ modelId: model.id, assetTag: `IU2-${Date.now()}` });
    const r1 = await projects.service.createReservation({ projectId: project.id, modelId: model.id, qty: 1, startsAt: start, endsAt: end });
    const r2 = await projects.service.createReservation({ projectId: other.id, modelId: model.id, qty: 1, startsAt: start, endsAt: end });
    await projects.service.resolveReservation(r1.id, [u2.id]);
    await expect(projects.service.resolveReservation(r2.id, [u2.id])).rejects.toThrow("renamed");
    await expect(projects.service.resolveReservation(r2.id, [u.id])).rejects.toThrow("renamed");
    expect(await projects.service.updateReservation(r2.id, { qty: 3 })).toMatchObject({ id: r2.id, qty: 3 });
    await expect(projects.service.updateReservation(r2.id, { qty: 0 })).rejects.toThrow("количество");
    const u3 = await equipment.service.createUnit({ modelId: model.id, assetTag: `IU3-${Date.now()}` });
    await projects.service.updateReservation(r1.id, { qty: 2 });
    await projects.service.resolveReservation(r1.id, [u2.id, u3.id]);
    await expect(projects.service.updateReservation(r1.id, { qty: 1 })).rejects.toThrow("распределённого количества");

    // The current physical status does not make a unit unavailable forever:
    // the same unit can be planned again once the earlier event has ended.
    const futureStart = new Date(now + 10_800_000).toISOString();
    const futureEnd = new Date(now + 14_400_000).toISOString();
    const future = await projects.service.createProject({ name: "future", clientId: client.id, startsAt: futureStart, endsAt: futureEnd });
    const futureReservation = await projects.service.createReservation({ projectId: future.id, modelId: model.id, qty: 1, startsAt: futureStart, endsAt: futureEnd });
    await expect(projects.service.resolveReservation(futureReservation.id, [u.id])).resolves.toEqual(expect.objectContaining({ resolvedUnitIds: [u.id] }));
  });

  it("creates a project without dates and publishes status notification events", async () => {
    const { projects, people, notifications, equipment } = wiring;
    const client = await projects.service.createClient({ name: `Undated-${Date.now()}` });
    const project = await projects.service.createProject({ name: "Без даты", clientId: client.id });
    const managerRole = await people.service.createRole({ name: `Project lead ${Date.now()}`, permissions: ["projects.manage"] });
    const manager = (await people.service.create({ displayName: "Project lead", roleId: managerRole.id, email: `project-lead-${Date.now()}@example.test` })).user;
    const technician = await makeTech("Project technician");
    await projects.service.addAssignment({ projectId: project.id, userId: manager.id });
    await projects.service.addAssignment({ projectId: project.id, userId: technician.id });

    expect(project.startsAt).toBeNull();
    expect(project.endsAt).toBeNull();

    const type = await equipment.service.createType({ name: `Undated type ${Date.now()}`, trackingMode: "serial" });
    const model = await equipment.service.createModel({ typeId: type.id, name: "Undated model", unitCostEUR: 10, dailyPriceEUR: 1 });
    const reservation = await projects.service.createReservation({ projectId: project.id, modelId: model.id, qty: 1 });
    expect(reservation.startsAt).toBeNull();
    expect(reservation.endsAt).toBeNull();
    await expect(projects.service.resolveReservation(reservation.id, [])).rejects.toThrow("сначала укажите даты проекта");

    const startsAt = new Date(Date.now() + 86_400_000).toISOString();
    const endsAt = new Date(Date.now() + 2 * 86_400_000).toISOString();
    await projects.service.updateProject(project.id, { startsAt, endsAt });
    expect(await projects.service.listReservations(project.id)).toEqual([
      expect.objectContaining({ id: reservation.id, startsAt, endsAt }),
    ]);

    await projects.service.setStatus(project.id, "cancelled", null);
    expect((await notifications.service.listForUser(manager.id)).some((notification) => notification.title === "Статус проекта изменён")).toBe(true);
    expect((await notifications.service.listForUser(technician.id)).some((notification) => notification.title === "Статус проекта изменён")).toBe(false);

    await projects.service.announceStatusToPersonnel(project.id, null);
    expect((await notifications.service.listForUser(technician.id)).some((notification) => notification.title === "Проект отменён")).toBe(true);

    expect(bus.history()).toContainEqual(expect.objectContaining({
      type: "project.status.changed",
      projectId: project.id,
      fromStatus: "draft",
      toStatus: "cancelled",
    }));
    expect(bus.history()).toContainEqual(expect.objectContaining({
      type: "project.status.personnel_announcement",
      projectId: project.id,
      status: "cancelled",
    }));
  });

  it("raises a Problem on overlapping reservations without blocking", async () => {
    const { projects, equipment } = wiring;
    const type = await equipment.service.createType({ name: `Res-${Date.now()}`, trackingMode: "serial" });
    const model = await equipment.service.createModel({ typeId: type.id, name: "Res Model", unitCostEUR: 1, dailyPriceEUR: 1 });
    const client = await projects.service.createClient({ name: "Res Client" });
    const from = new Date().toISOString();
    const to = new Date(Date.now() + 3_600_000).toISOString();

    const p1 = await projects.service.createProject({ name: "P1", clientId: client.id, startsAt: from, endsAt: to });
    const p2 = await projects.service.createProject({ name: "P2", clientId: client.id, startsAt: from, endsAt: to });

    await projects.service.createReservation({ projectId: p1.id, modelId: model.id, qty: 1, startsAt: from, endsAt: to });
    const before = (await projects.service.listProblems()).length;
    // Overlapping reservation for the same model — must succeed AND create a Problem.
    const r2 = await projects.service.createReservation({ projectId: p2.id, modelId: model.id, qty: 1, startsAt: from, endsAt: to });
    expect(r2.id).toBeTruthy();
    const after = await projects.service.listProblems();
    expect(after.length).toBe(before + 1);
    expect(after.some((p) => p.kind === "reservation_conflict")).toBe(true);
  });

  it("releases cancelled bookings and recalculates peak demand when project dates change", async () => {
    const { projects, equipment } = wiring;
    const suffix = randomUUID().slice(0, 8);
    const type = await equipment.service.createType({ name: `Availability ${suffix}`, trackingMode: "serial" });
    const model = await equipment.service.createModel({
      typeId: type.id, name: `LED bar ${suffix}`, unitCostEUR: 1, dailyPriceEUR: 1,
      initialUnits: { count: 9, assetTagPrefix: `LED-${suffix}` },
    });
    const client = await projects.service.createClient({ name: `Availability ${suffix}` });
    const from = "2026-09-18T00:00:00.000Z";
    const to = "2026-09-19T00:00:00.000Z";
    const main = await projects.service.createProject({ name: "Main", clientId: client.id, startsAt: from, endsAt: to });
    const cancelled = await projects.service.createProject({ name: "Cancel me", clientId: client.id, startsAt: from, endsAt: to });
    await projects.service.createReservation({ projectId: main.id, modelId: model.id, qty: 4 });
    const oldBooking = await projects.service.createReservation({ projectId: cancelled.id, modelId: model.id, qty: 6 });
    expect(await projects.service.reservationAvailability(model.id, from, to)).toMatchObject({ total: 9, booked: 10, free: 0, shortage: 1 });

    await projects.service.setStatus(cancelled.id, "cancelled");
    expect(await projects.service.reservationAvailability(model.id, from, to)).toMatchObject({ total: 9, booked: 4, free: 5, shortage: 0 });
    expect((await projects.service.findOverlapping(model.id, from, to)).map((r) => r.id)).not.toContain(oldBooking.id);
    expect((await projects.service.listProblems()).filter((p) => p.kind === "reservation_conflict" && !p.resolved && p.refs.projectId === main.id)).toHaveLength(0);

    await projects.service.setStatus(cancelled.id, "draft");
    expect(await projects.service.reservationAvailability(model.id, from, to)).toMatchObject({ booked: 10, shortage: 1 });
    await projects.service.updateProject(cancelled.id, { startsAt: "2026-09-20T00:00:00.000Z", endsAt: "2026-09-21T00:00:00.000Z" });
    expect(await projects.service.reservationAvailability(model.id, from, to)).toMatchObject({ booked: 4, shortage: 0 });
    await projects.service.updateProject(cancelled.id, { startsAt: null, endsAt: null });
    expect((await projects.service.listReservations(cancelled.id))[0]).toMatchObject({ startsAt: null, endsAt: null });
    expect((await projects.service.listProblems()).filter((p) => p.kind === "reservation_conflict" && !p.resolved && p.refs.projectId === cancelled.id)).toHaveLength(0);

    const morning = await projects.service.createProject({ name: "Morning", clientId: client.id, startsAt: from, endsAt: "2026-09-18T12:00:00.000Z" });
    const evening = await projects.service.createProject({ name: "Evening", clientId: client.id, startsAt: "2026-09-18T12:00:00.000Z", endsAt: to });
    await projects.service.createReservation({ projectId: morning.id, modelId: model.id, qty: 5 });
    await projects.service.createReservation({ projectId: evening.id, modelId: model.id, qty: 5 });
    expect(await projects.service.reservationAvailability(model.id, from, to)).toMatchObject({ total: 9, booked: 9, free: 0, shortage: 0 });
    const [unit] = await equipment.service.listUnits({ modelId: model.id });
    if (!unit) throw new Error("Expected an equipment unit");
    await equipment.service.updateUnit(unit.id, { archived: true });
    expect(await projects.service.reservationAvailability(model.id, from, to)).toMatchObject({ total: 8, booked: 9, free: 0, shortage: 1 });
  });

  it("only loss problems can be manually hidden from Apex", async () => {
    const { equipment } = wiring;
    const tech = await makeTech("Loss Tech");
    const type = await equipment.service.createType({ name: `Loss-${Date.now()}`, trackingMode: "serial" });
    const model = await equipment.service.createModel({ typeId: type.id, name: "Loss Model", unitCostEUR: 1, dailyPriceEUR: 1 });
    const unit = await equipment.service.createUnit({ modelId: model.id, assetTag: `LOST-${Date.now()}` });

    await equipment.service.changeStatus(unit.id, "lost", tech.id, "missing after event");
    const loss = (await equipment.service.listProblems()).find((p) => p.kind === "unit_lost" && p.refs.unitId === unit.id);
    expect(loss).toBeTruthy();
    expect(loss!.title).toBe(`Утеря: ${unit.assetTag}`);
    expect(loss!.detail).toContain(`Loss Model · ${unit.assetTag}`);
    expect(loss!.detail).toContain("missing after event");
    await equipment.service.resolveProblem(loss!.id);
    expect((await equipment.service.listProblems()).some((p) => p.id === loss!.id)).toBe(false);

    const client = await wiring.projects.service.createClient({ name: `Hide ${Date.now()}` });
    const project = await wiring.projects.service.createProject({
      name: "Hide Project",
      clientId: client.id,
      startsAt: new Date().toISOString(),
      endsAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const u1 = await equipment.service.createUnit({ modelId: model.id, assetTag: `HIDE-${Date.now()}-1` });
    const u2 = await equipment.service.createUnit({ modelId: model.id, assetTag: `HIDE-${Date.now()}-2` });
    await equipment.service.issueUnits({ projectId: project.id, unitIds: [u1.id, u2.id], actorId: tech.id });
    await equipment.service.changeStatus(u2.id, "lost", tech.id, "Не найдено на демонтаже");
    const projectLoss = (await equipment.service.listProblems()).find((p) => p.kind === "unit_lost" && p.refs.unitId === u2.id);
    expect(projectLoss?.refs.projectId).toBe(project.id);
    expect(projectLoss?.detail).toContain(u2.assetTag);
    expect((await wiring.apex.dashboard()).problems).toContainEqual(
      expect.objectContaining({ id: projectLoss!.id, refs: expect.objectContaining({ projectId: project.id }) })
    );
    const ret = await equipment.service.returnUnits({
      projectId: project.id,
      returnedUnitIds: [u1.id],
      expectedUnitIds: [u1.id, u2.id],
      actorId: tech.id,
    });
    await expect(equipment.service.resolveProblem(ret.problemId!)).rejects.toThrow(/only loss/);
  });

  it("auto-resolves only confirmed unit-loss recovery and preserves the loss history", async () => {
    const { equipment } = wiring;
    const actor = await makeTech("Loss recovery");
    const client = await wiring.projects.service.createClient({ name: `Recovery ${Date.now()}` });
    const project = await wiring.projects.service.createProject({ name: "Recovery project", clientId: client.id });
    const type = await equipment.service.createType({ name: `Recovery type ${Date.now()}`, trackingMode: "serial" });
    const model = await equipment.service.createModel({ typeId: type.id, name: "Recovery unit", unitCostEUR: 1, dailyPriceEUR: 1 });
    const unit = await equipment.service.createUnit({ modelId: model.id, assetTag: `RECOVERY-${Date.now()}` });

    await equipment.service.issueUnits({ projectId: project.id, unitIds: [unit.id], actorId: actor.id });
    await equipment.service.changeStatus(unit.id, "lost", actor.id, "не найдено");
    const firstLoss = (await equipment.service.listProblems()).find((problem) => problem.kind === "unit_lost" && problem.refs.unitId === unit.id);
    expect(firstLoss).toBeTruthy();

    await equipment.service.returnUnits({ projectId: project.id, returnedUnitIds: [unit.id], expectedUnitIds: [unit.id], actorId: actor.id });
    expect((await equipment.service.listProblems()).some((problem) => problem.id === firstLoss!.id)).toBe(false);
    expect((await equipment.service.listProblems({ includeResolved: true })).find((problem) => problem.id === firstLoss!.id)).toMatchObject({ resolved: true });
    expect((await equipment.service.getUnitJournal(unit.id)).map((entry) => entry.action)).toEqual(expect.arrayContaining(["marked_lost", "returned"]));

    await equipment.service.changeStatus(unit.id, "lost", actor.id, "снова не найдено");
    const secondLoss = (await equipment.service.listProblems()).find((problem) => problem.kind === "unit_lost" && problem.refs.unitId === unit.id);
    expect(secondLoss).toBeTruthy();
    await equipment.service.changeStatus(unit.id, "in_stock", actor.id, "ручная смена статуса");
    expect((await equipment.service.listProblems()).some((problem) => problem.id === secondLoss!.id)).toBe(true);

    const venue = await wiring.venues.service.create({ name: `Recovery venue ${Date.now()}`, address: null, isVenue: true });
    await equipment.service.installUnit(unit.id, venue.id, actor.id);
    expect((await equipment.service.listProblems()).some((problem) => problem.id === secondLoss!.id)).toBe(false);

    const reverseProject = await wiring.projects.service.createProject({ name: "Recovery reversal", clientId: client.id });
    const reverseUnit = await equipment.service.createUnit({ modelId: model.id, assetTag: `REV-RECOVERY-${Date.now()}` });
    await wiring.projects.service.setOperationStage(reverseProject.id, "pickup", actor.id);
    const issue = await wiring.operations.service.create({ kind: "issue", projectId: reverseProject.id, unitIds: [reverseUnit.id] }, actor.id);
    await wiring.operations.service.post(issue.id, actor.id);
    const returnDoc = await wiring.operations.service.create({ kind: "return", projectId: reverseProject.id, expectedUnitIds: [reverseUnit.id], returnedUnitIds: [reverseUnit.id] }, actor.id);
    await wiring.operations.service.post(returnDoc.id, actor.id);
    await equipment.service.changeStatus(reverseUnit.id, "lost", actor.id, "потеря после возврата");
    const reversalLoss = (await equipment.service.listProblems()).find((problem) => problem.kind === "unit_lost" && problem.refs.unitId === reverseUnit.id);
    await expect(wiring.operations.service.reverse(returnDoc.id, actor.id)).rejects.toThrow(/статус «lost»/);
    expect((await equipment.service.listProblems()).some((problem) => problem.id === reversalLoss!.id)).toBe(true);

    const issueReverseUnit = await equipment.service.createUnit({ modelId: model.id, assetTag: `ISSUE-REV-${Date.now()}` });
    const issueDoc = await wiring.operations.service.create({ kind: "issue", projectId: reverseProject.id, unitIds: [issueReverseUnit.id] }, actor.id);
    await wiring.operations.service.post(issueDoc.id, actor.id);
    await equipment.service.changeStatus(issueReverseUnit.id, "lost", actor.id, "потеря до сторно выдачи");
    const issueLoss = (await equipment.service.listProblems()).find((problem) => problem.kind === "unit_lost" && problem.refs.unitId === issueReverseUnit.id);
    await wiring.operations.service.reverse(issueDoc.id, actor.id);
    expect((await equipment.service.listProblems()).some((problem) => problem.id === issueLoss!.id)).toBe(true);
  });

  it("reopens a completed warehouse turnover when the operation moves back", async () => {
    const actor = await makeTech("Turnover rollback");
    const client = await wiring.projects.service.createClient({ name: `Turnover ${Date.now()}` });
    const project = await wiring.projects.service.createProject({ name: "Completed turnover", clientId: client.id });

    await wiring.projects.service.setOperationStage(project.id, "return", actor.id);
    const completed = await wiring.projects.service.completeWarehouseTurnover(project.id, actor.id);
    expect(completed.warehouseTurnoverCompletedAt).toBeTruthy();
    expect(completed.status).toBe("completed");

    const reopened = await wiring.projects.service.setOperationStage(project.id, "dismantle", actor.id);
    expect(reopened.operationStage).toBe("dismantle");
    expect(reopened.warehouseTurnoverCompletedAt).toBeNull();
    expect(reopened.status).toBe("in_progress");
  });

  it("completes a settled project when the last contractor item is returned", async () => {
    const { projects, equipment, finance } = wiring;
    const client = await projects.service.createClient({ name: `Settlement ${Date.now()}` });
    const project = await projects.service.createProject({
      name: "Contractor return settlement",
      clientId: client.id,
      financeTracked: true,
    });
    const contractor = await equipment.service.createContractor({ name: `Settlement contractor ${Date.now()}` });
    const item = await projects.service.addContractorItem({
      projectId: project.id,
      contractorId: contractor.id,
      kind: "equipment",
      name: "Subrent fixture",
      qty: 1,
      priceEUR: 0,
      costEUR: 25,
    });
    const account = await finance.service.createAccount({ name: `Settlement EUR ${Date.now()}`, currency: "EUR" });

    await projects.service.setContractorItemReceived(item.id, true);
    await projects.service.setOperationStage(project.id, "return");
    await projects.service.completeWarehouseTurnover(project.id);
    await projects.service.setContractorItemReceived(item.id, true);
    await finance.service.createTransaction({
      accountId: account.id,
      projectId: project.id,
      contractorId: contractor.id,
      kind: "expense",
      category: "other",
      amount: 25,
      currency: "EUR",
    });
    expect((await projects.service.getProject(project.id))?.status).toBe("awaiting_payment");

    await projects.service.returnContractorItem(item.id);

    expect((await projects.service.getProject(project.id))?.status).toBe("completed");
  });

  it("keeps fully paid projects with unpaid crew or contractor obligations active until the final payout", async () => {
    const { projects, equipment, finance, billing } = wiring;
    const client = await projects.service.createClient({ name: "Payout workflow client " + randomUUID() });
    const project = await projects.service.createProject({ name: "Payout workflow", clientId: client.id });
    const tech = await makeTech("Payout worker");
    const role = await projects.service.createProjectRole({ projectId: project.id, title: "Crew", requiredCount: 1, rateEUR: 30 });
    const assignment = await projects.service.addAssignment({ projectId: project.id, roleId: role.id, userId: tech.id });
    const contractor = await equipment.service.createContractor({ name: "Payout supplier " + randomUUID() });
    await projects.service.addContractorItem({ projectId: project.id, contractorId: contractor.id, kind: "setup", name: "Supplier service", qty: 1, priceEUR: 20, costEUR: 20 });
    const [planOnly] = await finance.service.replaceProjectEstimateLines(project.id, [{ source: "manual", section: "Service", name: "Agreed price", qty: 1, priceEUR: 50, costEUR: 15 }]);
    expect(planOnly?.manualCost).toMatchObject({status:"planned",effectiveEUR:15,actualEUR:0});
    expect((await billing.projectInvoice(project.id)).invoiceEUR).toBe(100);
    const account = await finance.service.createAccount({ name: "Payout EUR " + randomUUID(), currency: "EUR" });
    const status = async () => (await projects.service.getProject(project.id))?.status;
    const income = (amount: number) => finance.service.createTransaction({ accountId: account.id, projectId: project.id, kind: "income", category: "prepayment", amount, currency: "EUR" });
    await income(60);
    expect(await status()).toBe("draft"); // Prepayment does not close stock.
    await projects.service.setOperationStage(project.id, "return");
    expect((await projects.service.completeWarehouseTurnover(project.id)).status).toBe("awaiting_payment");
    expect((await billing.projectInvoice(project.id)).dueEUR).toBe(40);
    const finalClientPayment = await income(40);
    expect(await status()).toBe("awaiting_payouts");
    expect((await billing.outstandingClientDebts()).some(debt => debt.projectId === project.id)).toBe(false);
    const crewPayment = await finance.service.createTransaction({ accountId: account.id, projectId: project.id, assignmentId: assignment.id, kind: "expense", category: "salary", amount: 30, currency: "EUR" });
    expect(await status()).toBe("awaiting_payouts");
    await finance.service.createTransaction({ accountId: account.id, projectId: project.id, contractorId: contractor.id, kind: "expense", category: "other", amount: 10, currency: "EUR" });
    expect(await status()).toBe("awaiting_payouts"); // Partial supplier payment.
    await finance.service.createTransaction({ accountId: account.id, projectId: project.id, contractorId: contractor.id, kind: "expense", category: "other", amount: 10, currency: "EUR" });
    expect(await status()).toBe("completed");
    // A genuine payment reversal reopens finance, without reopening stock.
    await finance.service.voidTransaction(crewPayment.id, tech.id);
    expect(await status()).toBe("awaiting_payouts");
    expect((await projects.service.getProject(project.id))?.warehouseTurnoverCompletedAt).toBeTruthy();
    await finance.service.voidTransaction(finalClientPayment.id, tech.id);
    expect(await status()).toBe("awaiting_payment");
    await income(40);
    expect(await status()).toBe("awaiting_payouts");
    await wiring.reconcileSettledProjects();
    expect(await status()).toBe("awaiting_payouts");
    // Never let reconciliation revive an explicitly cancelled project.
    await projects.service.setStatus(project.id, "cancelled");
    expect(await projects.service.setSettlementStatus(project.id, "awaiting_payouts", "completed")).toBe(false);
    await wiring.reconcileSettledProjects();
    expect(await status()).toBe("cancelled");
  });

  it("reconciles projects that were already settled before startup", async () => {
    const { projects } = wiring;
    const client = await projects.service.createClient({ name: `Stale settlement ${Date.now()}` });
    const project = await projects.service.createProject({
      name: "Previously settled project",
      clientId: client.id,
      financeTracked: true,
    });
    await pool.query(
      `UPDATE projects.projects
       SET status='awaiting_payment', warehouse_turnover_completed_at=now()
       WHERE id=$1`,
      [project.id]
    );

    await wiring.reconcileSettledProjects();

    expect((await projects.service.getProject(project.id))?.status).toBe("completed");
  });

  it("skips delivery, mount and dismantle stages for dry rentals", async () => {
    const actor = await makeTech("Dry rental");
    const client = await wiring.projects.service.createClient({ name: `Dry ${Date.now()}` });
    const project = await wiring.projects.service.createProject({ name: "Dry rental", clientId: client.id, dryRental: true });

    expect(project.dryRental).toBe(true);
    await expect(wiring.projects.service.setOperationStage(project.id, "delivery", actor.id)).rejects.toThrow(/сухой аренде/);
    await expect(wiring.projects.service.setOperationStage(project.id, "mount", actor.id)).rejects.toThrow(/сухой аренде/);
    await expect(wiring.projects.service.setOperationStage(project.id, "show", actor.id)).resolves.toMatchObject({ operationStage: "show" });
    await expect(wiring.projects.service.setOperationStage(project.id, "dismantle", actor.id)).rejects.toThrow(/сухой аренде/);
    await expect(wiring.projects.service.setOperationStage(project.id, "return", actor.id)).resolves.toMatchObject({ operationStage: "return" });
    const checklist = await wiring.projects.service.listChecklist(project.id);
    expect(checklist.some((item) => item.group === "delivery" || item.group === "mount" || item.group === "dismantle")).toBe(false);

    const delivered = await wiring.projects.service.createProject({ name: "Dry rental delivered", clientId: client.id, serviceMode: "dry_rental_delivery" });
    expect(delivered).toMatchObject({ serviceMode: "dry_rental_delivery", dryRental: true });
    await expect(wiring.projects.service.setOperationStage(delivered.id, "delivery", actor.id)).resolves.toMatchObject({ operationStage: "delivery" });
    await expect(wiring.projects.service.setOperationStage(delivered.id, "mount", actor.id)).rejects.toThrow(/сухой аренде с доставкой/);
    const deliveredChecklist = await wiring.projects.service.listChecklist(delivered.id);
    expect(deliveredChecklist.some((item) => item.group === "delivery")).toBe(true);
    expect(deliveredChecklist.some((item) => item.group === "mount" || item.group === "dismantle")).toBe(false);
  });

  it("opens a repair with its description in Apex and resolves it when repair closes", async () => {
    const actor = await makeTech("Repair Tech");
    const type = await wiring.equipment.service.createType({ name: `Repair-${Date.now()}`, trackingMode: "serial" });
    const model = await wiring.equipment.service.createModel({ typeId: type.id, name: "Repair Fixture", unitCostEUR: 10, dailyPriceEUR: 2 });
    const unit = await wiring.equipment.service.createUnit({ modelId: model.id, assetTag: `REPAIR-${Date.now()}` });
    const client = await wiring.projects.service.createClient({ name: `Repair client ${Date.now()}` });
    const project = await wiring.projects.service.createProject({ name: "Repair Project", clientId: client.id });
    await wiring.equipment.service.issueUnits({ projectId: project.id, unitIds: [unit.id], actorId: actor.id });

    const repair = await wiring.equipment.service.openRepair({ unitId: unit.id, problem: "Не включается после демонтажа", actorId: actor.id });
    expect((await wiring.equipment.service.getUnit(unit.id))?.status).toBe("in_repair");
    const problem = (await wiring.apex.dashboard()).problems.find((item) => item.kind === "unit_repair" && item.refs.repairId === repair.id);
    expect(problem).toEqual(expect.objectContaining({
      title: `Ремонт: ${unit.assetTag}`,
      detail: expect.stringContaining("Не включается после демонтажа"),
      refs: expect.objectContaining({ unitId: unit.id, projectId: project.id }),
    }));

    await wiring.equipment.service.closeRepair(repair.id, { outcome: "repaired", resolution: "Заменён блок питания", actorId: actor.id });
    expect((await wiring.apex.dashboard()).problems.some((item) => item.id === problem!.id)).toBe(false);
  });

  it("notifications: assignment and issuance notify the assigned crew", async () => {
    const { projects, equipment, notifications } = wiring;
    const tech = await makeTech("Notify Tech");
    const lead = await makeTech("Notify Lead");
    const client = await projects.service.createClient({ name: `Notif ${Date.now()}` });
    const project = await projects.service.createProject({
      name: "Notif Project",
      clientId: client.id,
      startsAt: new Date().toISOString(),
      endsAt: new Date(Date.now() + 86_400_000).toISOString(),
    });

    await projects.service.addAssignment({ projectId: project.id, userId: tech.id });
    let inbox = await notifications.service.listForUser(tech.id);
    expect(inbox.some((n) => n.kind === "assigned" && n.link === `/projects/${project.id}`)).toBe(true);
    expect(await notifications.service.unreadCount(tech.id)).toBeGreaterThan(0);

    // Lead issues equipment → the assigned tech is notified (the actor isn't).
    const type = await equipment.service.createType({ name: `N-${Date.now()}`, trackingMode: "serial" });
    const model = await equipment.service.createModel({ typeId: type.id, name: "N Model", unitCostEUR: 1, dailyPriceEUR: 1 });
    const u = await equipment.service.createUnit({ modelId: model.id, assetTag: `NU-${Date.now()}` });
    await equipment.service.issueUnits({ projectId: project.id, unitIds: [u.id], actorId: lead.id });

    inbox = await notifications.service.listForUser(tech.id);
    expect(inbox.some((n) => n.kind === "issued")).toBe(true);

    // Mark all read clears the count.
    await notifications.service.markAllRead(tech.id);
    expect(await notifications.service.unreadCount(tech.id)).toBe(0);
  });

  it("notification preferences mute delivery per kind", async () => {
    const { projects, notifications } = wiring;
    const tech = await makeTech("Pref Tech");
    const client = await projects.service.createClient({ name: `Pref ${Date.now()}` });
    const mk = (n: string) =>
      projects.service.createProject({
        name: n, clientId: client.id,
        startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 86_400_000).toISOString(),
      });

    // Default: everything on.
    expect(await notifications.service.isEnabled(tech.id, "assigned")).toBe(true);

    // Mute "assigned" → being added to a project no longer notifies.
    await notifications.service.setPrefs(tech.id, { assigned: false, stage: true, issued: true, returned: true, problem: true, info: true });
    expect(await notifications.service.isEnabled(tech.id, "assigned")).toBe(false);
    const p1 = await mk("Pref P1");
    await projects.service.addAssignment({ projectId: p1.id, userId: tech.id });
    expect((await notifications.service.listForUser(tech.id)).some((n) => n.kind === "assigned")).toBe(false);

    // Re-enable → a new assignment notifies again.
    await notifications.service.setPrefs(tech.id, { assigned: true, stage: true, issued: true, returned: true, problem: true, info: true });
    const p2 = await mk("Pref P2");
    await projects.service.addAssignment({ projectId: p2.id, userId: tech.id });
    expect((await notifications.service.listForUser(tech.id)).some((n) => n.kind === "assigned")).toBe(true);
  });

  it("checks separate crew notification rights and shows actual equipment numbers", async () => {
    const { people, projects, equipment, notifications } = wiring;
    const allowedRole = await people.service.createRole({
      name: `Notification crew ${randomUUID()}`,
      permissions: ["projects.view", "operations.view", "notifications.project.stage", "notifications.equipment.issued", "notifications.equipment.incomplete"],
    });
    const deniedRole = await people.service.createRole({
      name: `Muted crew ${randomUUID()}`,
      permissions: ["projects.view", "operations.view"],
    });
    const allowed = (await people.service.create({ displayName: "Allowed crew", roleId: allowedRole.id, email: `allowed-${randomUUID()}@example.test` })).user;
    const denied = (await people.service.create({ displayName: "Denied crew", roleId: deniedRole.id, email: `denied-${randomUUID()}@example.test` })).user;
    const client = await projects.service.createClient({ name: `Crew notice ${randomUUID()}` });
    const project = await projects.service.createProject({ name: "Crew notice project", clientId: client.id });
    await projects.service.addAssignment({ projectId: project.id, userId: allowed.id });
    await projects.service.addAssignment({ projectId: project.id, userId: denied.id });
    await projects.service.setOperationStage(project.id, "pickup", null);

    const type = await equipment.service.createType({ name: `Notice type ${randomUUID()}`, trackingMode: "serial" });
    const model = await equipment.service.createModel({ typeId: type.id, name: "Notice model", unitCostEUR: 1, dailyPriceEUR: 1 });
    const first = await equipment.service.createUnit({ modelId: model.id, assetTag: `NOTICE-A-${randomUUID()}` });
    const second = await equipment.service.createUnit({ modelId: model.id, assetTag: `NOTICE-B-${randomUUID()}` });
    await equipment.service.issueUnits({ projectId: project.id, unitIds: [first.id, second.id], actorId: denied.id });
    const batchCount = bus.history().filter((event) => event.type === "equipment.units.issued" && event.projectId === project.id).length;
    await equipment.service.issueUnits({ projectId: project.id, unitIds: [first.id, second.id], actorId: denied.id });
    expect(bus.history().filter((event) => event.type === "equipment.units.issued" && event.projectId === project.id)).toHaveLength(batchCount);
    await equipment.service.returnUnits({ projectId: project.id, returnedUnitIds: [first.id], expectedUnitIds: [first.id, second.id], actorId: denied.id });

    const allowedInbox = await notifications.service.listForUser(allowed.id);
    const deniedInbox = await notifications.service.listForUser(denied.id);
    expect(allowedInbox.some((notice) => notice.kind === "stage")).toBe(true);
    expect(deniedInbox.some((notice) => notice.kind === "stage")).toBe(false);
    expect(allowedInbox.some((notice) => notice.title === "Оборудование выдано" && notice.body.includes(first.assetTag) && notice.body.includes(second.assetTag))).toBe(true);
    expect(deniedInbox.some((notice) => notice.title === "Оборудование выдано")).toBe(false);
    expect(allowedInbox.some((notice) => notice.title === "Некомплект при возврате" && notice.body.includes(second.assetTag) && !notice.body.includes(first.assetTag))).toBe(true);
    expect(deniedInbox.some((notice) => notice.title === "Некомплект при возврате")).toBe(false);
  });

  it("limits advanced project events to assigned projects unless the role sees all", async () => {
    const { people, projects, notifications } = wiring;
    const ownRole = await people.service.createRole({ name: `Own notices ${randomUUID()}`, permissions: ["notifications.advanced", "projects.view"] });
    const allRole = await people.service.createRole({ name: `All notices ${randomUUID()}`, permissions: ["notifications.advanced", "projects.manage"] });
    const own = (await people.service.create({ displayName: "Own observer", roleId: ownRole.id, email: `own-${randomUUID()}@example.test` })).user;
    const outsider = (await people.service.create({ displayName: "Outside observer", roleId: ownRole.id, email: `outside-${randomUUID()}@example.test` })).user;
    const all = (await people.service.create({ displayName: "All observer", roleId: allRole.id, email: `all-${randomUUID()}@example.test` })).user;
    for (const user of [own, outsider, all]) {
      await notifications.service.setAdvancedPrefs(user.id, { ...await notifications.service.getAdvancedPrefs(user.id), "project.assigned": true });
    }
    const client = await projects.service.createClient({ name: `Advanced access ${randomUUID()}` });
    const ownProject = await projects.service.createProject({ name: `Own project ${randomUUID()}`, clientId: client.id });
    const otherProject = await projects.service.createProject({ name: `Other project ${randomUUID()}`, clientId: client.id });
    await projects.service.addAssignment({ projectId: ownProject.id, userId: own.id });
    const tech = await makeTech("Other assignee");
    await projects.service.addAssignment({ projectId: otherProject.id, userId: tech.id });

    const ownInbox = await notifications.service.listForUser(own.id);
    const outsiderInbox = await notifications.service.listForUser(outsider.id);
    const allInbox = await notifications.service.listForUser(all.id);
    expect(ownInbox.some((notice) => notice.title === "Назначение на проект" && notice.body.includes(ownProject.name))).toBe(true);
    expect(ownInbox.some((notice) => notice.title === "Назначение на проект" && notice.body.includes(otherProject.name))).toBe(false);
    expect(outsiderInbox.some((notice) => notice.title === "Назначение на проект")).toBe(false);
    expect(allInbox.some((notice) => notice.title === "Назначение на проект" && notice.body.includes(ownProject.name))).toBe(true);
    expect(allInbox.some((notice) => notice.title === "Назначение на проект" && notice.body.includes(otherProject.name))).toBe(true);
  });

  it("advanced equipment notifications include warehouse names", async () => {
    const { people, equipment, notifications } = wiring;
    const observerRole = await people.service.createRole({
      name: `Observer ${Date.now()}`,
      permissions: ["notifications.advanced", "projects.manage", "notifications.equipment.issued"],
    });
    const observer = (await people.service.create({
      displayName: "Observer Owner",
      roleId: observerRole.id,
      telegramId: `observer-${Date.now()}`,
    })).user;
    const actor = await makeTech("Transfer Actor");

    expect(await notifications.service.isAdvancedEnabled(observer.id, "equipment.unit.transferred")).toBe(false);
    await notifications.service.setAdvancedPrefs(observer.id, {
      "project.assigned": false,
      "project.unassigned": false,
      "project.invited": false,
      "project.invite.responded": false,
      "project.ping.created": false,
      "project.ping.confirmed": false,
      "project.ping.declined": false,
      "project.operation_stage.changed": false,
      "equipment.units.issued": true,
      "equipment.unit.returned": true,
      "equipment.return.incomplete": false,
      "equipment.unit.transferred": true,
      "people.user.created": false,
      "people.application.submitted": false,
    });

    const from = await equipment.service.createWarehouse({ name: `From ${Date.now()}` });
    const to = await equipment.service.createWarehouse({ name: `To ${Date.now()}` });
    const type = await equipment.service.createType({ name: `TR-${Date.now()}`, trackingMode: "serial" });
    const model = await equipment.service.createModel({ typeId: type.id, name: "Transfer Model", unitCostEUR: 1, dailyPriceEUR: 1 });
    const unit = await equipment.service.createUnit({ modelId: model.id, assetTag: `TR-${Date.now()}`, warehouseId: from.id });

    await equipment.service.transferUnit(unit.id, to.id, actor.id);
    const client = await wiring.projects.service.createClient({ name: `Warehouse notifications ${Date.now()}` });
    const project = await wiring.projects.service.createProject({ name: "Warehouse notification project", clientId: client.id });
    await equipment.service.issueUnits({ projectId: project.id, unitIds: [unit.id], actorId: actor.id });
    await equipment.service.returnUnits({ projectId: project.id, returnedUnitIds: [unit.id], expectedUnitIds: [unit.id], warehouseId: to.id, actorId: actor.id });

    const inbox = await notifications.service.listForUser(observer.id);
    expect(inbox.some((n) => n.title === `Перемещение между складами - ${from.name} → ${to.name}` && n.body.includes(`${from.name} → ${to.name}`))).toBe(true);
    expect(inbox.some((n) => n.title === `Выдача оборудования - ${to.name}` && n.body.includes(unit.assetTag))).toBe(true);
    expect(inbox.some((n) => n.title === `Возврат оборудования - ${to.name}`)).toBe(true);
  });

  it("repairs and contractor handovers: full cycle with status + history", async () => {
    const { equipment } = wiring;
    const tech = await makeTech("Repair Tech");
    const type = await equipment.service.createType({ name: `RC-${Date.now()}`, trackingMode: "serial" });
    const model = await equipment.service.createModel({ typeId: type.id, name: "RC Model", unitCostEUR: 100, dailyPriceEUR: 5 });
    const unit = await equipment.service.createUnit({ modelId: model.id, assetTag: `RC-${Date.now()}` });

    // Repair cycle
    const repair = await equipment.service.openRepair({ unitId: unit.id, problem: "Не зажигается", vendor: "RepairCo", estCostEUR: 50, actorId: tech.id });
    expect((await equipment.service.getUnit(unit.id))?.status).toBe("in_repair");
    const staleRepairLoss = (await pool.query<{ id: string }>(
      `INSERT INTO equipment.problems (kind, severity, title, detail, refs)
       VALUES ('unit_lost','critical',$1,$2,$3) RETURNING id`,
      [`Утеря: ${unit.assetTag}`, "устаревшая запись для проверки восстановления", JSON.stringify({ unitId: unit.id })]
    )).rows[0]!;
    const closed = await equipment.service.closeRepair(repair.id, { costEUR: 60, resolution: "Заменён драйвер", outcome: "repaired", actorId: tech.id });
    expect(closed.status).toBe("closed");
    expect((await equipment.service.getUnit(unit.id))?.status).toBe("in_stock");
    expect((await equipment.service.listProblems()).some((problem) => problem.id === staleRepairLoss.id)).toBe(false);
    expect(await equipment.service.unitRepairCostEUR(unit.id)).toBe(60);
    expect((await equipment.service.listRepairs(unit.id)).length).toBe(1);
    // can't close twice
    await expect(equipment.service.closeRepair(repair.id, { outcome: "repaired", actorId: tech.id })).rejects.toThrow();

    // Contractor handover cycle
    const contractor = await equipment.service.createContractor({ name: "SubRent LLC" });
    const ho = await equipment.service.sendToContractor({ unitId: unit.id, contractorId: contractor.id, reason: "субаренда", actorId: tech.id });
    expect(ho.contractorName).toBe("SubRent LLC");
    expect((await equipment.service.getUnit(unit.id))?.status).toBe("at_contractor");
    expect((await equipment.service.listOpenHandovers()).some((h) => h.id === ho.id)).toBe(true);
    const back = await equipment.service.returnFromContractor(ho.id, { actorId: tech.id });
    expect(back.status).toBe("returned");
    expect((await equipment.service.getUnit(unit.id))?.status).toBe("in_stock");

    await equipment.service.sendToContractor({ unitId: unit.id, contractorId: contractor.id, reason: "повторная субаренда", actorId: tech.id });
    await equipment.service.changeStatus(unit.id, "lost", tech.id, "потерян у подрядчика");
    const contractorLoss = (await equipment.service.listProblems()).find((problem) => problem.kind === "unit_lost" && problem.refs.unitId === unit.id);
    const openHandover = (await equipment.service.listOpenHandovers()).find((item) => item.unitId === unit.id);
    await equipment.service.returnFromContractor(openHandover!.id, { actorId: tech.id });
    expect((await equipment.service.listProblems()).some((problem) => problem.id === contractorLoss!.id)).toBe(false);

    // Journal recorded the whole cycle.
    const journal = (await equipment.service.getUnitJournal(unit.id)).map((j) => j.action);
    expect(journal).toEqual(expect.arrayContaining(["sent_to_repair", "back_from_repair", "sent_to_contractor", "back_from_contractor"]));
  });

  it("keeps contractor people, vehicles, and equipment as separate directory entities", async () => {
    const contractor = await wiring.equipment.service.createContractor({ name: `Directory ${Date.now()}` });
    const person = await wiring.contractors.service.createPerson({ contractorId:contractor.id, firstName:"Aleksandr", lastName:"Kravtsov", phone:"+381600000000", telegram:"@crew", documentNumber:"000065632", photoUrl:"https://example.test/photo.jpg" });
    const vehicle = await wiring.contractors.service.createVehicle({ contractorId:contractor.id, make:"Mini", model:"Cooper", color:"Blue", plateNumber:"BG 1125 GV" });
    const equipment = await wiring.contractors.service.createEquipment({ contractorId:contractor.id, name:"GrandMA3 Light", availableQty:2, defaultCostEUR:250 });

    expect((await wiring.contractors.service.listPeople(contractor.id)).find(item => item.id===person.id)?.documentNumber).toBe("000065632");
    expect((await wiring.contractors.service.listVehicles(contractor.id)).find(item => item.id===vehicle.id)?.plateNumber).toBe("BG 1125 GV");
    expect((await wiring.contractors.service.listEquipment(contractor.id)).find(item => item.id===equipment.id)?.availableQty).toBe(2);
  });

  it("updates Wing in the active estimate without replacing discounts or recalculating on schedule edits", async () => {
    const { projects, finance, equipment, billing } = wiring;
    const contractor = await equipment.service.createContractor({ name: "Wing " + Date.now() });
    const project = await projects.service.createProject({ clientId: (await projects.service.createClient({ name: "Drugstore QA" })).id, name: "Drugstore 20.12", startsAt: "2030-12-20T10:00:00Z", endsAt: "2030-12-22T10:00:00Z" });
    const item = await projects.service.addContractorItem({ projectId: project.id, contractorId: contractor.id, name: "Wing", kind: "equipment", qty: 1, pricingMode: "flat_total", priceEUR: 0, costEUR: 0 });
    const line = { section: "Equipment", name: "Wing", qty: 1, priceEUR: 0, costEUR: 0 };
    const [saved] = await finance.service.replaceProjectEstimateLines(project.id, [
      { ...line, source: "equipment", sourceRefId: item.id },
      { ...line, source: "manual" },
    ]);
    const version = await finance.service.createInvoiceVersion({
      projectId: project.id, number: "QA", documentTitle: "Wing", date: "2030-12-20", place: "Belgrade",
      clientName: "Drugstore", totalEUR: 0, currency: "EUR", lang: "RU",
      lines: [{ ...line, id: "wing", count: "1", comment: "" }], totalDiscountType: "percent",
      totalDiscountValue: 0, rentalPeriodDays: 2, templateId: "sever_a4", templateVersion: 1,
    });
    await projects.service.updateContractorItem(item.id, { priceEUR: 43.75, costEUR: 33.75 });
    expect(await billing.projectInvoice(project.id)).toMatchObject({ rentalEUR: 43.75, costEUR: 33.75 });
    expect(await finance.service.listProjectEstimateLines(project.id)).toMatchObject([
      { id: saved!.id, priceEUR: 43.75, costEUR: 33.75 }, line,
    ]);
    await finance.service.replaceProjectEstimateLines(project.id, [{ ...saved!, source: "contractor", priceEUR: 60, costEUR: 33.75, discountValue: 10, discountType: "percent" }]);
    await projects.service.updateContractorItem(item.id, { qty: 3, pricingMode: "per_day", priceEUR: 12, costEUR: 5 });
    expect(await billing.projectInvoice(project.id)).toMatchObject({ rentalEUR: 54, costEUR: 30 });
    const prior = await finance.service.listProjectEstimateLines(project.id);
    await projects.service.updateProject(project.id, { endsAt: "2030-12-23T10:00:00Z" });
    expect(await billing.projectInvoice(project.id)).toMatchObject({ rentalEUR: 54, costEUR: 30 });
    // A logistical date edit does not mutate estimate-line versions. Re-saving
    // the same commercial snapshot is therefore valid and must keep the
    // agreed amount instead of producing a hidden recalculation.
    await expect(finance.service.replaceProjectEstimateLines(project.id, prior, undefined, prior)).resolves.toHaveLength(prior.length);
    expect(await billing.projectInvoice(project.id)).toMatchObject({ rentalEUR: 54, costEUR: 30 });
    expect(await finance.service.listInvoiceVersions(project.id)).toEqual([version]);
    await finance.service.replaceProjectEstimateLines(project.id, [
      { ...saved!, source: "contractor", hidden: true }, { ...line, source: "manual", priceEUR: 81, costEUR: 12 },
    ]);
    await projects.service.updateContractorItem(item.id, { priceEUR: 99, costEUR: 9 });
    expect(await billing.projectInvoice(project.id)).toMatchObject({ rentalEUR: 81, costEUR: 12 });
    expect((await finance.service.listProjectEstimateLines(project.id))[0]).toMatchObject({ hidden: true, priceEUR: 0, costEUR: 0 });
  });

  it("creates a packaged contractor order from catalog and closes its independent turnover", async () => {
    const contractor=await wiring.equipment.service.createContractor({name:`Package supplier ${Date.now()}`});
    const warehouse=await wiring.contractors.service.createWarehouse({contractorId:contractor.id,name:"Zemun",address:"Industrijska 12",latitude:44.84,longitude:20.38,secretComment:"alarm 1234"});
    const fixture=await wiring.contractors.service.createEquipment({contractorId:contractor.id,name:"Beam 230",maxQty:4,dryRentalCostEUR:30,deliveredCostEUR:40,warehouseId:warehouse.id});
    const client=await wiring.projects.service.createClient({name:`Package client ${Date.now()}`});
    const project=await wiring.projects.service.createProject({name:"Supplier package",clientId:client.id,financeTracked:false});
    const deliveryAt=new Date(Date.now()+3_600_000).toISOString(),pickupAt=new Date(Date.now()+7_200_000).toISOString();

    await expect(wiring.projects.service.createContractorOrder({projectId:project.id,contractorId:contractor.id,warehouseId:warehouse.id,name:"Light package",fulfillmentMode:"dry_rental",supplierPriceEUR:150,clientPriceEUR:240,lines:[{catalogItemId:fixture.id,name:fixture.name,qty:5}]})).rejects.toThrow(/максимум 4/);
    const order=await wiring.projects.service.createContractorOrder({projectId:project.id,contractorId:contractor.id,warehouseId:warehouse.id,name:"Light package",fulfillmentMode:"contractor_delivery",supplierPriceEUR:150,clientPriceEUR:240,deliveryAt,pickupAt,lines:[{catalogItemId:fixture.id,name:fixture.name,qty:3}]});
    expect(order.lines).toEqual([expect.objectContaining({catalogItemId:fixture.id,qty:3,receivedAt:null,returnedAt:null})]);
    expect((await wiring.projects.service.listTimings(project.id)).filter(item=>item.title.includes("Light package"))).toHaveLength(2);
    expect((await wiring.billing.projectInvoice(project.id)).contractorCostEUR).toBe(150);
    await wiring.projects.service.setStatus(project.id, "cancelled");
    await expect(wiring.projects.service.setContractorOrderLineReceived(order.id, order.lines[0]!.id, true)).rejects.toThrow("нельзя проводить приёмку для отменённого проекта");
    await expect(wiring.projects.service.completeContractorOrderReceipt(order.id)).rejects.toThrow("нельзя проводить приёмку для отменённого проекта");
    await wiring.projects.service.setStatus(project.id, "draft");
    await pool.query(`UPDATE projects.projects SET status='awaiting_payment', warehouse_turnover_completed_at=now() WHERE id=$1`,[project.id]);
    await wiring.reconcileSettledProjects();
    expect((await wiring.projects.service.getProject(project.id))?.status).toBe("awaiting_payment");

    await wiring.projects.service.setContractorOrderLineReceived(order.id,order.lines[0]!.id,true);
    expect((await wiring.projects.service.completeContractorOrderReceipt(order.id)).receiptCompletedAt).toBeTruthy();
    await wiring.projects.service.setContractorOrderLineReturned(order.id,order.lines[0]!.id,true);
    expect((await wiring.projects.service.completeContractorOrderReturn(order.id)).returnCompletedAt).toBeTruthy();
    expect((await wiring.projects.service.listContractorItems(project.id)).find(item=>item.id===order.contractorItemId)?.returnedAt).toBeTruthy();
    await wiring.finance.service.replaceProjectEstimateLines(project.id, [{
      source: "equipment", sourceRefId: order.contractorItemId, section: "Equipment", name: order.name, qty: 3, priceEUR: 240, costEUR: 150,
    }]);
    for (const price of [43.75, 44]) {
      const changed = await wiring.projects.service.updateContractorOrder(order.id, {
        ...order, clientPriceEUR: price, supplierPriceEUR: 33.76,
      });
      expect(changed.lines[0]?.id).toBe(order.lines[0]!.id);
      expect(changed.returnCompletedAt).toBeTruthy();
      expect(await wiring.billing.projectInvoice(project.id)).toMatchObject({ rentalEUR: price, costEUR: 33.76, contractorCostEUR: 33.76 });
    }
    expect((await wiring.projects.service.getProject(project.id))?.status).toBe("completed");
  });

  it("technical plans: versioning clones elements and tracks the current version", async () => {
    const { plans, projects } = wiring;
    const client = await projects.service.createClient({ name: `Plan Client ${Date.now()}` });
    const project = await projects.service.createProject({
      name: "Plan Project",
      clientId: client.id,
      startsAt: new Date().toISOString(),
      endsAt: new Date(Date.now() + 86_400_000).toISOString(),
    });

    const plan = await plans.service.createPlan({ projectId: project.id, name: "Main stage" });
    expect(plan.version).toBe(1);
    expect(plan.isCurrent).toBe(true);

    await plans.service.addElement({ planId: plan.id, layer: "light", kind: "fixture", label: "MH1", x: 100, y: 80 });
    await plans.service.addElement({ planId: plan.id, layer: "sound", kind: "fixture", label: "U1", x: 50, y: 50 });

    const v2 = await plans.service.newVersion(plan.id);
    expect(v2.version).toBe(2);
    expect(v2.isCurrent).toBe(true);
    expect(v2.elements.length).toBe(2); // cloned

    // The current plan for the project is v2.
    const current = await plans.service.getCurrentPlan(project.id);
    expect(current?.id).toBe(v2.id);

    // Roll back to v1 → it becomes current, v2 not.
    const v1 = await plans.service.setCurrent(plan.id);
    expect(v1.isCurrent).toBe(true);
    expect((await plans.service.getCurrentPlan(project.id))?.version).toBe(1);

    // Move + delete element work.
    await plans.service.moveElements(plan.id, [{ id: v1.elements[0]!.id, x: 200, y: 150, rotation: 45 }]);
    const moved = await plans.service.getPlan(plan.id);
    const el = moved!.elements.find((e) => e.id === v1.elements[0]!.id)!;
    expect(el.x).toBe(200);
    expect(el.rotation).toBe(45);
  });

  it("plan cables: a new version remaps cable endpoints to the cloned elements", async () => {
    const { plans, projects } = wiring;
    const client = await projects.service.createClient({ name: `Cable Client ${Date.now()}` });
    const project = await projects.service.createProject({
      name: "Cable Project", clientId: client.id,
      startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const plan = await plans.service.createPlan({ projectId: project.id, name: "Cabled stage" });
    const a = await plans.service.addElement({ planId: plan.id, layer: "light", kind: "fixture", label: "MH1", x: 100, y: 80 });
    const b = await plans.service.addElement({ planId: plan.id, layer: "light", kind: "fixture", label: "MH2", x: 200, y: 80 });
    await plans.service.addElement({ planId: plan.id, layer: "dmx", kind: "cable", label: "DMX1", x: 150, y: 80, fromId: a.id, toId: b.id });

    const v2 = await plans.service.newVersion(plan.id);
    const cable = v2.elements.find((e) => e.kind === "cable")!;
    const ids = new Set(v2.elements.map((e) => e.id));
    // Endpoints point at the cloned elements in v2, not the originals from v1.
    expect(cable.fromId && ids.has(cable.fromId)).toBe(true);
    expect(cable.toId && ids.has(cable.toId)).toBe(true);
    expect(cable.fromId).not.toBe(a.id);
    expect(cable.toId).not.toBe(b.id);
  });

  it("plan bookings check stock, reject stale retries and change one row only", async () => {
    const { projects, equipment } = wiring;
    const client = await projects.service.createClient({name:"Plan check"});
    const startsAt="2031-09-10T10:00:00.000Z", endsAt="2031-09-10T13:00:00.000Z";
    const project = await projects.service.createProject({name:"Plan check",clientId:client.id,startsAt,endsAt});
    const type = await equipment.service.createType({name:"K-"+Date.now(),trackingMode:"serial"});
    const model = await equipment.service.createModel({typeId:type.id,name:"K10",unitCostEUR:1,dailyPriceEUR:1});
    for (let i=0;i<3;i++) await equipment.service.createUnit({modelId:model.id,assetTag:"plan-"+Date.now()+"-"+i});
    const input={projectId:project.id,modelId:model.id,startsAt,endsAt,reservationId:null,expectedTotal:0,expectedQty:0,add:1};
    const first=await projects.service.addPlanBooking(input);
    await expect(projects.service.addPlanBooking(input)).rejects.toThrow(/изменились/);
    const second=await projects.service.createReservation({...input,qty:1});
    const increase={...input,reservationId:second.id,expectedTotal:2,expectedQty:1};
    const results=await Promise.allSettled([projects.service.addPlanBooking(increase),projects.service.addPlanBooking(increase)]);
    expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    const rows=await projects.service.listReservations(project.id);
    expect(rows.find(r=>r.id===first.id)?.qty).toBe(1);
    expect(rows.find(r=>r.id===second.id)?.qty).toBe(2);
    await expect(projects.service.addPlanBooking({...increase,expectedTotal:3,expectedQty:2})).rejects.toThrow(/Свободно 0/);
  });

  it("technical plans reject corrupt geometry and connections and cascade dependent cables", async () => {
    const { plans, projects } = wiring;
    const client = await projects.service.createClient({ name: `Plan hardening ${Date.now()}` });
    const project = await projects.service.createProject({ name: "Hardened plan", clientId: client.id, startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 86_400_000).toISOString() });
    const otherProject = await projects.service.createProject({ name: "Other plan", clientId: client.id, startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 86_400_000).toISOString() });
    const plan = await plans.service.createPlan({ projectId: project.id, name: "Main", stageW: 400, stageH: 300 });
    const otherPlan = await plans.service.createPlan({ projectId: otherProject.id, name: "Other" });
    const fixture = await plans.service.addElement({ planId: plan.id, layer: "light", kind: "fixture", label: "BAR1", x: 50, y: 50, attrs: { dmxUniverse: 1, dmxAddress: 1, dmxChannels: 16, powerW: 240, requiredOutlets: 1 } });
    const power = await plans.service.addElement({ planId: plan.id, layer: "power", kind: "power", label: "PWR", x: 100, y: 100, attrs: { availableOutlets: 6, maxPowerW: 3500 } });
    const foreign = await plans.service.addElement({ planId: otherPlan.id, layer: "light", kind: "fixture", label: "FOREIGN", x: 20, y: 20 });

    await expect(plans.service.addElement({ planId: plan.id, layer: "light", kind: "fixture", label: "outside", x: 401, y: 10 })).rejects.toThrow(/пределах сцены/);
    await expect(plans.service.addElement({ planId: plan.id, layer: "light", kind: "fixture", label: "dmx overflow", x: 10, y: 10, attrs: { dmxAddress: 510, dmxChannels: 4 } })).rejects.toThrow(/512/);
    await expect(plans.service.addElement({ planId: plan.id, layer: "dmx", kind: "cable", label: "missing", x: 10, y: 10 })).rejects.toThrow(/обе точки/);
    await expect(plans.service.addElement({ planId: plan.id, layer: "dmx", kind: "cable", label: "self", x: 10, y: 10, fromId: fixture.id, toId: fixture.id })).rejects.toThrow(/самим собой/);
    await expect(plans.service.addElement({ planId: plan.id, layer: "light", kind: "cable", label: "wrong layer", x: 10, y: 10, fromId: fixture.id, toId: power.id })).rejects.toThrow(/слое DMX/);
    await expect(plans.service.addElement({ planId: plan.id, layer: "power", kind: "cable", label: "foreign", x: 10, y: 10, fromId: power.id, toId: foreign.id })).rejects.toThrow(/этому плану/);

    const cable = await plans.service.addElement({ planId: plan.id, layer: "power", kind: "cable", label: "Schuko", x: 75, y: 75, fromId: power.id, toId: fixture.id, attrs: { cableLengthM: 10, cableQuantity: 1 } });
    await expect(plans.service.updateElement(cable.id, { fromId: cable.id })).rejects.toThrow(/другому кабелю/);
    await expect(plans.service.moveElements(plan.id, [{ id: foreign.id, x: 20, y: 20 }])).rejects.toThrow(/другого плана/);
    await expect(plans.service.moveElements(plan.id, [{ id: fixture.id, x: 20, y: 20 }, { id: fixture.id, x: 30, y: 30 }])).rejects.toThrow(/более одного раза/);
    await expect(plans.service.updatePlan(plan.id, { stageW: 40 })).rejects.toThrow(/переместите элементы/);

    await expect(plans.service.setMounted(otherProject.id, fixture.id, true)).rejects.toThrow();
    await expect(plans.service.setMounted(project.id, power.id, true)).rejects.toThrow();
    expect((await plans.service.setMounted(project.id, fixture.id, true)).mounted).toBe(true);
    const version = await plans.service.newVersion(plan.id);
    await expect(plans.service.setMounted(project.id, fixture.id, false)).rejects.toThrow();
    expect(version.elements.find((element) => element.label === "BAR1")?.attrs).toMatchObject({ dmxAddress: 1, powerW: 240 });
    const versionFixture = version.elements.find((element) => element.label === "BAR1")!;
    expect(versionFixture.mounted).toBe(true);
    expect((await plans.service.setMounted(project.id, versionFixture.id, false)).mounted).toBe(false);
    await plans.service.deleteElement(versionFixture.id);
    const afterDelete = await plans.service.getPlan(version.id);
    expect(afterDelete?.elements.some((element) => element.fromId === versionFixture.id || element.toId === versionFixture.id)).toBe(false);
  });

  it("timing assignees: whole timing vs only-my-events filtering", async () => {
    const { projects } = wiring;
    const alice = await makeTech("Alice Timing");
    const bob = await makeTech("Bob Timing");
    const client = await projects.service.createClient({ name: `Timing ${Date.now()}` });
    const project = await projects.service.createProject({
      name: "Timing Project", clientId: client.id,
      startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const t1 = await projects.service.addTiming({
      projectId: project.id, title: "Монтаж", startsAt: new Date().toISOString(),
      endsAt: new Date(Date.now() + 3_600_000).toISOString(), assigneeIds: [alice.id],
    });
    await projects.service.addTiming({
      projectId: project.id, title: "Саундчек", startsAt: new Date(Date.now() + 3_600_000).toISOString(),
      endsAt: new Date(Date.now() + 7_200_000).toISOString(), assigneeIds: [bob.id],
    });

    const all = await projects.service.listTimings(project.id);
    expect(all.length).toBe(2);
    expect(all.find((t) => t.id === t1.id)?.assigneeIds).toEqual([alice.id]);

    const onlyAlice = await projects.service.listTimings(project.id, { forUserId: alice.id });
    expect(onlyAlice.map((t) => t.title)).toEqual(["Монтаж"]);

    // Re-assigning both to a block makes it visible to both.
    await projects.service.setTimingAssignees(t1.id, [alice.id, bob.id]);
    const bobView = await projects.service.listTimings(project.id, { forUserId: bob.id });
    expect(bobView.some((t) => t.id === t1.id)).toBe(true);
  });

  it("timing roles include empty roles and derive their engagement window", async () => {
    const { projects } = wiring;
    const client = await projects.service.createClient({ name: `Timing roles ${Date.now()}` });
    const project = await projects.service.createProject({
      name: "Role timing project", clientId: client.id,
      startsAt: "2026-10-20T08:00:00.000Z", endsAt: "2026-10-22T20:00:00.000Z",
    });
    const role = await projects.service.createProjectRole({
      projectId: project.id, title: "Свет", requiredCount: 2,
    });
    const later = await projects.service.addTiming({
      projectId: project.id, title: "Демонтаж",
      startsAt: "2026-10-22T18:00:00.000Z", endsAt: "2026-10-22T20:00:00.000Z",
      roleIds: [role.id],
    });
    const earlier = await projects.service.addTiming({
      projectId: project.id, title: "Монтаж",
      startsAt: "2026-10-20T10:00:00.000Z", endsAt: "2026-10-20T13:00:00.000Z",
    });
    await projects.service.setTimingRoles(earlier.id, [role.id]);

    expect(await projects.service.listTimings(project.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: later.id, roleIds: [role.id], assigneeIds: [] }),
      expect.objectContaining({ id: earlier.id, roleIds: [role.id], assigneeIds: [] }),
    ]));
    expect(await projects.service.listProjectRoles(project.id)).toEqual([
      expect.objectContaining({
        id: role.id,
        startsAt: null,
        endsAt: null,
        effectiveStartsAt: "2026-10-20T10:00:00.000Z",
        effectiveEndsAt: "2026-10-22T20:00:00.000Z",
        timingSource: "events",
      }),
    ]);

    await projects.service.updateProjectRole(role.id, {
      startsAt: "2026-10-21T09:00:00.000Z", endsAt: "2026-10-21T17:00:00.000Z",
    });
    expect((await projects.service.listProjectRoles(project.id))[0]).toEqual(expect.objectContaining({
      effectiveStartsAt: "2026-10-21T09:00:00.000Z", timingSource: "manual",
    }));
    await projects.service.updateProjectRole(role.id, { startsAt: null, endsAt: null });
    expect((await projects.service.listProjectRoles(project.id))[0]).toEqual(expect.objectContaining({
      effectiveStartsAt: "2026-10-20T10:00:00.000Z", timingSource: "events",
    }));

    const roleMember = await makeTech("Role timing member");
    await projects.service.addAssignment({ projectId: project.id, roleId: role.id, userId: roleMember.id });
    expect((await projects.service.listTimings(project.id, { forUserId: roleMember.id })).map((timing) => timing.id)).toEqual([
      earlier.id,
      later.id,
    ]);
  });

  it("invitations: invite → accept/decline via the bot handler path", async () => {
    const { projects } = wiring;
    const inviter = await makeTech("Inviter");
    const guest = await makeTech("Guest");
    const stranger = await makeTech("Stranger");
    const client = await projects.service.createClient({ name: `Invite ${Date.now()}` });
    const project = await projects.service.createProject({
      name: "Invite Project", clientId: client.id,
      startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 86_400_000).toISOString(),
    });

    const role = await projects.service.createProjectRole({ projectId: project.id, title: "Световик", requiredCount: 1, rateEUR: 150 });
    const invited = await projects.service.addAssignment({
      projectId: project.id, roleId: role.id, userId: guest.id, invite: true, invitedByUserId: inviter.id,
    });
    expect(invited.status).toBe("invited");
    expect(invited.roleId).toBe(role.id);
    expect(invited.rateEUR).toBe(150);
    // Pending invite isn't "my project" yet.
    expect((await projects.service.listProjectsForUser(guest.id)).some((p) => p.id === project.id)).toBe(false);

    // Someone else can't answer for the guest.
    await expect(projects.service.respondToInvite(invited.id, true, stranger.id)).rejects.toThrow();

    const accepted = await projects.service.respondToInvite(invited.id, true, guest.id);
    expect(accepted.status).toBe("accepted");
    expect(accepted.respondedAt).toBeTruthy();
    // Now it shows up as the guest's project.
    expect((await projects.service.listProjectsForUser(guest.id)).some((p) => p.id === project.id)).toBe(true);
  });

  it("project roles: one staffing slot can have several candidates and one planned cost", async () => {
    const { projects, billing } = wiring;
    const inviter = await makeTech("Role Inviter");
    const first = await makeTech("Role First");
    const second = await makeTech("Role Second");
    const client = await projects.service.createClient({ name: `Role ${Date.now()}` });
    const project = await projects.service.createProject({
      name: "Role Project", clientId: client.id,
      startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const role = await projects.service.createProjectRole({ projectId: project.id, title: "Шеф монтажа", requiredCount: 1, rateEUR: 200 });

    const a = await projects.service.addAssignment({ projectId: project.id, roleId: role.id, userId: first.id, invite: true, invitedByUserId: inviter.id });
    const b = await projects.service.addAssignment({ projectId: project.id, roleId: role.id, userId: second.id, invite: true, invitedByUserId: inviter.id });
    expect((await billing.projectInvoice(project.id)).laborEUR).toBe(200);

    await projects.service.respondToInvite(a.id, true, first.id);
    expect((await projects.service.getAssignment(b.id))?.status).toBe("cancelled");
    expect((await billing.projectInvoice(project.id)).laborEUR).toBe(200);
    await expect(projects.service.addAssignment({ projectId: project.id, roleId: role.id, userId: second.id, invite: true, invitedByUserId: inviter.id })).rejects.toThrow();
  });

  it("project roles: a person can accept several distinct roles", async () => {
    const { projects } = wiring;
    const inviter = await makeTech("Multi Role Inviter");
    const person = await makeTech("Multi Role Person");
    const client = await projects.service.createClient({ name: `Multi Role ${Date.now()}` });
    const project = await projects.service.createProject({
      name: "Multi Role Project", clientId: client.id,
      startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const chief = await projects.service.createProjectRole({ projectId: project.id, title: "Шеф монтажа", requiredCount: 1, rateEUR: 200 });
    const tech = await projects.service.createProjectRole({ projectId: project.id, title: "Монтажник", requiredCount: 1, rateEUR: 100 });
    const a = await projects.service.addAssignment({ projectId: project.id, roleId: chief.id, userId: person.id, invite: true, invitedByUserId: inviter.id });
    const b = await projects.service.addAssignment({ projectId: project.id, roleId: tech.id, userId: person.id, invite: true, invitedByUserId: inviter.id });

    await projects.service.respondToInvite(a.id, true, person.id);
    await projects.service.respondToInvite(b.id, true, person.id);
    expect((await projects.service.getAssignment(a.id))?.status).toBe("accepted");
    expect((await projects.service.getAssignment(b.id))?.status).toBe("accepted");
    expect((await projects.service.listProjectsForUser(person.id)).filter((p) => p.id === project.id)).toHaveLength(1);
  });

  it("project roles: direct additions cannot overfill and reducing seats cancels pending invites", async () => {
    const { projects, billing } = wiring;
    const inviter = await makeTech("Seats Inviter");
    const first = await makeTech("Seats First");
    const second = await makeTech("Seats Second");
    const third = await makeTech("Seats Third");
    const client = await projects.service.createClient({ name: `Seats ${Date.now()}` });
    const project = await projects.service.createProject({
      name: "Seats Project", clientId: client.id,
      startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    const role = await projects.service.createProjectRole({ projectId: project.id, title: "Монтажник", requiredCount: 2, rateEUR: 100 });

    await projects.service.addAssignment({ projectId: project.id, roleId: role.id, userId: first.id });
    await projects.service.addAssignment({ projectId: project.id, roleId: role.id, userId: second.id });
    await expect(projects.service.addAssignment({ projectId: project.id, roleId: role.id, userId: third.id })).rejects.toThrow();
    expect((await billing.projectInvoice(project.id)).laborEUR).toBe(200);

    const reserve = await projects.service.createProjectRole({ projectId: project.id, title: "Резерв", requiredCount: 2, rateEUR: 80 });
    const pending = await projects.service.addAssignment({ projectId: project.id, roleId: reserve.id, userId: third.id, invite: true, invitedByUserId: inviter.id });
    await projects.service.updateProjectRole(reserve.id, { requiredCount: 1 });
    expect((await projects.service.getAssignment(pending.id))?.status).toBe("invited");

    await projects.service.addAssignment({ projectId: project.id, roleId: reserve.id, userId: inviter.id });
    expect((await projects.service.getAssignment(pending.id))?.status).toBe("cancelled");
    expect((await billing.projectInvoice(project.id)).laborEUR).toBe(280);
  });

  it("links manual cash once without duplicating an estimate cost", async () => {
    const { projects, billing, finance: { service } } = wiring;
    const actor = await makeTech("Link operator");
    const client = await projects.service.createClient({ name: randomUUID() });
    const project = await projects.service.createProject({ name: "Link", clientId: client.id,
      startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 3600000).toISOString() });
    await service.replaceProjectEstimateLines(project.id, [{ source: "manual", section: "Test", name: "Test", qty: 1, priceEUR: 100, costEUR: 30 }]);
    const account = await service.createAccount({ name: randomUUID(), currency: "EUR" });
    const input = { accountId: account.id, kind: "expense" as const, category: "other" as const, amount: 30, currency: "EUR" as const, createdByUserId: actor.id };
    const original = await service.createTransaction(input);
    const link = { expectedProjectId: null, expectedUpdatedAt: null, projectId: project.id, includedInEstimate: true };
    const linked = await service.linkTransactionProject(original.id, link, actor.id);
    expect(linked).toMatchObject({ id: original.id, createdAt: original.createdAt, amountEUR: 30, projectId: project.id });
    expect((await billing.projectInvoice(project.id)).profitEUR).toBe(70);
    await expect(service.linkTransactionProject(original.id, link, actor.id)).rejects.toThrow("изменилась");
    await service.linkTransactionProject(original.id, { ...link, expectedProjectId: project.id,
      expectedUpdatedAt: linked.updatedAt, includedInEstimate: false }, actor.id);
    expect((await billing.projectInvoice(project.id)).profitEUR).toBe(40);
    expect((await service.listAccounts()).find(a => a.id === account.id)?.balance).toBe(-30);
    const debt = await service.createTransaction({ ...input, kind: "income", projectId: project.id, category: "debt_settlement" });
    await expect(service.linkTransactionProject(debt.id, link, actor.id)).rejects.toThrow("источником");
  });

  it("project invoice: rental billed from reservations, costs from crew rates", async () => {
    const { projects, equipment, billing } = wiring;
    const guest = await makeTech("Invoice Crew");
    const client = await projects.service.createClient({ name: `Invoice ${Date.now()}` });
    const startTime = Date.now();
    const start = new Date(startTime).toISOString();
    const end = new Date(startTime + 2 * 86_400_000).toISOString(); // 2 days
    const project = await projects.service.createProject({ name: "Invoice Project", clientId: client.id, startsAt: start, endsAt: end });

    const type = await equipment.service.createType({ name: `INV-${Date.now()}`, trackingMode: "serial" });
    const model = await equipment.service.createModel({ typeId: type.id, subtype: "Световой прибор", name: "Inv Fixture", unitCostEUR: 500, dailyPriceEUR: 100 });
    expect(model.subtype).toBe("Световой прибор");
    await projects.service.createReservation({ projectId: project.id, modelId: model.id, qty: 2, startsAt: start, endsAt: end });
    const reserve = await projects.service.createReservation({ projectId: project.id, modelId: model.id, qty: 1, isReserve: true, startsAt: start, endsAt: end });
    expect(reserve.isReserve).toBe(true);
    const role = await projects.service.createProjectRole({ projectId: project.id, title: "Свет", requiredCount: 1, rateEUR: 150 });
    await projects.service.addAssignment({ projectId: project.id, roleId: role.id, userId: guest.id });

    const inv = await billing.projectInvoice(project.id);
    expect(inv.days).toBe(2);
    expect(inv.rentalEUR).toBe(550); // 100 €/сут × 2 шт × 2 сут + crew 150
    expect(inv.rentalLines).toHaveLength(2); // equipment + crew; reserve gear is not billed
    expect(inv.rentalLines).toContainEqual(expect.objectContaining({ label: "Световой прибор Inv Fixture" }));
    expect(inv.invoiceEUR).toBe(550);
    expect(inv.laborEUR).toBe(150);
    expect(inv.costEUR).toBe(150);
    expect(inv.profitEUR).toBe(400);
    expect(inv.dueEUR).toBe(550); // nothing paid yet

    // Add contractor (subrent) gear: billed to the client, costs us money owed.
    const contractor = await equipment.service.createContractor({ name: `Sub ${Date.now()}` });
    const contractorItem = await projects.service.addContractorItem({ projectId: project.id, contractorId: contractor.id, name: "Sub MH", qty: 2, priceEUR: 80, costEUR: 50 });
    const inv2 = await billing.projectInvoice(project.id);
    expect(inv2.rentalEUR).toBe(870); // 400 + 150 crew + 80×2×2 days contractor
    expect(inv2.contractorCostEUR).toBe(200); // 50×2×2 days
    expect(inv2.costEUR).toBe(350); // 150 labor + 200 contractor
    expect(inv2.profitEUR).toBe(520); // 870 − 350
    const owed = await projects.service.contractorDebts();
    expect(owed.find((d) => d.contractorId === contractor.id)?.debtEUR).toBe(200);
    expect((await projects.service.setContractorItemsBooked(project.id, contractor.id, true))[0]?.booked).toBe(true);
    expect((await projects.service.returnContractorItems(project.id, contractor.id))[0]?.returnedAt).not.toBeNull();
    expect((await projects.service.setContractorItemsPaid(project.id, contractor.id, true))[0]?.paidAt).not.toBeNull();
    expect((await projects.service.contractorDebts()).find((d) => d.contractorId === contractor.id)).toBeUndefined();
    expect((await projects.service.listContractorItems(project.id)).find((item) => item.id === contractorItem.id)?.paidAt).not.toBeNull();
  });

  it("removes a deleted reservation from the stored project economics", async () => {
    const { projects, equipment, finance, billing } = wiring;
    const client = await projects.service.createClient({ name: `Delete estimate ${Date.now()}` });
    const startsAt = new Date().toISOString();
    const endsAt = new Date(Date.now() + 86_400_000).toISOString();
    const project = await projects.service.createProject({ name: "Delete estimate project", clientId: client.id, startsAt, endsAt });
    const type = await equipment.service.createType({ name: `Delete estimate type ${Date.now()}`, trackingMode: "serial" });
    const model = await equipment.service.createModel({ typeId: type.id, name: "Deleted fixture", unitCostEUR: 100, dailyPriceEUR: 25 });
    const reservation = await projects.service.createReservation({ projectId: project.id, modelId: model.id, qty: 1, startsAt, endsAt });
    await finance.service.replaceProjectEstimateLines(project.id, [{
      source: "equipment", sourceRefId: reservation.id, section: "Свет", name: "Deleted fixture", qty: 1, priceEUR: 25, costEUR: 0,
    }]);

    await projects.service.deleteReservation(reservation.id);

    expect(await finance.service.listProjectEstimateLines(project.id)).toEqual([]);
    expect((await billing.projectInvoice(project.id)).rentalLines).toEqual([]);
  });

  it("allows deleting an assigned reservation after every operation mark is cleared", async () => {
    const { projects, equipment } = wiring;
    const actor = await makeTech(`Reservation clear ${Date.now()}`);
    const client = await projects.service.createClient({ name: `Reservation clear client ${Date.now()}` });
    const startsAt = new Date().toISOString();
    const endsAt = new Date(Date.now() + 86_400_000).toISOString();
    const project = await projects.service.createProject({ name: "Reservation clear project", clientId: client.id, startsAt, endsAt });
    const type = await equipment.service.createType({ name: `Reservation clear type ${Date.now()}`, trackingMode: "serial" });
    const model = await equipment.service.createModel({ typeId: type.id, name: "Reservation clear fixture", unitCostEUR: 10, dailyPriceEUR: 2 });
    const unit = await equipment.service.createUnit({ modelId: model.id, assetTag: `CLEAR-${Date.now()}` });
    const reservation = await projects.service.createReservation({ projectId: project.id, modelId: model.id, qty: 1, startsAt, endsAt });
    await projects.service.resolveReservation(reservation.id, [unit.id]);
    await projects.service.setOperationUnitMark({ projectId: project.id, stage: "prep", unitId: unit.id, status: "ready", actorId: actor.id });

    await expect(projects.service.deleteReservation(reservation.id)).rejects.toThrow(/отметки на этапах/);
    await projects.service.clearOperationUnitMark({ projectId: project.id, stage: "prep", unitId: unit.id, status: "ready" });
    await expect(projects.service.deleteReservation(reservation.id)).resolves.toBeUndefined();
    expect(await projects.service.listReservations(project.id)).toEqual([]);
  });

  it("edits a unit assignment and the shared model/type data", async () => {
    const suffix = `${Date.now()}-${Math.random()}`;
    const firstType = await wiring.equipment.service.createType({ name: `Edit source ${suffix}`, trackingMode: "serial" });
    const secondType = await wiring.equipment.service.createType({ name: `Edit target ${suffix}`, trackingMode: "serial" });
    const firstModel = await wiring.equipment.service.createModel({ typeId: firstType.id, name: `Old model ${suffix}`, unitCostEUR: 100, dailyPriceEUR: 10 });
    const secondModel = await wiring.equipment.service.createModel({ typeId: secondType.id, name: `Second model ${suffix}`, unitCostEUR: 200, dailyPriceEUR: 20 });
    const unit = await wiring.equipment.service.createUnit({ modelId: firstModel.id, assetTag: `EDIT-${suffix}` });

    const editedModel = await wiring.equipment.service.updateModel(firstModel.id, { typeId: secondType.id, name: `Updated model ${suffix}`, manufacturer: "SEVER Test", unitCostEUR: 150, dailyPriceEUR: 15 });
    expect(editedModel.typeId).toBe(secondType.id);
    expect(editedModel.name).toContain("Updated model");
    expect(editedModel.manufacturer).toBe("SEVER Test");

    const editedUnit = await wiring.equipment.service.updateUnit(unit.id, { modelId: secondModel.id, serial: "SERIAL-EDITED", notes: "Проверено" });
    expect(editedUnit.modelId).toBe(secondModel.id);
    expect(editedUnit.serial).toBe("SERIAL-EDITED");
    expect(editedUnit.notes).toBe("Проверено");
  });

  it("keeps optional hierarchical storage zones consistent for units and counted stock", async () => {
    const suffix=String(Date.now());
    const warehouse=await wiring.equipment.service.createWarehouse({name:`Zone warehouse ${suffix}`});
    const room=await wiring.equipment.service.createStorageZone({warehouseId:warehouse.id,name:"Room",code:`R-${suffix}`,kind:"room"});
    const shelf=await wiring.equipment.service.createStorageZone({warehouseId:warehouse.id,parentId:room.id,name:"Shelf",code:`S-${suffix}`,kind:"shelf"});
    const type=await wiring.equipment.service.createType({name:`Zone serial ${suffix}`,trackingMode:"serial"});
    const model=await wiring.equipment.service.createModel({typeId:type.id,name:`Zone model ${suffix}`,unitCostEUR:1,dailyPriceEUR:1});
    const unit=await wiring.equipment.service.createUnit({modelId:model.id,assetTag:`ZONE-${suffix}`,warehouseId:warehouse.id,zoneId:shelf.id});
    expect(unit.zoneId).toBe(shelf.id);
    const zoneActor=await makeTech(`Zone tech ${suffix}`);
    const moved=await wiring.equipment.service.transferUnit(unit.id,warehouse.id,zoneActor.id,"same warehouse, other address",room.id);
    expect(moved.zoneId).toBe(room.id);
    await expect(wiring.equipment.service.updateStorageZone(room.id,{parentId:shelf.id})).rejects.toThrow(/циклическую/);
    const otherWarehouse=await wiring.equipment.service.createWarehouse({name:`Other zone warehouse ${suffix}`});
    const foreignZone=await wiring.equipment.service.createStorageZone({warehouseId:otherWarehouse.id,name:"Foreign",code:`F-${suffix}`,kind:"rack"});
    await expect(wiring.equipment.service.updateUnit(unit.id,{zoneId:foreignZone.id})).rejects.toThrow(/не относится/);
    await expect(wiring.equipment.service.transferUnit(unit.id,warehouse.id,zoneActor.id,"same address",room.id)).rejects.toThrow(/другой склад или зону/);

    const cableType=await wiring.equipment.service.createType({name:`Zone cables ${suffix}`,trackingMode:"cable"});
    const cable=await wiring.equipment.service.createModel({typeId:cableType.id,name:`Zone cable ${suffix}`,unitCostEUR:1,dailyPriceEUR:1,attrs:{cableType:"DMX",lengthM:5,sideAConnector:"XLR5",sideAQty:1,sideBConnector:"XLR5",sideBQty:1}});
    const stock=await wiring.equipment.service.setModelStockTotal(cable.id,12,warehouse.id,shelf.id);
    expect(stock.zoneId).toBe(shelf.id);
    expect(stock.total).toBe(12);
  });

  it("raises and resolves a non-blocking kit completeness problem", async () => {
    const suffix=String(Date.now());
    const actor=await makeTech(`Kit tech ${suffix}`);
    const serialType=await wiring.equipment.service.createType({name:`Kit serial ${suffix}`,trackingMode:"serial"});
    const qtyType=await wiring.equipment.service.createType({name:`Kit qty ${suffix}`,trackingMode:"quantity"});
    const router=await wiring.equipment.service.createModel({typeId:serialType.id,name:`Router ${suffix}`,unitCostEUR:1,dailyPriceEUR:1});
    const power=await wiring.equipment.service.createModel({typeId:qtyType.id,name:`Power ${suffix}`,unitCostEUR:1,dailyPriceEUR:1});
    await wiring.equipment.service.setModelStockTotal(power.id,10);
    const mixer=await wiring.equipment.service.createModel({typeId:serialType.id,name:`Mixer ${suffix}`,unitCostEUR:1,dailyPriceEUR:1,requiredComponentModelIds:[router.id,power.id]});
    const mixerUnit=await wiring.equipment.service.createUnit({modelId:mixer.id,assetTag:`MIX-${suffix}`});
    const routerUnit=await wiring.equipment.service.createUnit({modelId:router.id,assetTag:`RTR-${suffix}`});
    const client=await wiring.projects.service.createClient({name:`Kit client ${suffix}`});
    const project=await wiring.projects.service.createProject({name:`Kit project ${suffix}`,clientId:client.id,startsAt:new Date().toISOString(),endsAt:new Date(Date.now()+3600000).toISOString()});
    await wiring.equipment.service.issueUnits({projectId:project.id,unitIds:[mixerUnit.id],actorId:actor.id});
    expect((await wiring.equipment.service.listProblems()).some(p=>p.kind==="kit_incomplete"&&p.refs.projectId===project.id)).toBe(true);
    await wiring.equipment.service.issueUnits({projectId:project.id,unitIds:[routerUnit.id],actorId:actor.id});
    await wiring.equipment.service.issueQuantity({projectId:project.id,modelId:power.id,qty:1,actorId:actor.id});
    expect((await wiring.equipment.service.listProblems()).some(p=>p.kind==="kit_incomplete"&&p.refs.projectId===project.id)).toBe(false);
    await wiring.equipment.service.returnQuantity({projectId:project.id,modelId:power.id,qty:1,actorId:actor.id});
    expect((await wiring.equipment.service.listProblems()).some(p=>p.kind==="kit_incomplete"&&p.refs.projectId===project.id)).toBe(true);
    await wiring.equipment.service.issueQuantity({projectId:project.id,modelId:power.id,qty:1,actorId:actor.id});
    await wiring.equipment.service.returnUnits({projectId:project.id,returnedUnitIds:[mixerUnit.id,routerUnit.id],expectedUnitIds:[mixerUnit.id,routerUnit.id],actorId:actor.id});
    expect((await wiring.equipment.service.listProblems()).some(p=>p.kind==="kit_incomplete"&&p.refs.projectId===project.id)).toBe(false);
  });

  it("catalog keeps packaging conversions and effective recipe versions", async () => {
    const suffix = Date.now();
    const rum = await wiring.catalog.service.createItem({ sku: `RUM-${suffix}`, name: "Rum", kind: "product", baseUnit: "l" });
    const cola = await wiring.catalog.service.createItem({ sku: `COLA-${suffix}`, name: "Cola", kind: "product", baseUnit: "l" });
    const drink = await wiring.catalog.service.createItem({ sku: `DRINK-${suffix}`, name: "Rum & Cola", kind: "item", baseUnit: "serving" });
    const bottle = await wiring.catalog.service.addPackaging(rum.id, { name: "Bottle 0.7 l", coefficient: 0.7, barcode: `BAR-${suffix}`, supplierCode: null, active: true });
    expect(bottle.coefficient).toBe(0.7);
    const recipe = await wiring.catalog.service.createRecipe(drink.id, {
      version: 1, validFrom: new Date().toISOString(), validTo: null, outputQty: 1, outputUnit: "serving", technology: null,
      lines: [
        { ingredientItemId: rum.id, unit: "l", grossQty: 0.05, netQty: 0.05, baseQty: 0.05 },
        { ingredientItemId: cola.id, unit: "l", grossQty: 0.15, netQty: 0.15, baseQty: 0.15 },
      ],
    });
    expect(recipe.lines).toHaveLength(2);
    expect((await wiring.catalog.service.listRecipes(drink.id))[0]?.version).toBe(1);
  });

  it("operation documents persist draft, post and reversal lifecycle", async () => {
    const tech = await makeTech("Document Tech");
    const type = await wiring.equipment.service.createType({ name: `DOC-${Date.now()}`, trackingMode: "serial" });
    const model = await wiring.equipment.service.createModel({ typeId: type.id, name: "Document Fixture", unitCostEUR: 100, dailyPriceEUR: 10 });
    const unit = await wiring.equipment.service.createUnit({ modelId: model.id, assetTag: `DOC-U-${Date.now()}` });
    const client = await wiring.projects.service.createClient({ name: `Document Client ${Date.now()}` });
    const project = await wiring.projects.service.createProject({ name: "Document Project", clientId: client.id, startsAt: new Date().toISOString(), endsAt: new Date(Date.now() + 86_400_000).toISOString() });
    await wiring.projects.service.setOperationStage(project.id, "pickup", tech.id);
    const originalDocumentAt = "2026-08-12T10:15:00.000Z";
    const draft = await wiring.operations.service.create({ kind: "issue", projectId: project.id, unitIds: [unit.id] }, tech.id, originalDocumentAt);
    expect(draft.status).toBe("draft");
    expect(draft.documentAt).toBe(originalDocumentAt);
    expect(draft.version).toBe(1);
    const edited=await wiring.operations.service.update(draft.id,{kind:"issue",projectId:project.id,unitIds:[unit.id],note:"Проверено перед выдачей"},tech.id);
    expect(edited.version).toBe(2);
    expect(edited.payload.note).toBe("Проверено перед выдачей");
    expect((await wiring.operations.service.history(draft.id)).map(item=>item.action)).toEqual(["edited","created"]);
    expect((await wiring.equipment.service.getUnit(unit.id))?.status).toBe("in_stock");
    const posted = await wiring.operations.service.post(draft.id, tech.id);
    expect(posted.status).toBe("posted");
    expect(posted.version).toBe(3);
    expect((await wiring.equipment.service.getUnit(unit.id))?.status).toBe("on_project");
    const correctedDocumentAt = "2026-08-12T11:45:00.000Z";
    const corrected = await wiring.operations.service.update(draft.id, { ...posted.payload, note: "Уточнено после проведения" }, tech.id, correctedDocumentAt);
    expect(corrected.status).toBe("posted");
    expect(corrected.documentAt).toBe(correctedDocumentAt);
    expect(corrected.payload.note).toBe("Уточнено после проведения");
    expect((await wiring.equipment.service.getUnit(unit.id))?.status).toBe("on_project");
    await expect(wiring.operations.service.update(draft.id, { kind: "issue", projectId: project.id, unitIds: [] }, tech.id)).rejects.toThrow(/только дату и комментарий/);
    const reversed = await wiring.operations.service.reverse(draft.id, tech.id);
    expect(reversed.status).toBe("reversed");
    expect((await wiring.operations.service.history(draft.id)).map(item=>item.action)).toEqual(["reversed","edited","posted","edited","created"]);
    expect((await wiring.equipment.service.getUnit(unit.id))?.status).toBe("in_stock");
    await expect(wiring.operations.service.post(draft.id, tech.id)).rejects.toThrow(/only draft/);

    // Legacy direct issues (created before Operations became mandatory) can be
    // recovered with a normal return document, preserving the journal.
    await wiring.equipment.service.issueUnits({ projectId: project.id, unitIds: [unit.id], actorId: tech.id, note: "legacy direct issue" });
    const recovery = await wiring.operations.service.create({ kind: "return", projectId: project.id, expectedUnitIds: [unit.id], returnedUnitIds: [unit.id] }, tech.id);
    await wiring.operations.service.post(recovery.id, tech.id);
    expect((await wiring.equipment.service.getUnit(unit.id))?.status).toBe("in_stock");

    await expect(wiring.operations.service.reverseReturn(project.id, unit.id, tech.id)).rejects.toThrow(/этапе «Возврат»/);
    await wiring.projects.service.setOperationStage(project.id, "return", tech.id);
    await wiring.projects.service.setOperationUnitMark({ projectId: project.id, stage: "return", unitId: unit.id, status: "returned", actorId: tech.id });
    await wiring.operations.service.reverseReturn(project.id, unit.id, tech.id);
    expect((await wiring.equipment.service.getUnit(unit.id))?.status).toBe("on_project");
    expect((await wiring.projects.service.listOperationUnitMarks(project.id)).some(mark => mark.unitId === unit.id && mark.stage === "return" && mark.status === "returned")).toBe(false);
    expect((await wiring.equipment.service.getUnitJournal(unit.id)).at(-1)).toEqual(expect.objectContaining({
      action: "return_reversed",
      projectId: project.id,
      fromStatus: "in_stock",
      toStatus: "on_project",
      note: "Отмена возврата · этап: Возврат [return]",
    }));
    await wiring.operations.service.reverseReturn(project.id, unit.id, tech.id);
    expect((await wiring.equipment.service.getUnitJournal(unit.id)).filter(entry => entry.action === "return_reversed")).toHaveLength(1);
    expect((await wiring.equipment.service.projectTurnoverReview(project.id)).find(entry => entry.unitId === unit.id)?.outcome).toBe("missing");

    const quantityType = await wiring.equipment.service.createType({ name: `DOC-Q-${Date.now()}`, trackingMode: "quantity" });
    const quantityModel = await wiring.equipment.service.createModel({ typeId: quantityType.id, name: "Document Cable", unitCostEUR: 1, dailyPriceEUR: 1 });
    await wiring.equipment.service.setModelStockTotal(quantityModel.id, 10);
    await wiring.projects.service.setOperationStage(project.id, "pickup", tech.id);
    const quantityIssue = await wiring.operations.service.create({ kind: "issue", projectId: project.id, unitIds: [], quantityLines: [{ modelId: quantityModel.id, qty: 4 }] }, tech.id);
    await wiring.operations.service.post(quantityIssue.id, tech.id);
    expect((await wiring.equipment.service.modelStock(quantityModel.id)).inStock).toBe(6);
    const quantityReturn = await wiring.operations.service.create({ kind: "return", projectId: project.id, expectedUnitIds: [], returnedUnitIds: [], quantityLines: [{ modelId: quantityModel.id, qty: 4 }] }, tech.id);
    await wiring.operations.service.post(quantityReturn.id, tech.id);
    expect((await wiring.equipment.service.modelStock(quantityModel.id)).inStock).toBe(10);
  });

  it("packs counted Operations equipment without issuing it from the warehouse", async () => {
    const actor = await makeTech("Counted preparation");
    const type = await wiring.equipment.service.createType({ name: `PREP-${randomUUID()}`, trackingMode: "cable", reservationAssignmentMode: "operations" });
    const model = await wiring.equipment.service.createModel({ typeId: type.id, name: "DMX Terminator XLR3 120 Ω", unitCostEUR: 1, dailyPriceEUR: 1 });
    await wiring.equipment.service.setModelStockTotal(model.id, 5);
    const client = await wiring.projects.service.createClient({ name: "Prep test client" });
    const project = await wiring.projects.service.createProject({ name: "Prep test", clientId: client.id });
    const other = await wiring.projects.service.createProject({ name: "Separate project", clientId: client.id });
    const reservation = await wiring.projects.service.createReservation({ projectId: project.id, modelId: model.id, qty: 5 });
    const setPacked = (qty: number) => wiring.projects.service.setReservationPackedQuantity(project.id, reservation.id, qty);
    await expect(wiring.projects.service.setReservationPackedQuantity(other.id, reservation.id, 2)).rejects.toThrow();
    await expect(setPacked(6)).rejects.toThrow(/больше запланированного/);
    await expect(setPacked(2)).resolves.toMatchObject({ packedQty: 2 });
    expect(await wiring.projects.service.listReservations(project.id)).toEqual([expect.objectContaining({ id: reservation.id, packedQty: 2 })]);
    expect((await wiring.equipment.service.modelStock(model.id)).inStock).toBe(5);
    await expect(setPacked(0)).resolves.not.toHaveProperty("packedQty");
    await setPacked(5);
    await wiring.projects.service.setOperationStage(project.id, "pickup", actor.id);
    await expect(setPacked(0)).rejects.toThrow(/только на этапе/);
    expect((await wiring.equipment.service.modelStock(model.id)).inStock).toBe(5);
    const issue = await wiring.operations.service.create({ kind: "issue", projectId: project.id, unitIds: [], quantityLines: [{ modelId: model.id, qty: 3 }] }, actor.id);
    await wiring.operations.service.post(issue.id, actor.id);
    expect((await wiring.equipment.service.modelStock(model.id)).inStock).toBe(2);
    expect(await wiring.projects.service.listReservations(project.id)).toEqual([expect.objectContaining({ packedQty: 5 })]);
  });

  it("keeps project reserve visible through Operations assignment and mount", async () => {
    const actor = await makeTech("Reserve Operations");
    const type = await wiring.equipment.service.createType({ name: `RESERVE-${Date.now()}`, trackingMode: "serial" });
    const model = await wiring.equipment.service.createModel({ typeId: type.id, name: "Reserve Fixture", unitCostEUR: 100, dailyPriceEUR: 10 });
    const mainUnit = await wiring.equipment.service.createUnit({ modelId: model.id, assetTag: `RES-MAIN-${Date.now()}` });
    const spareUnit = await wiring.equipment.service.createUnit({ modelId: model.id, assetTag: `RES-SPARE-${Date.now()}` });
    const client = await wiring.projects.service.createClient({ name: `Reserve Client ${Date.now()}` });
    const startsAt = new Date().toISOString();
    const endsAt = new Date(Date.now() + 86_400_000).toISOString();
    const project = await wiring.projects.service.createProject({ name: "Reserve Project", clientId: client.id, startsAt, endsAt });
    const main = await wiring.projects.service.createReservation({ projectId: project.id, modelId: model.id, qty: 1, startsAt, endsAt });
    const spare = await wiring.projects.service.createReservation({ projectId: project.id, modelId: model.id, qty: 1, isReserve: true, startsAt, endsAt });
    await wiring.projects.service.resolveReservation(main.id, [mainUnit.id]);
    await wiring.projects.service.resolveReservation(spare.id, [spareUnit.id]);

    for (const unitId of [mainUnit.id, spareUnit.id]) {
      await wiring.projects.service.setOperationUnitMark({ projectId: project.id, stage: "prep", unitId, status: "ready", actorId: actor.id });
      await wiring.projects.service.setOperationUnitMark({ projectId: project.id, stage: "prep", unitId, status: "packed", actorId: actor.id });
    }
    await wiring.projects.service.setOperationStage(project.id, "pickup", actor.id);
    for (const unitId of [mainUnit.id, spareUnit.id]) await wiring.projects.service.setOperationUnitMark({ projectId: project.id, stage: "pickup", unitId, status: "picked", actorId: actor.id });
    await wiring.projects.service.setOperationStage(project.id, "delivery", actor.id);
    for (const unitId of [mainUnit.id, spareUnit.id]) await wiring.projects.service.setOperationUnitMark({ projectId: project.id, stage: "delivery", unitId, status: "delivered", actorId: actor.id });
    await wiring.projects.service.setOperationStage(project.id, "mount", actor.id);

    await expect(wiring.projects.service.setOperationUnitMark({ projectId: project.id, stage: "mount", unitId: mainUnit.id, status: "held_in_reserve", actorId: actor.id })).rejects.toThrow(/не относится к эксплуатационному запасу/);
    await wiring.projects.service.setOperationUnitMark({ projectId: project.id, stage: "mount", unitId: mainUnit.id, status: "mounted", actorId: actor.id });
    await wiring.projects.service.setOperationUnitMark({ projectId: project.id, stage: "mount", unitId: spareUnit.id, status: "held_in_reserve", actorId: actor.id });
    await expect(wiring.projects.service.setOperationStage(project.id, "show", actor.id)).resolves.toMatchObject({ operationStage: "show" });
  });

  it("persists units selected during prep for an Operations-assigned reserve reservation", async () => {
    const actor = await makeTech("Reserve Pickup");
    const type = await wiring.equipment.service.createType({ name: `RESERVE-OPS-${Date.now()}`, trackingMode: "serial", reservationAssignmentMode: "operations" });
    const model = await wiring.equipment.service.createModel({ typeId: type.id, name: "Reserve Pickup Fixture", unitCostEUR: 100, dailyPriceEUR: 10 });
    const unit = await wiring.equipment.service.createUnit({ modelId: model.id, assetTag: `RES-OPS-${Date.now()}` });
    const client = await wiring.projects.service.createClient({ name: `Reserve Pickup Client ${Date.now()}` });
    const startsAt = new Date().toISOString();
    const endsAt = new Date(Date.now() + 86_400_000).toISOString();
    const project = await wiring.projects.service.createProject({ name: "Reserve Pickup Project", clientId: client.id, startsAt, endsAt });
    const spare = await wiring.projects.service.createReservation({ projectId: project.id, modelId: model.id, qty: 1, isReserve: true, startsAt, endsAt });
    const issue = await wiring.operations.service.create({ kind: "issue", projectId: project.id, reservationId: spare.id, unitIds: [unit.id] }, actor.id);
    await wiring.operations.service.post(issue.id, actor.id);
    expect((await wiring.projects.service.listReservations(project.id)).find(item => item.id === spare.id)?.resolvedUnitIds).toEqual([unit.id]);
    await wiring.projects.service.setOperationUnitMark({ projectId: project.id, stage: "prep", unitId: unit.id, status: "ready", actorId: actor.id });
    await wiring.projects.service.setOperationUnitMark({ projectId: project.id, stage: "prep", unitId: unit.id, status: "packed", actorId: actor.id });
    await wiring.projects.service.setOperationStage(project.id, "pickup", actor.id);
    const lateIssue = await wiring.operations.service.create({ kind: "issue", projectId: project.id, reservationId: spare.id, unitIds: [unit.id] }, actor.id);
    await expect(wiring.operations.service.post(lateIssue.id, actor.id)).rejects.toThrow(/«Сбор»/);

    await wiring.operations.service.reverse(issue.id, actor.id);
    expect((await wiring.projects.service.listReservations(project.id)).find(item => item.id === spare.id)?.resolvedUnitIds).toEqual([]);
  });

  it("returns a unit to another warehouse and keeps venue installations outside warehouse stock", async () => {
    const suffix = Date.now();
    const actor = await makeTech(`Return target ${suffix}`);
    const source = (await wiring.equipment.service.listWarehouses())[0]!;
    const target = await wiring.equipment.service.createWarehouse({ name: `Target ${suffix}` });
    const venue = await wiring.venues.service.create({ name: `Installed venue ${suffix}`, isVenue: true, isWarehouse: true });
    const type = await wiring.equipment.service.createType({ name: `Installed type ${suffix}`, trackingMode: "serial" });
    const model = await wiring.equipment.service.createModel({ typeId: type.id, name: `Fixture ${suffix}`, unitCostEUR: 10, dailyPriceEUR: 2 });
    const unit = await wiring.equipment.service.createUnit({ modelId: model.id, assetTag: `RET-${suffix}`, warehouseId: source.id });
    const client = await wiring.projects.service.createClient({ name: `Return client ${suffix}` });
    const project = await wiring.projects.service.createProject({ name: `Return project ${suffix}`, clientId: client.id });

    await wiring.equipment.service.issueUnits({ projectId: project.id, unitIds: [unit.id], actorId: actor.id });
    await wiring.equipment.service.returnUnits({ projectId: project.id, returnedUnitIds: [unit.id], expectedUnitIds: [unit.id], warehouseId: target.id, actorId: actor.id });
    expect(await wiring.equipment.service.getUnit(unit.id)).toEqual(expect.objectContaining({ status: "in_stock", warehouseId: target.id }));
    expect(await wiring.equipment.service.projectTurnoverReview(project.id)).toEqual([expect.objectContaining({ unitId: unit.id, fromWarehouseId: source.id, toWarehouseId: target.id, outcome: "returned" })]);

    await wiring.equipment.service.installUnit(unit.id, venue.id, actor.id);
    expect(await wiring.equipment.service.getUnit(unit.id)).toEqual(expect.objectContaining({ status: "installed", warehouseId: null, installedVenueId: venue.id }));
    expect((await wiring.equipment.service.listUnits({ warehouseId: target.id })).some(item => item.id === unit.id)).toBe(false);
    const staleInstallLoss = (await pool.query<{ id: string }>(
      `INSERT INTO equipment.problems (kind, severity, title, detail, refs)
       VALUES ('unit_lost','critical',$1,$2,$3) RETURNING id`,
      [`Утеря: ${unit.assetTag}`, "устаревшая запись для проверки снятия инсталляции", JSON.stringify({ unitId: unit.id })]
    )).rows[0]!;
    await wiring.equipment.service.uninstallUnit(unit.id, source.id, actor.id);
    expect(await wiring.equipment.service.getUnit(unit.id)).toEqual(expect.objectContaining({ status: "in_stock", warehouseId: source.id, installedVenueId: null }));
    expect((await wiring.equipment.service.listProblems()).some((problem) => problem.id === staleInstallLoss.id)).toBe(false);
  });
});

describe("Project personnel cancellation and dress code", () => {
const bus = new EventBus();
const service = createProjectsService(pool, bus, async () => [], async () => []);
it("cancels pending and confirmed personnel and prevents accepting stale invites", async () => {
  const client = await service.createClient({ name: "Cancellation test" });
  const project = await service.createProject({ name: "Cancelled event", clientId: client.id });
  const role = await service.createProjectRole({ projectId: project.id, title: "Crew", requiredCount: 4 });
  const pending = await service.addAssignment({ projectId: project.id, roleId: role.id, userId: randomUUID(), invite: true });
  const accepted = await service.addAssignment({ projectId: project.id, roleId: role.id, userId: randomUUID(), invite: true });
  await service.respondToInvite(accepted.id, true, accepted.userId);
  const added = await service.addAssignment({ projectId: project.id, roleId: role.id, userId: randomUUID() });
  const reasons: string[] = [];
  bus.on("project.invite.cancelled", e => { if (e.projectId === project.id) reasons.push(e.reason); });
  await service.setStatus(project.id, "cancelled");
  expect((await service.listAssignments(project.id)).every(a => a.status === "cancelled" && a.cancellationReason === "project_cancelled")).toBe(true);
  expect(reasons).toEqual(Array(3).fill("project_cancelled"));
  await service.setStatus(project.id, "cancelled");
  expect(reasons).toHaveLength(3);
  await expect(service.respondToInvite(pending.id, true, pending.userId)).rejects.toThrow("мероприятие отменено");
  await expect(service.addAssignment({ projectId: project.id, userId: randomUUID(), invite: true })).rejects.toThrow("мероприятие отменено");
  await service.setStatus(project.id, "draft");
  const restored = await service.listAssignments(project.id);
  expect(restored.find(a => a.id === pending.id)).toMatchObject({ status: "invited", cancellationReason: null, respondedAt: null });
  expect(restored.find(a => a.id === accepted.id)).toMatchObject({ status: "accepted", cancellationReason: null });
  expect(restored.find(a => a.id === added.id)).toMatchObject({ status: "added", cancellationReason: null, respondedAt: null });
  expect((await service.listProjectsForUser(accepted.userId)).some(p => p.id === project.id)).toBe(true);
  expect((await service.listProjectsForUser(added.userId)).some(p => p.id === project.id)).toBe(true);
  expect((await service.listProjectsForUser(pending.userId)).some(p => p.id === project.id)).toBe(false);
});

it("inherits role dress code and applies changes to every assignment", async () => {
  const client = await service.createClient({ name: "Dress code test" });
  const project = await service.createProject({ name: "Dress code event", clientId: client.id, dressCodeLabel: "Чёрный" });
  const role = await service.createProjectRole({ projectId: project.id, title: "Crew", requiredCount: 4, dressCodeEnabled: true });
  const a = await service.addAssignment({ projectId: project.id, roleId: role.id, userId: randomUUID(), invite: true, dressCodeEnabled: false });
  expect(a.dressCodeEnabled).toBe(true);
  await service.addAssignment({ projectId: project.id, roleId: role.id, userId: randomUUID(), invite: true });
  await service.updateProjectRole(role.id, { dressCodeEnabled: false });
  expect((await service.listAssignments(project.id)).every(a => !a.dressCodeEnabled)).toBe(true);
  await service.updateProjectRole(role.id, { dressCodeEnabled: true });
  expect((await service.listAssignments(project.id)).every(a => a.dressCodeEnabled)).toBe(true);
  await expect(service.updateAssignment(a.id, { dressCodeEnabled: false })).rejects.toThrow("для роли");
});

});

it("refreshes pending invitations and notifies confirmed crew when dress code changes", async () => {
  const send = vi.spyOn(telegram, "sendTelegramMessage").mockResolvedValue({ chatId: "12345", messageId: 99 });
  const edit = vi.spyOn(telegram, "editTelegramMessage").mockResolvedValue(true);
  try {
    const { projects, notifications } = wiring;
    const client = await projects.service.createClient({ name: "Dress refresh" });
    const project = await projects.service.createProject({ name: "Dress refresh", clientId: client.id, dressCodeLabel: "Чёрный" });
    const role = await projects.service.createProjectRole({ projectId: project.id, title: "Монтаж", requiredCount: 5 });
    const pendingUser = await makeTech("Pending dress");
    const confirmedUser = await makeTech("Confirmed dress");
    const declinedUser = await makeTech("Declined dress");
    const pending = await projects.service.addAssignment({ projectId: project.id, roleId: role.id, userId: pendingUser.id, invite: true });
    const confirmed = await projects.service.addAssignment({ projectId: project.id, roleId: role.id, userId: confirmedUser.id, invite: true });
    const declined = await projects.service.addAssignment({ projectId: project.id, roleId: role.id, userId: declinedUser.id, invite: true });
    await projects.service.respondToInvite(confirmed.id, true, confirmedUser.id);
    await projects.service.respondToInvite(declined.id, false, declinedUser.id);
    const initial = (await notifications.service.listForUser(pendingUser.id)).find(n => n.title === "Приглашение на проект")!;
    // Simulate an invitation created before stable source keys were introduced.
    await notifications.service.update(initial.id, { userId: pendingUser.id, kind: initial.kind, title: initial.title, body: initial.body, link: initial.link });
    await notifications.service.markRead(initial.id, pendingUser.id);
    edit.mockClear(); send.mockClear();
    await projects.service.updateProjectRole(role.id, { dressCodeEnabled: true });
    expect(edit).toHaveBeenCalledOnce();
    expect(edit.mock.calls[0]?.[2]).toContain("Дресс-код: Чёрный");
    expect(edit.mock.calls[0]?.[3]?.inlineKeyboard?.[0]).toEqual([
      { text: "✅ Принять", callbackData: `inv:accept:${pending.id}` },
      { text: "❌ Отклонить", callbackData: `inv:decline:${pending.id}` },
    ]);
    const refreshed = (await notifications.service.listForUser(pendingUser.id)).filter(n => n.title === "Приглашение на проект");
    expect(refreshed).toHaveLength(1);
    expect(refreshed[0]).toEqual(expect.objectContaining({ id: initial.id, read: false, body: expect.stringContaining("Дресс-код: Чёрный") }));
    expect((await notifications.service.listForUser(confirmedUser.id)).some(n => n.title === "Дресс-код изменён" && n.body.includes("Чёрный"))).toBe(true);
    expect((await notifications.service.listForUser(declinedUser.id)).some(n => n.title === "Дресс-код изменён")).toBe(false);
    edit.mockClear(); send.mockClear();
    await projects.service.updateProjectRole(role.id, { dressCodeEnabled: true });
    expect(edit).not.toHaveBeenCalled(); expect(send).not.toHaveBeenCalled();
    await projects.service.updateProject(project.id, { dressCodeLabel: "Белый" });
    expect(edit.mock.calls[0]?.[2]).toContain("Дресс-код: Белый");
    edit.mockClear();
    await projects.service.updateProjectRole(role.id, { dressCodeEnabled: false });
    expect(edit.mock.calls[0]?.[2]).not.toContain("Дресс-код:");
    expect((await notifications.service.listForUser(confirmedUser.id)).some(n => n.body.includes("Дресс-код: снят"))).toBe(true);
    edit.mockResolvedValue(false); send.mockClear();
    await projects.service.updateProjectRole(role.id, { dressCodeEnabled: true });
    expect(send.mock.calls.some(call => call[2]?.inlineKeyboard?.[0]?.[0]?.callbackData === `inv:accept:${pending.id}`)).toBe(true);
    expect((await projects.service.getAssignment(pending.id))?.telegramMessageId).toBe(99);
  } finally {
    vi.restoreAllMocks();
  }
});
