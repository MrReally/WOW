import type {
  ActivityItemDTO, ApexDashboardDTO, Equipment, Finance, People, Problem, Projects,
  TodayDTO, TodayDirectionDTO, TodayItemDTO, TodayProblemDTO, TodayQuickActionDTO,
} from "@sever/contracts";

// "Сегодня" (design v2). Composes existing module contracts only: no tables of its own,
// problems stay derived (Problem rows come from equipment/projects, see CLAUDE.md).

const HOUR = 3_600_000, DAY = 24 * HOUR;
const WAREHOUSE_KINDS = new Set<Problem["kind"]>(["incomplete_return", "unit_lost", "unit_repair", "contractor_return_due"]);
const PROJECT_KINDS = new Set<Problem["kind"]>(["reservation_conflict", "kit_incomplete"]);
const MAX_ITEMS = 6;

export interface TodayInput {
  now: number;
  dashboard: ApexDashboardDTO;
  assignments: Map<string, Projects.AssignmentDTO[]>;
  reservations: Map<string, Projects.ReservationDTO[]>;
}

const unconfirmed = (assignment: Projects.AssignmentDTO) => assignment.status === "added" || assignment.status === "invited";
const active = (assignment: Projects.AssignmentDTO) => assignment.status !== "cancelled" && assignment.status !== "declined";
const eur = (value: number) => `${Math.round(value * 100) / 100} €`;
const direction = (items: TodayItemDTO[], count: number, evaluated = true): TodayDirectionDTO => ({ state: !evaluated ? "none" : count > 0 ? "risk" : "ok", count, items: items.slice(0, MAX_ITEMS) });

export function buildToday({ now, dashboard, assignments, reservations }: TodayInput): TodayDTO {
  const rows = [...dashboard.current, ...dashboard.upcoming];
  const byProject = new Map(rows.map(row => [row.project.id, row.project]));
  const startOf = (projectId: string | undefined) => {
    const startsAt = projectId ? byProject.get(projectId)?.startsAt : null;
    return startsAt && Date.parse(startsAt) > now ? startsAt : null;
  };
  const open = dashboard.problems.filter(problem => !problem.resolved);
  const problems: TodayProblemDTO[] = open
    .map(problem => ({ ...problem, dueAt: startOf(problem.refs?.projectId), closable: problem.kind === "unit_lost" }))
    .sort((a, b) => (a.dueAt ? Date.parse(a.dueAt) : Infinity) - (b.dueAt ? Date.parse(b.dueAt) : Infinity) || Date.parse(b.createdAt) - Date.parse(a.createdAt));

  const problemItem = (problem: TodayProblemDTO): TodayItemDTO => ({
    title: problem.title, detail: problem.detail, severity: problem.severity, dueAt: problem.dueAt,
    ref: problem.refs?.projectId && PROJECT_KINDS.has(problem.kind) ? { kind: "project", id: problem.refs.projectId, tab: "bookings" } : { kind: "problem", id: problem.id },
  });
  const projectProblems = problems.filter(problem => PROJECT_KINDS.has(problem.kind));
  const warehouseProblems = problems.filter(problem => WAREHOUSE_KINDS.has(problem.kind));

  // People: roles still waiting for an answer on projects that start within a week (or are running).
  const peopleItems: TodayItemDTO[] = [];
  for (const { project } of rows) {
    if (!project.startsAt || Date.parse(project.startsAt) > now + 7 * DAY) continue;
    const waiting = (assignments.get(project.id) ?? []).filter(unconfirmed).length;
    if (waiting > 0) peopleItems.push({ title: `Роли без подтверждения: ${waiting}`, detail: project.name, severity: Date.parse(project.startsAt) - now < 2 * DAY ? "critical" : "warning", dueAt: Date.parse(project.startsAt) > now ? project.startsAt : null, ref: { kind: "project", id: project.id, tab: "crew" } });
  }
  peopleItems.sort((a, b) => (a.dueAt ? Date.parse(a.dueAt) : 0) - (b.dueAt ? Date.parse(b.dueAt) : 0));

  const debtItems: TodayItemDTO[] = dashboard.debts.filter(debt => debt.debtEUR > 0)
    .map(debt => ({ title: "Долг клиента", detail: `${debt.projectName} · ${debt.clientName} · ${eur(debt.debtEUR)}`, severity: "warning" as const, dueAt: null, ref: { kind: "debt" as const, id: debt.projectId } }))
    .sort((a, b) => a.detail.localeCompare(b.detail, "ru"));
  const moneyProblems = problems.filter(problem => problem.kind === "overdue_debt");
  const moneyItems = [...moneyProblems.map(problemItem), ...debtItems];

  const directions: TodayDTO["directions"] = {
    projects: direction(projectProblems.map(problemItem), projectProblems.length),
    warehouse: direction(warehouseProblems.map(problemItem), warehouseProblems.length),
    people: direction(peopleItems, peopleItems.length, rows.length > 0),
    money: direction(moneyItems, moneyItems.length),
  };

  const next = dashboard.upcoming[0] ?? dashboard.current[0] ?? null;
  const nextProject = next?.project.startsAt ? { id: next.project.id, name: next.project.name, clientName: next.clientName, startsAt: next.project.startsAt } : null;
  const readiness: TodayDTO["readiness"] = [];
  if (next) {
    const lines = (reservations.get(next.project.id) ?? []).filter(line => !line.isReserve);
    const total = lines.reduce((sum, line) => sum + line.qty, 0);
    readiness.push({ key: "equipment", total, done: lines.reduce((sum, line) => sum + Math.min(line.qty, line.resolvedUnitIds.length), 0) });
    const crew = (assignments.get(next.project.id) ?? []).filter(active);
    readiness.push({ key: "crew", total: crew.length, done: crew.filter(item => item.status === "accepted").length });
  }

  const events = dashboard.upcoming
    .filter(row => row.project.startsAt && Date.parse(row.project.startsAt) <= now + 10 * DAY)
    .map(row => ({
      projectId: row.project.id, name: row.project.name, startsAt: row.project.startsAt!, endsAt: row.project.endsAt, venueId: row.project.venueId,
      problem: open.find(problem => problem.refs?.projectId === row.project.id)?.title ?? null,
    }));
  return { generatedAt: new Date(now).toISOString(), directions, nextProject, readiness, events, problems };
}

