import type {
  ActivityItemDTO, ApexDashboardDTO, Equipment, Finance, People, Problem, Projects,
  TodayDTO, TodayDirectionDTO, TodayEventDTO, TodayItemDTO, TodayProblemDTO, TodayQuickActionDTO,
} from "@sever/contracts";

// "Сегодня" (design v2). Composes existing module contracts only: no tables of its own,
// problems stay derived (Problem rows come from equipment/projects, see CLAUDE.md).

const HOUR = 3_600_000, DAY = 24 * HOUR;
const TZ = "Europe/Belgrade";
const WAREHOUSE_KINDS = new Set<Problem["kind"]>(["incomplete_return", "unit_lost", "unit_repair", "contractor_return_due"]);
const PROJECT_KINDS = new Set<Problem["kind"]>(["reservation_conflict", "kit_incomplete"]);
const MAX_ITEMS = 6;
const MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];

export interface TodayInput {
  now: number;
  dashboard: ApexDashboardDTO;
  assignments: Map<string, Projects.AssignmentDTO[]>;
  reservations: Map<string, Projects.ReservationDTO[]>;
  /** Serial models assigned ahead of pickup; counted stock has no unit numbers. */
  planningSerialModels?: Set<string>;
  /** Venue names by id; empty when the venues module is not wired. */
  venues?: Map<string, string>;
}

const unconfirmed = (assignment: Projects.AssignmentDTO) => assignment.status === "added" || assignment.status === "invited";
const active = (assignment: Projects.AssignmentDTO) => assignment.status !== "cancelled" && assignment.status !== "declined";
const eur = (value: number) => `${Math.round(value * 100) / 100} €`;
const isoDay = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(ms));
const hhmm = (ms: number) => new Intl.DateTimeFormat("ru-RU", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));
const dayDiff = (ms: number, now: number) => Math.round((Date.parse(isoDay(ms)) - Date.parse(isoDay(now))) / DAY);
/** "сегодня 07:00", "завтра 07:00", "12 июн 07:00" */
export function whenPhrase(ms: number, now: number): string {
  const diff = dayDiff(ms, now);
  if (diff === 0) return `сегодня ${hhmm(ms)}`;
  if (diff === 1) return `завтра ${hhmm(ms)}`;
  const [, month, day] = isoDay(ms).split("-").map(Number);
  return `${day} ${MONTHS[month! - 1]} ${hhmm(ms)}`;
}
const riskOf = (severity: Problem["severity"]): TodayItemDTO["severity"] => (severity === "info" ? "none" : "risk");
const direction = (items: TodayItemDTO[], count: number, ok: TodayItemDTO, evaluated = true): TodayDirectionDTO => ({
  state: !evaluated ? "none" : count > 0 ? "risk" : "ok", count, items: count > 0 ? items.slice(0, MAX_ITEMS) : evaluated ? [ok] : [],
});

