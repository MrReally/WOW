import { describe, expect, it } from "vitest";
import type { ApexDashboardDTO, ApexRentalRow, Problem, Projects } from "@sever/contracts";
import { buildQuickActions, buildToday } from "../src/modules/apex/today.js";

const now = Date.parse("2027-06-10T10:00:00.000Z");
const hours = (n: number) => new Date(now + n * 3_600_000).toISOString();
const project = (id: string, startsInH: number, extra: Partial<Projects.ProjectDTO> = {}) => ({ id, name: `P-${id}`, clientId: "c", status: "confirmed", operationStage: "prep", warehouseTurnoverCompletedAt: null, startsAt: hours(startsInH), endsAt: hours(startsInH + 24), venueId: null, ...extra }) as Projects.ProjectDTO;
const row = (p: Projects.ProjectDTO): ApexRentalRow => ({ project: p, clientName: "Клиент", unitsOnProject: 0, finance: null });
const problem = (id: string, kind: Problem["kind"], refs: Record<string, string> = {}): Problem => ({ id, kind, severity: "warning", title: `T-${id}`, detail: "d", refs, resolved: false, createdAt: hours(-5), resolvedAt: null });
const assignment = (status: Projects.AssignmentDTO["status"]) => ({ status }) as Projects.AssignmentDTO;
const dashboard = (over: Partial<ApexDashboardDTO>): ApexDashboardDTO => ({ generatedAt: hours(0), current: [], upcoming: [], problems: [], debts: [], financeSummary: { revenueEUR: 0, paidEUR: 0, clientDebtEUR: 0, recordedCostEUR: 0, contractorDebtEUR: 0, profitAfterRecordedCostEUR: 0, accountBalances: [] }, ...over });

describe("B1 today summary", () => {
  it("splits problems into directions, gives deadlines and marks only losses closable", () => {
    const soon = project("a", 20);
    const data = buildToday({
      now, dashboard: dashboard({
        upcoming: [row(soon), row(project("b", 24 * 20))],
        problems: [problem("1", "reservation_conflict", { projectId: "a" }), problem("2", "unit_lost"), problem("3", "incomplete_return")],
        debts: [{ projectId: "z", projectName: "Старый", clientName: "К", debtEUR: 120 }],
      }),
      assignments: new Map([["a", [assignment("invited"), assignment("accepted")]]]),
      reservations: new Map([["a", [{ qty: 4, isReserve: false, resolvedUnitIds: ["u1", "u2"] } as Projects.ReservationDTO]]]),
    });
    expect(data.directions.projects).toMatchObject({ state: "risk", count: 1, items: [{ severity: "risk", ref: { kind: "project", id: "a", tab: "bookings" }, detail: expect.stringContaining("старт") }] });
    expect(data.directions.warehouse.count).toBe(2);
    expect(data.directions.people).toMatchObject({ state: "risk", count: 1, items: [{ ref: { kind: "project", id: "a", tab: "crew" } }] });
    expect(data.directions.money.items[0]).toMatchObject({ severity: "risk", ref: { kind: "finance", tab: "debts" } });
    expect(data.problems!.find(item => item.id === "2")).toMatchObject({ closable: true, dueAt: null });
    expect(data.problems!.find(item => item.id === "3")?.closable).toBe(false);
    expect(data.problems![0]!.id).toBe("1"); // the dated problem comes first
    expect(data.nextProject).toMatchObject({ projectId: "a", title: "P-a", primaryAction: { label: "К проблеме", ref: { kind: "project", id: "a", tab: "bookings" } } });
    expect(data.readiness).toMatchObject([{ label: "Оборудование", value: "2/4", ok: false }, { label: "Монтажники", value: "1/2", ok: false }]);
    expect(data.events.map(event => event.ref.id)).toEqual(["a"]);
    expect(data.events[0]).toMatchObject({ title: "P-a", time: "08:00", date: "2027-06-11", lines: [{ kind: "risk", text: "T-1" }, { kind: "none", text: "Нет данных: площадка" }] });
  });
  it("reports ok / none when nothing is wrong or there is nothing to evaluate", () => {
    const data = buildToday({ now, dashboard: dashboard({}), assignments: new Map(), reservations: new Map() });
    expect(data.directions.projects).toMatchObject({ state: "ok", count: 0, items: [{ severity: "ok" }] });
    expect(data.directions.people.state).toBe("none");
    expect(data.nextProject).toBeNull();
  });
});