/** B6, v1 rules: warehouse hand-over within 24 h and equipment not yet assigned 48 h before the start. Rules whose data
 * does not exist yet (client answer deadlines, debt due dates, estimate vs approved version) are intentionally absent. */
export function buildQuickActions({ now, dashboard, reservations }: TodayInput, today: TodayDTO): TodayQuickActionDTO[] {
  const shown = new Set(Object.values(today.directions).flatMap(item => item.items.map(entry => `${entry.ref.kind}:${entry.ref.id}:${entry.ref.tab ?? ""}`)));
  const candidates: (TodayQuickActionDTO & { weight: number })[] = [];
  for (const { project } of [...dashboard.current, ...dashboard.upcoming]) {
    if (!project.startsAt) continue;
    const startsIn = Date.parse(project.startsAt) - now;
    if (startsIn > 0 && startsIn <= DAY && (project.operationStage === "prep" || project.operationStage === "pickup")) {
      candidates.push({ title: `Выдача склада: ${project.name}`, subtitle: `Старт через ${Math.max(1, Math.round(startsIn / HOUR))} ч`, ref: { kind: "warehouse", id: project.id }, weight: 5 * (1 + (DAY - startsIn) / DAY) });
    }
    if (startsIn > 0 && startsIn <= 2 * DAY) {
      const lines = (reservations.get(project.id) ?? []).filter(line => !line.isReserve);
      const missing = lines.reduce((sum, line) => sum + Math.max(0, line.qty - line.resolvedUnitIds.length), 0);
      if (missing > 0) candidates.push({ title: `Распределить технику: ${project.name}`, subtitle: `Не хватает единиц: ${missing}`, ref: { kind: "project", id: project.id, tab: "bookings" }, weight: 4 * (1 + (2 * DAY - startsIn) / (2 * DAY)) });
    }
    const ended = project.endsAt ? now - Date.parse(project.endsAt) : -1;
    if (ended >= 0 && ended <= DAY && project.operationStage === "return" && !project.warehouseTurnoverCompletedAt) {
      candidates.push({ title: `Приёмка склада: ${project.name}`, subtitle: "Проект завершился, техника ещё не принята", ref: { kind: "warehouse", id: project.id }, weight: 5 });
    }
  }
  return candidates
    .filter(candidate => !shown.has(`${candidate.ref.kind}:${candidate.ref.id}:${candidate.ref.tab ?? ""}`))
    .sort((a, b) => b.weight - a.weight).slice(0, 2).map(({ weight: _weight, ...action }) => action);
}