export function buildToday({ now, dashboard, assignments, reservations, planningSerialModels, venues = new Map() }: TodayInput): TodayDTO {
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
    title: problem.title,
    detail: problem.dueAt ? `${problem.detail} · старт ${whenPhrase(Date.parse(problem.dueAt), now)}` : problem.detail,
    severity: riskOf(problem.severity),
    ref: problem.refs?.projectId && PROJECT_KINDS.has(problem.kind) ? { kind: "project", id: problem.refs.projectId, tab: "bookings" } : { kind: "problem", id: problem.id },
  });
  const projectProblems = problems.filter(problem => PROJECT_KINDS.has(problem.kind));
  const warehouseProblems = problems.filter(problem => WAREHOUSE_KINDS.has(problem.kind));

  // People: roles still waiting for an answer on projects that start within a week (or are running).
  const peopleItems: TodayItemDTO[] = [];
  const peopleSorted: { at: number; item: TodayItemDTO }[] = [];
  for (const { project } of rows) {
    if (!project.startsAt || Date.parse(project.startsAt) > now + 7 * DAY) continue;
    const waiting = (assignments.get(project.id) ?? []).filter(unconfirmed).length;
    if (waiting > 0) peopleSorted.push({ at: Date.parse(project.startsAt), item: { title: `${project.name}: роли без подтверждения — ${waiting}`, detail: `старт ${whenPhrase(Date.parse(project.startsAt), now)}`, severity: "risk", ref: { kind: "project", id: project.id, tab: "crew" } } });
  }
  peopleSorted.sort((a, b) => a.at - b.at).forEach(entry => peopleItems.push(entry.item));

  const debtItems: TodayItemDTO[] = dashboard.debts.filter(debt => debt.debtEUR > 0)
    .map(debt => ({ title: "Долг клиента", detail: `${debt.projectName} · ${debt.clientName} · ${eur(debt.debtEUR)}`, severity: "risk" as const, ref: { kind: "finance" as const, tab: "debts" } }))
    .sort((a, b) => a.detail.localeCompare(b.detail, "ru"));
  const moneyItems = [...problems.filter(problem => problem.kind === "overdue_debt").map(problemItem), ...debtItems];

  const directions: TodayDTO["directions"] = {
    projects: direction(projectProblems.map(problemItem), projectProblems.length, { title: "Проблем по проектам нет", detail: "", severity: "ok", ref: { kind: "projects", tab: "problems" } }),
    warehouse: direction(warehouseProblems.map(problemItem), warehouseProblems.length, { title: "Проблем по складу нет", detail: "", severity: "ok", ref: { kind: "warehouse", tab: "overview" } }),
    people: direction(peopleItems, peopleItems.length, { title: "Все роли подтверждены", detail: "", severity: "ok", ref: { kind: "people", tab: "people" } }, rows.length > 0),
    money: direction(moneyItems, moneyItems.length, { title: "Просроченных долгов нет", detail: "", severity: "ok", ref: { kind: "finance", tab: "debts" } }),
  };

  const next = dashboard.upcoming[0] ?? dashboard.current[0] ?? null;
  const readiness: TodayDTO["readiness"] = [];
  let nextProject: TodayDTO["nextProject"] = null;
  if (next?.project.startsAt) {
    const project = next.project;
    const nextProblem = projectProblems.find(problem => problem.refs?.projectId === project.id);
    nextProject = {
      title: project.name, when: whenPhrase(Date.parse(project.startsAt!), now), projectId: project.id,
      primaryAction: nextProblem ? { label: "К проблеме", ref: { kind: "project", id: project.id, tab: "bookings" } } : { label: "К проекту", ref: { kind: "project", id: project.id, tab: "overview" } },
    };
    const lines = (reservations.get(project.id) ?? []).filter(line => !line.isReserve);
    const serialLines = lines.filter(line => !planningSerialModels || planningSerialModels.has(line.modelId));
    const total = serialLines.reduce((sum, line) => sum + line.qty, 0);
    const done = serialLines.reduce((sum, line) => sum + Math.min(line.qty, line.resolvedUnitIds.length), 0);
    readiness.push({ label: "Оборудование", value: total > 0 ? `${done}/${total}` : "—", ok: lines.length > 0 && done >= total, tip: total === 0 ? (lines.length ? "Заранее назначать номера не требуется" : "Оборудование в проекте не задано") : done >= total ? "Все единицы назначены" : `Не назначено единиц: ${total - done}` });
    const crew = (assignments.get(project.id) ?? []).filter(active);
    const accepted = crew.filter(item => item.status === "accepted").length;
    readiness.push({ label: "Монтажники", value: `${accepted}/${crew.length}`, ok: crew.length > 0 && accepted >= crew.length, tip: crew.length === 0 ? "Люди на проект не назначены" : accepted >= crew.length ? "Все подтвердили участие" : `Ждём подтверждения: ${crew.length - accepted}` });
  }

  const events: TodayEventDTO[] = dashboard.upcoming
    .filter(row => row.project.startsAt && Date.parse(row.project.startsAt) <= now + 10 * DAY)
    .map(({ project }) => {
      const startsAt = Date.parse(project.startsAt!);
      const lines: TodayEventDTO["lines"] = open
        .filter(problem => problem.refs?.projectId === project.id && problem.severity !== "info")
        .slice(0, 2).map(problem => ({ kind: "risk" as const, text: problem.title }));
      const missing: string[] = [];
      if (!(reservations.get(project.id) ?? []).some(line => !line.isReserve)) missing.push("оборудование");
      if (!(assignments.get(project.id) ?? []).some(active)) missing.push("люди");
      if (!project.venueId) missing.push("площадка");
      if (missing.length) lines.push({ kind: "none", text: `Нет данных: ${missing.join(", ")}` });
      const venue = project.venueId ? venues.get(project.venueId) ?? "" : "";
      return { date: isoDay(startsAt), time: hhmm(startsAt), title: project.name, place: [project.status === "draft" ? "Предварительно" : "", venue].filter(Boolean).join(" · ") || "площадка не указана", lines, ref: { kind: "project" as const, id: project.id, tab: "overview" } };
    });
  return { generatedAt: new Date(now).toISOString(), directions, nextProject, readiness, events, problems };
}

/** B6, v1 rules: warehouse hand-over within 24 h, equipment not yet assigned 48 h before the start and warehouse intake after the end.
 * Rules whose data does not exist yet (client answer deadlines, debt due dates, estimate vs approved version) are intentionally absent. */