describe("B6 quick actions", () => {
  it("proposes warehouse hand-over and unassigned equipment, at most two, without repeating problem chips", () => {
    const input = {
      now, dashboard: dashboard({ upcoming: [row(project("a", 10)), row(project("b", 30)), row(project("c", 40))] }), assignments: new Map(),
      reservations: new Map([["b", [{ qty: 2, isReserve: false, resolvedUnitIds: [] } as unknown as Projects.ReservationDTO]], ["c", [{ qty: 1, isReserve: false, resolvedUnitIds: [] } as unknown as Projects.ReservationDTO]]]),
    };
    const actions = buildQuickActions(input, buildToday(input));
    expect(actions).toHaveLength(2);
    expect(actions[0]).toMatchObject({ ref: { kind: "warehouse", id: "a" } });
    expect(actions[1]).toMatchObject({ subtitle: "Без назначенных номеров: 2", ref: { kind: "project", tab: "bookings" } });
    const onlyCounted = { ...input, planningSerialModels: new Set<string>() };
    expect(buildQuickActions(onlyCounted, buildToday(onlyCounted))).toEqual([actions[0]]);
    expect(buildToday({...onlyCounted, dashboard: dashboard({upcoming: [row(project("b", 30))]})}).readiness[0]).toMatchObject({ label: "Оборудование", value: "—", ok: true });
    const withChip = { ...input, dashboard: dashboard({ upcoming: [row(project("b", 30))], problems: [problem("1", "reservation_conflict", { projectId: "b" })] }) };
    expect(buildQuickActions(withChip, buildToday(withChip))).toEqual([]);
  });
});

describe("B1 phrases and B7 activity shape", () => {
  it("says today / tomorrow / date in Europe/Belgrade", async () => {
    const { whenPhrase, initialsOf } = await import("../src/modules/apex/today.js");
    const base = Date.parse("2026-06-10T08:40:00.000Z");
    expect(whenPhrase(Date.parse("2026-06-10T15:00:00.000Z"), base)).toBe("сегодня 17:00");
    expect(whenPhrase(Date.parse("2026-06-11T05:00:00.000Z"), base)).toBe("завтра 07:00");
    expect(whenPhrase(Date.parse("2026-06-12T05:00:00.000Z"), base)).toBe("12 июн 07:00");
    expect(initialsOf("Максим Белов")).toBe("МБ");
  });
  it("returns actor {name, initials} and a kind for every item", async () => {
    const { buildActivity } = await import("../src/modules/apex/today.js");
    const items = await buildActivity({
      equipment: { listJournal: async () => [{ id: "j", at: hours(-1), action: "returned", actorId: "u1", unitId: null, modelId: null, qty: null, projectId: "p" }, { id: "k", at: hours(-2), action: "marked_lost", actorId: null, unitId: null, modelId: null, qty: null, projectId: null }] },
      finance: { listTransactionsPage: async () => ({ items: [] }) },
      people: { list: async () => [{ id: "u1", displayName: "Ольга Ким" }] },
      projects: { listProjectsReadOnly: async () => [{ id: "p", name: "Форум", createdAt: hours(-30) }] },
    } as never, 10, now);
    expect(items[0]).toMatchObject({ actor: { name: "Ольга Ким", initials: "ОК" }, kind: "ok", title: "Возвращено на склад", context: "Форум" });
    expect(items[1]).toMatchObject({ actor: null, kind: "risk" });
    expect(items.at(-1)).toMatchObject({ title: "Проект создан", kind: "info", context: "Форум" });
  });
});