const JOURNAL_TITLES: Record<Equipment.JournalAction, string> = {
  created: "Единица добавлена", reserved: "Единица зарезервирована", issued: "Выдано на проект", returned: "Возвращено на склад",
  return_incomplete: "Возврат с некомплектом", return_reversed: "Возврат отменён", sent_to_repair: "Отправлено в ремонт", back_from_repair: "Вернулось из ремонта",
  sent_to_contractor: "Отправлено подрядчику", back_from_contractor: "Вернулось от подрядчика", marked_lost: "Отмечено как утраченное",
  transferred: "Перемещено между складами", installed: "Установлено на площадке", uninstalled: "Снято с площадки", status_changed: "Статус изменён",
};

export async function buildActivity(deps: { equipment: Equipment.EquipmentService; finance: Finance.FinanceService; people: People.PeopleService; projects: Projects.ProjectsService }, limit: number): Promise<ActivityItemDTO[]> {
  const take = Math.min(Math.max(limit, 1), 50);
  const [journal, page, users, projects] = await Promise.all([
    deps.equipment.listJournal({ limit: take }),
    deps.finance.listTransactionsPage({ limit: take, includeVoided: false } as Finance.TransactionPageFilter).catch(() => ({ items: [] as Finance.TransactionDTO[] })),
    deps.people.list().catch(() => [] as People.UserDTO[]),
    deps.projects.listProjectsReadOnly().catch(() => [] as Projects.ProjectDTO[]),
  ]);
  const actor = (id: string | null | undefined) => (id ? users.find(user => user.id === id)?.displayName ?? null : null);
  const projectName = (id: string | null | undefined) => (id ? projects.find(project => project.id === id)?.name ?? "" : "");
  const unitCache = new Map<string, string>();
  const unitLabel = async (entry: Equipment.JournalEntryDTO) => {
    if (entry.unitId) {
      if (!unitCache.has(entry.unitId)) { const unit = await deps.equipment.getUnit(entry.unitId).catch(() => null); unitCache.set(entry.unitId, unit?.assetTag ?? ""); }
      return unitCache.get(entry.unitId)!;
    }
    if (entry.modelId) { const model = await deps.equipment.getModel(entry.modelId).catch(() => null); return `${model?.name ?? ""}${entry.qty ? ` × ${entry.qty}` : ""}`.trim(); }
    return "";
  };
  const fromJournal = await Promise.all(journal.map(async (entry): Promise<ActivityItemDTO> => ({
    at: entry.at, actor: actor(entry.actorId), title: JOURNAL_TITLES[entry.action] ?? entry.action,
    context: [await unitLabel(entry), projectName(entry.projectId)].filter(Boolean).join(" · "),
  })));
  const fromMoney = page.items.map((tx): ActivityItemDTO => ({
    at: tx.createdAt, actor: actor(tx.createdByUserId), title: tx.kind === "income" ? "Поступление" : "Расход",
    context: [`${Math.round(tx.amountEUR * 100) / 100} €`, tx.categoryName ?? "", projectName(tx.projectId)].filter(Boolean).join(" · "),
  }));
  const now = Date.now();
  return [...fromJournal, ...fromMoney].filter(item => Date.parse(item.at) <= now).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, take);
}