export function buildQuickActions({ now, dashboard, reservations, planningSerialModels }: TodayInput, today: TodayDTO): TodayQuickActionDTO[] {
  const key = (ref: { kind: string; id?: string; tab?: string }) => `${ref.kind}:${ref.id ?? ""}:${ref.tab ?? ""}`;
  const shown = new Set(Object.values(today.directions).flatMap(item => item.items.map(entry => key(entry.ref))));
  const candidates: (TodayQuickActionDTO & { weight: number })[] = [];
  for (const { project } of [...dashboard.current, ...dashboard.upcoming]) {
    if (!project.startsAt) continue;
    const startsIn = Date.parse(project.startsAt) - now;
    if (startsIn > 0 && startsIn <= DAY && (project.operationStage === "prep" || project.operationStage === "pickup")) {
      candidates.push({ title: `Выдача: ${project.name}`, subtitle: `Старт ${whenPhrase(Date.parse(project.startsAt), now)}`, ref: { kind: "warehouse", id: project.id }, weight: 5 * (1 + (DAY - startsIn) / DAY) });
    }
    if (startsIn > 0 && startsIn <= 2 * DAY) {
      const lines = (reservations.get(project.id) ?? []).filter(line => !line.isReserve && (!planningSerialModels || planningSerialModels.has(line.modelId)));
      const missing = lines.reduce((sum, line) => sum + Math.max(0, line.qty - line.resolvedUnitIds.length), 0);
      if (missing > 0) candidates.push({ title: `Распределить технику: ${project.name}`, subtitle: `Без назначенных номеров: ${missing}`, ref: { kind: "project", id: project.id, tab: "bookings" }, weight: 4 * (1 + (2 * DAY - startsIn) / (2 * DAY)) });
    }
    const ended = project.endsAt ? now - Date.parse(project.endsAt) : -1;
    if (ended >= 0 && ended <= DAY && project.operationStage === "return" && !project.warehouseTurnoverCompletedAt) {
      candidates.push({ title: `Приёмка: ${project.name}`, subtitle: "Проект завершился, техника ещё не принята", ref: { kind: "warehouse", id: project.id }, weight: 5 });
    }
  }
  return candidates
    .filter(candidate => !shown.has(key(candidate.ref)))
    .sort((a, b) => b.weight - a.weight).slice(0, 2).map(({ weight: _weight, ...action }) => action);
}

const JOURNAL_TITLES: Record<Equipment.JournalAction, string> = {
  created: "Единица добавлена", reserved: "Единица зарезервирована", issued: "Выдано на проект", returned: "Возвращено на склад",
  return_incomplete: "Возврат с некомплектом", return_reversed: "Возврат отменён", replacement_detached: "Заменён на проекте (в ремонте)", sent_to_repair: "Отправлено в ремонт", back_from_repair: "Вернулось из ремонта",
  sent_to_contractor: "Отправлено подрядчику", back_from_contractor: "Вернулось от подрядчика", marked_lost: "Отмечено как утраченное",
  transferred: "Перемещено между складами", installed: "Установлено на площадке", uninstalled: "Снято с площадки", status_changed: "Статус изменён", stock_corrected: "Сверка остатка",
};
const RISKY = new Set<Equipment.JournalAction>(["return_incomplete", "return_reversed", "sent_to_repair", "marked_lost"]);
const GOOD = new Set<Equipment.JournalAction>(["issued", "returned", "back_from_repair", "back_from_contractor", "installed"]);

export const initialsOf = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]!.toUpperCase()).join("");

export async function buildActivity(deps: { equipment: Equipment.EquipmentService; finance: Finance.FinanceService; people: People.PeopleService; projects: Projects.ProjectsService }, limit: number, now = Date.now()): Promise<ActivityItemDTO[]> {
  const take = Math.min(Math.max(limit, 1), 50);
  const [journal, page, users, projects] = await Promise.all([
    deps.equipment.listJournal({ limit: take }),
    deps.finance.listTransactionsPage({ limit: take, includeVoided: false } as Finance.TransactionPageFilter).catch(() => ({ items: [] as Finance.TransactionDTO[] })),
    deps.people.list().catch(() => [] as People.UserDTO[]),
    deps.projects.listProjectsReadOnly().catch(() => [] as Projects.ProjectDTO[]),
  ]);
  const actor = (id: string | null | undefined) => { const name = id ? users.find(user => user.id === id)?.displayName : null; return name ? { name, initials: initialsOf(name) } : null; };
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
    at: entry.at, actor: actor(entry.actorId), title: JOURNAL_TITLES[entry.action] ?? entry.action, kind: RISKY.has(entry.action) ? "risk" : GOOD.has(entry.action) ? "ok" : "info",
    context: [await unitLabel(entry), projectName(entry.projectId)].filter(Boolean).join(" · "),
  })));
  const fromMoney = page.items.map((tx): ActivityItemDTO => ({
    at: tx.createdAt, actor: actor(tx.createdByUserId), title: tx.kind === "income" ? "Поступление" : "Расход", kind: tx.kind === "income" ? "ok" : "info",
    context: [`${Math.round(tx.amountEUR * 100) / 100} €`, tx.categoryName ?? "", projectName(tx.projectId)].filter(Boolean).join(" · "),
  }));
  const fromProjects = projects.map((project): ActivityItemDTO => ({ at: project.createdAt, actor: null, title: "Проект создан", kind: "info", context: project.name }));
  return [...fromJournal, ...fromMoney, ...fromProjects].filter(item => Date.parse(item.at) <= now).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, take);
}
