import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { AuthContext, Permission } from "@sever/contracts";
import { pool, closePool } from "../src/core/db.js";
import { EventBus } from "../src/core/eventBus.js";
import { runMigrations } from "../src/core/migrate.js";
import * as telegram from "../src/core/telegram.js";
import { createModules } from "../src/registry.js";
import { registerProjectsRoutes } from "../src/modules/projects/routes.js";

const bus = new EventBus();
const { projects, notifications, people } = createModules(bus);
const app = Fastify();
const actor = randomUUID();
let permissions: Permission[] = ["projects.assignment.manage"];
let staffRoleId: string;
let fakeTelegramId = 998000000000 + Math.floor(Math.random() * 1_000_000);
let send: MockInstance<typeof telegram.sendTelegramMessage>;
let edit: MockInstance<typeof telegram.editTelegramMessage>;

app.setErrorHandler((err, _req, reply) => reply.code((err as { status?: number }).status ?? 400).send({ message: err.message }));
registerProjectsRoutes(app, { auth: async () => ({ userId: actor, permissions, isOwner: false } as AuthContext) }, projects.service);

beforeAll(async () => {
  await runMigrations();
  const role = await people.service.createRole({ name: "Crew removal test " + randomUUID(), permissions: ["projects.view"] });
  staffRoleId = role.id;
});
beforeEach(() => {
  permissions = ["projects.assignment.manage"];
  send = vi.spyOn(telegram, "sendTelegramMessage").mockImplementation(async chatId => chatId ? { chatId, messageId: 91 } : null);
  edit = vi.spyOn(telegram, "editTelegramMessage").mockResolvedValue(true);
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => { await app.close(); await closePool(); });

async function person(label: string, roleId = staffRoleId) {
  // Numeric format so the people service actually persists the synthetic ID.
  // Both Telegram transport functions are mocked and the bot token is empty.
  return (await people.service.create({ displayName: label, roleId, telegramId: String(fakeTelegramId++) })).user;
}
async function fixture() {
  const client = await projects.service.createClient({ name: "TEST " + randomUUID() });
  const project = await projects.service.createProject({ name: "Crew TEST <>& " + randomUUID(), clientId: client.id });
  const role = await projects.service.createProjectRole({ projectId: project.id, title: "Монтаж <>&", requiredCount: 8 });
  const other = await projects.service.createProjectRole({ projectId: project.id, title: "Демонтаж", requiredCount: 8 });
  return { project, role, other };
}
async function timing(projectId: string, assigneeIds: string[], roleIds: string[] = []) {
  return projects.service.addTiming({ projectId, title: "Setup", startsAt: "2038-02-03T12:00:00Z", endsAt: "2038-02-03T13:00:00Z", assigneeIds, roleIds });
}
const remove = (id: string) => app.inject({ method: "DELETE", url: `/api/assignments/${id}` });
const removeRole = (id: string) => app.inject({ method: "DELETE", url: `/api/project-roles/${id}` });
const notices = (id: string) => notifications.service.listForUser(id, { limit: 100 });
const removedNotices = async (id: string) => (await notices(id)).filter(n => n.title.startsWith("Вас сняли"));
const removals = (projectId: string) => bus.history().filter(e => e.type === "project.unassigned" && e.projectId === projectId);
const cancellations = (projectId: string) => bus.history().filter(e => e.type === "project.invite.cancelled" && e.projectId === projectId);
const clearDelivery = () => { send.mockClear(); edit.mockClear(); };

describe("crew removal notifications through the real project routes", () => {
  it("silently removes declined historical candidates without destroying their other active role/timing", async () => {
    const { project, role, other } = await fixture();
    const member = await person("Declined + active");
    const active = await projects.service.addAssignment({ projectId: project.id, userId: member.id, roleId: other.id });
    const declined = await projects.service.addAssignment({ projectId: project.id, userId: member.id, roleId: role.id, invite: true });
    await projects.service.respondToInvite(declined.id, false, member.id);
    const t = await timing(project.id, [member.id], [other.id]);
    const before = await notices(member.id);
    clearDelivery();
    expect((await remove(declined.id)).statusCode).toBe(200);
    expect(await projects.service.getAssignment(declined.id)).toBeNull();
    expect(await projects.service.getAssignment(active.id)).toMatchObject({ status: "added", roleId: other.id });
    expect(await projects.service.listTimings(project.id)).toEqual([expect.objectContaining({ id: t.id, assigneeIds: [member.id], roleIds: [other.id] })]);
    expect(await notices(member.id)).toEqual(before);
    expect(removals(project.id)).toHaveLength(0);
    expect(cancellations(project.id)).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
    expect(edit).not.toHaveBeenCalled();
  });

  it("silently removes an already-cancelled invitation", async () => {
    const { project, role } = await fixture();
    await projects.service.updateProjectRole(role.id, { requiredCount: 1 });
    const member = await person("Cancelled candidate");
    const pending = await projects.service.addAssignment({ projectId: project.id, userId: member.id, roleId: role.id, invite: true });
    await projects.service.addAssignment({ projectId: project.id, userId: (await person("Filled seat")).id, roleId: role.id });
    expect(await projects.service.getAssignment(pending.id)).toMatchObject({ status: "cancelled" });
    const before = await notices(member.id);
    const beforeCancellations = cancellations(project.id).length;
    clearDelivery();
    expect((await remove(pending.id)).statusCode).toBe(200);
    expect(await notices(member.id)).toEqual(before);
    expect(removals(project.id)).toHaveLength(0);
    expect(cancellations(project.id)).toHaveLength(beforeCancellations);
    expect(send).not.toHaveBeenCalled();
    expect(edit).not.toHaveBeenCalled();
  });

  it("sends the exact removed role and project once, keeps other work, then sends the project removal only for the last active role", async () => {
    const { project, role, other } = await fixture();
    const managerRole = await people.service.createRole({ name: "Test manager " + randomUUID(), permissions: ["notifications.advanced", "projects.manage"] });
    const member = await person("Multi-role manager", managerRole.id);
    const observer = await person("Observer", managerRole.id);
    for (const user of [member, observer]) {
      await notifications.service.setAdvancedPrefs(user.id, { ...await notifications.service.getAdvancedPrefs(user.id), "project.unassigned": true });
    }
    const a = await projects.service.addAssignment({ projectId: project.id, userId: member.id, roleId: role.id, invite: true });
    await projects.service.respondToInvite(a.id, true, member.id);
    const b = await projects.service.addAssignment({ projectId: project.id, userId: member.id, roleId: other.id });
    await projects.service.updateAssignment(b.id, { paidEUR: 12 });
    const t = await timing(project.id, [member.id], [other.id]);
    const roleTitle = "Монтаж обновлённый <>&";
    await projects.service.updateProjectRole(role.id, { title: roleTitle });
    clearDelivery();
    expect((await remove(a.id)).statusCode).toBe(200);
    expect(removals(project.id)).toEqual([expect.objectContaining({ type: "project.unassigned", removalScope: "role", roleNote: roleTitle, assignmentId: a.id })]);
    expect(await removedNotices(member.id)).toEqual([expect.objectContaining({ title: "Вас сняли с должности на проекте", body: `${roleTitle} · ${project.name}`, link: `/projects/${project.id}` })]);
    expect((await notices(member.id)).filter(n => n.title.includes("Сняли с должности"))).toHaveLength(0);
    expect((await notices(observer.id)).some(n => n.title === "Сняли с должности на проекте" && n.body.includes(roleTitle))).toBe(true);
    expect(send.mock.calls.filter(call => call[0] === member.telegramId)).toEqual([
      [member.telegramId, expect.stringContaining("Монтаж обновлённый &lt;&gt;&amp;")],
    ]);
    expect(await projects.service.getAssignment(b.id)).toMatchObject({ status: "added", roleId: other.id, paidEUR: 12 });
    expect((await projects.service.listProjectsForUser(member.id)).some(x => x.id === project.id)).toBe(true);
    expect(await projects.service.listTimings(project.id, { forUserId: member.id })).toEqual([expect.objectContaining({ id: t.id, assigneeIds: [member.id] })]);
    clearDelivery();
    expect((await remove(b.id)).statusCode).toBe(200);
    expect(removals(project.id)).toEqual([expect.objectContaining({ removalScope: "role" }), expect.objectContaining({ removalScope: "project" })]);
    expect((await removedNotices(member.id)).map(n => n.title).sort()).toEqual(["Вас сняли с должности на проекте", "Вас сняли с проекта"].sort());
    expect(send.mock.calls.filter(call => call[0] === member.telegramId)).toEqual([[member.telegramId, expect.stringContaining("Вас сняли с проекта")]]);
    expect((await projects.service.listProjectsForUser(member.id)).some(x => x.id === project.id)).toBe(false);
    expect(await projects.service.listTimings(project.id)).toEqual([expect.objectContaining({ id: t.id, assigneeIds: [] })]);
    clearDelivery();
    expect((await remove(b.id)).statusCode).toBe(404);
    expect(send).not.toHaveBeenCalled();
  });

  it("withdraws a pending invitation, updates the existing inbox entry and closes only its Telegram buttons", async () => {
    const { project, role, other } = await fixture();
    const member = await person("Pending + added");
    const active = await projects.service.addAssignment({ projectId: project.id, userId: member.id, roleId: other.id });
    const pending = await projects.service.addAssignment({ projectId: project.id, userId: member.id, roleId: role.id, invite: true });
    const original = (await notices(member.id)).find(n => n.sourceKey === `invite:${pending.id}`)!;
    const t = await timing(project.id, [member.id], [other.id]);
    clearDelivery();
    expect((await remove(pending.id)).statusCode).toBe(200);
    expect(cancellations(project.id)).toEqual([expect.objectContaining({ reason: "assignment_removed", assignmentId: pending.id })]);
    expect(removals(project.id)).toHaveLength(0);
    expect(await removedNotices(member.id)).toHaveLength(0);
    expect((await notices(member.id)).filter(n => n.sourceKey === original.sourceKey)).toEqual([expect.objectContaining({ id: original.id, title: "Приглашение отменено", body: expect.stringContaining(role.title), link: original.link })]);
    expect(edit).toHaveBeenCalledOnce();
    expect(edit).toHaveBeenCalledWith(member.telegramId, 91, expect.stringContaining("Монтаж &lt;&gt;&amp;"), { inlineKeyboard: [] });
    expect(send).not.toHaveBeenCalled();
    expect(await projects.service.getAssignment(active.id)).not.toBeNull();
    expect(await projects.service.listTimings(project.id)).toEqual([expect.objectContaining({ id: t.id, assigneeIds: [member.id] })]);
    await expect(projects.service.respondToInvite(pending.id, true, member.id)).rejects.toThrow();
  });

  it("sends a single invitation-cancellation fallback when the original Telegram message cannot be edited", async () => {
    const { project, role } = await fixture();
    const member = await person("Pending fallback");
    const pending = await projects.service.addAssignment({ projectId: project.id, userId: member.id, roleId: role.id, invite: true });
    clearDelivery();
    edit.mockResolvedValue(false);
    expect((await remove(pending.id)).statusCode).toBe(200);
    expect(edit).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith(member.telegramId, expect.stringContaining("Приглашение на роль"));
    expect(await removedNotices(member.id)).toHaveLength(0);
    const cancelled = (await notices(member.id)).find(n => n.sourceKey === `invite:${pending.id}`)!;
    await notifications.service.markRead(cancelled.id, member.id);
    clearDelivery();
    // A second DELETE is harmless; even replaying the original in-process
    // event cannot send another fallback or reset the read flag.
    expect((await remove(pending.id)).statusCode).toBe(404);
    const event = cancellations(project.id)[0]!;
    await Promise.all([bus.publish(event), bus.publish(event)]);
    expect(send).not.toHaveBeenCalled();
    expect((await notices(member.id)).filter(n => n.sourceKey === cancelled.sourceKey)).toEqual([expect.objectContaining({ id: cancelled.id, read: true })]);
  });

  it("atomically adopts a legacy unkeyed invitation on concurrent cancellation replay", async () => {
    const { project, role } = await fixture();
    const member = await person("Old pending fallback");
    const pending = await projects.service.addAssignment({ projectId: project.id, userId: member.id, roleId: role.id, invite: true });
    const original = (await notices(member.id)).find(n => n.sourceKey === `invite:${pending.id}`)!;
    await pool.query("UPDATE notifications.notifications SET source_key=NULL WHERE id=$1", [original.id]);
    // Withdraw via the real route while notices are muted, then replay the
    // actual cancellation with a legacy app inbox entry intact.
    const prefs = await notifications.service.getPrefs(member.id);
    await notifications.service.setPrefs(member.id, { ...prefs, assigned: false });
    clearDelivery();
    edit.mockResolvedValue(false);
    expect((await remove(pending.id)).statusCode).toBe(200);
    expect(send).not.toHaveBeenCalled();
    await notifications.service.setPrefs(member.id, prefs);
    const snapshot = await notices(member.id);
    expect(snapshot).toContainEqual(expect.objectContaining({ id: original.id, title: "Приглашение на проект", sourceKey: null }));
    const list = notifications.service.listForUser.bind(notifications.service);
    let arrivals = 0;
    let release!: () => void;
    const barrier = new Promise<void>(resolve => { release = resolve; });
    const listSpy = vi.spyOn(notifications.service, "listForUser").mockImplementation(async (id, opts) => {
      if (id !== member.id || arrivals >= 2) return list(id, opts);
      if (++arrivals === 2) release();
      await barrier;
      // Force both handlers to have observed precisely the same legacy row.
      return snapshot;
    });
    clearDelivery();
    const event = cancellations(project.id)[0]!;
    await Promise.all([bus.publish(event), bus.publish(event)]);
    listSpy.mockRestore();
    expect(arrivals).toBe(2);
    expect(send.mock.calls.filter(call => call[0] === member.telegramId)).toHaveLength(1);
    const sourceKey = `invite:${pending.id}`;
    expect((await notices(member.id)).filter(n => n.sourceKey === sourceKey)).toEqual([expect.objectContaining({ id: original.id, title: "Приглашение отменено", read: false })]);
    await notifications.service.markRead(original.id, member.id);
    clearDelivery();
    await bus.publish(event);
    expect(send).not.toHaveBeenCalled();
    expect((await notices(member.id)).find(n => n.id === original.id)?.read).toBe(true);

    // A stale legacy snapshot can also race with a keyed item that was
    // inserted elsewhere. The unique-index conflict must resolve without a
    // second fallback or altering either existing notice's read state.
    const stale = await notifications.service.create({ userId: member.id, kind: "assigned", title: "Приглашение на проект", body: original.body, link: original.link });
    const conflict = await notifications.service.adoptOrRetitleLegacy(stale.id, "Приглашение на проект", { userId: member.id, sourceKey, kind: "assigned", title: "Приглашение отменено", body: "cancelled", link: original.link });
    expect(conflict).toBeNull();
    expect((await notices(member.id)).find(n => n.id === original.id)?.read).toBe(true);
    expect((await notices(member.id)).find(n => n.id === stale.id)).toMatchObject({ sourceKey: null, title: "Приглашение на проект" });
  });

  it("treats deleting the entire role consistently across its added, accepted, pending and declined candidates", async () => {
    const { project, role, other } = await fixture();
    const m = await person("Multi");
    const last = await person("Last");
    const pending = await person("Pending");
    const declined = await person("Declined");
    const accepted = await projects.service.addAssignment({ projectId: project.id, userId: m.id, roleId: role.id, invite: true });
    await projects.service.respondToInvite(accepted.id, true, m.id);
    // A legacy duplicate must not trigger two departure notices when the
    // entire role, as opposed to a single candidate row, is deleted.
    await pool.query("INSERT INTO projects.assignments (project_id,user_id,role_id,role_note,status) VALUES ($1,$2,$3,$4,'added')", [project.id, m.id, role.id, role.title]);
    await projects.service.addAssignment({ projectId: project.id, userId: m.id, roleId: other.id });
    await projects.service.addAssignment({ projectId: project.id, userId: last.id, roleId: role.id });
    const pend = await projects.service.addAssignment({ projectId: project.id, userId: pending.id, roleId: role.id, invite: true });
    const dec = await projects.service.addAssignment({ projectId: project.id, userId: declined.id, roleId: role.id, invite: true });
    await projects.service.respondToInvite(dec.id, false, declined.id);
    const t = await timing(project.id, [m.id, last.id, declined.id], [role.id, other.id]);
    const before = await notices(declined.id);
    clearDelivery();
    expect((await removeRole(role.id)).statusCode).toBe(200);
    expect(await projects.service.listAssignments(project.id)).toEqual([expect.objectContaining({ userId: m.id, roleId: other.id })]);
    expect(await projects.service.listTimings(project.id)).toEqual([expect.objectContaining({ id: t.id, assigneeIds: expect.arrayContaining([m.id, declined.id]), roleIds: [other.id] })]);
    expect((await projects.service.listTimings(project.id))[0]!.assigneeIds).not.toContain(last.id);
    expect(await removedNotices(m.id)).toEqual([expect.objectContaining({ title: "Вас сняли с должности на проекте", body: expect.stringContaining(role.title) })]);
    expect(await removedNotices(last.id)).toEqual([expect.objectContaining({ title: "Вас сняли с проекта" })]);
    expect(await removedNotices(pending.id)).toHaveLength(0);
    expect(await notices(declined.id)).toEqual(before);
    expect(removals(project.id)).toHaveLength(2);
    expect(cancellations(project.id)).toEqual([expect.objectContaining({ reason: "role_removed", assignmentId: pend.id })]);
    expect(edit).toHaveBeenCalledOnce();
    expect(edit).toHaveBeenCalledWith(pending.telegramId, 91, expect.stringContaining("удалена"), { inlineKeyboard: [] });
    expect(send.mock.calls.filter(call => call[0] === m.telegramId || call[0] === last.telegramId)).toHaveLength(2);
    expect(send.mock.calls.some(call => call[0] === pending.telegramId || call[0] === declined.telegramId)).toBe(false);
  });

  it("suppresses a false removal of a legacy duplicate assignment but not the later true departure", async () => {
    const { project, role } = await fixture();
    const member = await person("Duplicate");
    const a = await projects.service.addAssignment({ projectId: project.id, userId: member.id, roleId: role.id });
    const duplicate = randomUUID();
    await pool.query("INSERT INTO projects.assignments (id,project_id,user_id,role_id,role_note,status) VALUES ($1,$2,$3,$4,$5,'added')", [duplicate, project.id, member.id, role.id, role.title]);
    clearDelivery();
    expect((await remove(a.id)).statusCode).toBe(200);
    expect(removals(project.id)).toEqual([expect.objectContaining({ removalScope: "none" })]);
    expect(await removedNotices(member.id)).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
    expect((await remove(duplicate)).statusCode).toBe(200);
    expect(await removedNotices(member.id)).toEqual([expect.objectContaining({ title: "Вас сняли с проекта" })]);
  });

  it("distinguishes exact legacy free-text roles even with null role IDs", async () => {
    const { project } = await fixture();
    const member = await person("Legacy titles");
    const first = await projects.service.addAssignment({ projectId: project.id, userId: member.id, roleNote: "Mount" });
    // Historical rows can predate role IDs; seed fictitious duplicates directly.
    const same = randomUUID();
    const different = randomUUID();
    await pool.query("INSERT INTO projects.assignments (id,project_id,user_id,role_note,status) VALUES ($1,$2,$3,'Mount','added'),($4,$2,$3,'Dismount','added')", [same, project.id, member.id, different]);
    clearDelivery();
    expect((await remove(first.id)).statusCode).toBe(200);
    expect(removals(project.id)).toEqual([expect.objectContaining({ removalScope: "none" })]);
    expect(send).not.toHaveBeenCalled();
    expect((await remove(same)).statusCode).toBe(200);
    expect(await removedNotices(member.id)).toEqual([expect.objectContaining({ title: "Вас сняли с должности на проекте", body: expect.stringContaining("Mount") })]);
    expect(await projects.service.getAssignment(different)).toMatchObject({ roleNote: "Dismount", status: "added" });
  });

  it("does not mistake a pending invitation for an active role, or claim that invitation was cancelled", async () => {
    const { project, role, other } = await fixture();
    const member = await person("Last active + pending");
    const active = await projects.service.addAssignment({ projectId: project.id, userId: member.id, roleId: role.id });
    const pending = await projects.service.addAssignment({ projectId: project.id, userId: member.id, roleId: other.id, invite: true });
    const t = await timing(project.id, [member.id]);
    clearDelivery();
    expect((await remove(active.id)).statusCode).toBe(200);
    expect(removals(project.id)).toEqual([expect.objectContaining({ removalScope: "project", hasPendingInvites: true })]);
    expect(await removedNotices(member.id)).toEqual([expect.objectContaining({ title: "Вас сняли с подтверждённого участия в проекте", body: expect.stringContaining("Остальные приглашения остаются в силе") })]);
    expect(await projects.service.getAssignment(pending.id)).toMatchObject({ status: "invited" });
    expect(await projects.service.listTimings(project.id)).toEqual([expect.objectContaining({ id: t.id, assigneeIds: [] })]);
    expect((await projects.service.listProjectsForUser(member.id)).some(p => p.id === project.id)).toBe(false);
    expect(cancellations(project.id)).toHaveLength(0);
    expect(edit).not.toHaveBeenCalled();
    expect(send.mock.calls.filter(call => call[0] === member.telegramId)).toHaveLength(1);
    await expect(projects.service.respondToInvite(pending.id, true, member.id)).resolves.toMatchObject({ status: "accepted" });
  });

  it("serializes simultaneous removals and preserves permission checks", async () => {
    const { project, role, other } = await fixture();
    const member = await person("Concurrent");
    const a = await projects.service.addAssignment({ projectId: project.id, userId: member.id, roleId: role.id });
    const b = await projects.service.addAssignment({ projectId: project.id, userId: member.id, roleId: other.id });
    permissions = ["projects.view"];
    clearDelivery();
    expect((await remove(a.id)).statusCode).toBe(403);
    expect((await removeRole(other.id)).statusCode).toBe(403);
    expect(send).not.toHaveBeenCalled();
    expect(await projects.service.getAssignment(a.id)).not.toBeNull();
    permissions = ["projects.assignment.manage"];
    const results = await Promise.all([remove(a.id), remove(b.id)]);
    expect(results.map(r => r.statusCode)).toEqual([200, 200]);
    expect(removals(project.id).map(e => "removalScope" in e ? e.removalScope : null).sort()).toEqual(["project", "role"]);
    expect(await projects.service.listAssignments(project.id)).toHaveLength(0);
    expect(await removedNotices(member.id)).toHaveLength(2);
    expect(send.mock.calls.filter(call => call[0] === member.telegramId)).toHaveLength(2);
  });
});
