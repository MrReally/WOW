import type {
  ApexDashboardDTO,
  ApexRentalRow,
  Equipment,
  Finance,
  People,
  Projects,
  Venues,
  Problem,
  Currency,
  TodayDTO,
  TodayQuickActionDTO,
  ActivityItemDTO,
} from "@sever/contracts";
import { buildActivity, buildQuickActions, buildToday, type TodayInput } from "./today.js";

// Apex is the dispatcher view. It owns NO data — it composes the public
// contracts of equipment, projects and finance. This is exactly how a future
// "apex" service would call its neighbors over the network.

export interface ApexDeps {
  equipment: Equipment.EquipmentService;
  projects: Projects.ProjectsService;
  finance: Finance.FinanceService;
  people: People.PeopleService;
  /** Optional: names of project venues for the event list on Today. */
  venues?: Venues.VenuesService;
}

export interface ApexService {
  dashboard(readOnly?: boolean): Promise<ApexDashboardDTO>;
  /** B1: direction chips, next project, readiness, 10-day events and problems with deadlines. */
  today(): Promise<TodayDTO>;
  /** B6: up to two contextual actions that are not already shown as problems. */
  quickActions(): Promise<TodayQuickActionDTO[]>;
  /** B7: domain activity (equipment journal + money), not the HTTP audit. */
  activity(limit?: number): Promise<ActivityItemDTO[]>;
}

export function createApexService(deps: ApexDeps): ApexService {
  const todayInput = async (): Promise<TodayInput> => {
    const now = Date.now();
    const dashboard = await service.dashboard(true);
    const rows = [...dashboard.current, ...dashboard.upcoming].filter(row => !row.project.startsAt || Date.parse(row.project.startsAt) <= now + 10 * 86_400_000);
    const [assignmentList, reservationList, venueList, equipmentModels] = await Promise.all([
      Promise.all(rows.map(row => deps.projects.listAssignments(row.project.id).catch(() => []))),
      Promise.all(rows.map(row => deps.projects.listReservations(row.project.id).catch(() => []))),
      deps.venues ? deps.venues.list().catch(() => []) : Promise.resolve([]),
      deps.equipment.listModels().catch(() => []),
    ]);
    const planningSerialModels = new Set(equipmentModels.filter(model => model.trackingMode === "serial" && (model.effectiveReservationAssignmentMode ?? "planning") === "planning").map(model => model.id));
    return { now, dashboard, planningSerialModels, assignments: new Map(rows.map((row, index) => [row.project.id, assignmentList[index]!])), reservations: new Map(rows.map((row, index) => [row.project.id, reservationList[index]!])), venues: new Map(venueList.map(venue => [venue.id, venue.name])) };
  };
  const service: ApexService = {
    async today() { return buildToday(await todayInput()); },
    async quickActions() { const input = await todayInput(); return buildQuickActions(input, buildToday(input)); },
    activity(limit = 10) { return buildActivity(deps, limit); },    async dashboard(readOnly = false): Promise<ApexDashboardDTO> {
      const now = Date.now();
      const [allProjects, clients] = await Promise.all([
        readOnly ? deps.projects.listProjectsReadOnly() : deps.projects.listProjects(),
        deps.projects.listClients(),
      ]);
      const clientName = (id: string) => clients.find((c) => c.id === id)?.name ?? "—";

      const buildRow = async (p: Projects.ProjectDTO): Promise<ApexRentalRow> => {
        const [unitsOnProject, finance] = await Promise.all([
          deps.equipment.countUnitsOnProject(p.id),
          deps.finance.projectFinance(p.id).catch(() => null),
        ]);
        return { project: p, clientName: clientName(p.clientId), unitsOnProject, finance };
      };

      const isCurrent = (p: Projects.ProjectDTO) => {
        if (!p.startsAt || !p.endsAt) return false;
        const start = Date.parse(p.startsAt);
        const end = Date.parse(p.endsAt);
        return (
          (p.status === "in_progress" || p.status === "confirmed") &&
          start <= now &&
          end >= now
        );
      };
      const isUpcoming = (p: Projects.ProjectDTO) =>
        !!p.startsAt && (p.status === "confirmed" || p.status === "draft" || p.status === "in_progress") && Date.parse(p.startsAt) > now;

      const byStart = (a: ApexRentalRow, b: ApexRentalRow) => Date.parse(a.project.startsAt!) - Date.parse(b.project.startsAt!);
      const current = (await Promise.all(allProjects.filter(isCurrent).map(buildRow))).sort(byStart);
      const upcoming = (await Promise.all(allProjects.filter(isUpcoming).map(buildRow))).sort(byStart);

      const [equipProblems, projProblems, debts, openContractorItems, contractorDebts, accounts] = await Promise.all([
        deps.equipment.listProblems(),
        readOnly ? deps.projects.listProblemsReadOnly() : deps.projects.listProblems(),
        deps.finance.outstandingDebts(),
        deps.projects.listOpenContractorItems(),
        deps.projects.contractorDebts(),
        deps.finance.listAccounts(),
      ]);
      const contractorProblems: Problem[] = openContractorItems
        .map((item): Problem | null => {
          const p = allProjects.find((x) => x.id === item.projectId);
          if (!p?.endsAt || Date.parse(p.endsAt) > now) return null;
          return {
            id: `contractor-return-${item.id}`,
            kind: "contractor_return_due",
            severity: "warning",
            title: "Не возвращено подрядчику",
            detail: `${item.name} × ${item.qty} нужно вернуть подрядчику после проекта`,
            refs: { projectId: item.projectId, contractorId: item.contractorId, contractorItemId: item.id },
            resolved: false,
            createdAt: p.endsAt,
            resolvedAt: null,
          } satisfies Problem;
        })
        .filter((p): p is Problem => p !== null);
      const problems: Problem[] = [...equipProblems, ...projProblems, ...contractorProblems].sort(
        (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
      );

      const debtRows = debts.map((d) => {
        const p = allProjects.find((x) => x.id === d.projectId);
        return {
          projectId: d.projectId,
          projectName: p?.name ?? "—",
          clientName: p ? clientName(p.clientId) : "—",
          debtEUR: d.debtEUR,
        };
      });
      const projectFinances = [...current, ...upcoming].map((r) => r.finance).filter((f): f is Finance.ProjectFinanceDTO => f !== null);
      const revenueEUR = round2(projectFinances.reduce((s, f) => s + f.revenueEUR, 0));
      const paidEUR = round2(projectFinances.reduce((s, f) => s + f.prepaidEUR, 0));
      const recordedCostEUR = round2(projectFinances.reduce((s, f) => s + f.costEUR, 0));
      const clientDebtEUR = round2(debtRows.reduce((s, d) => s + d.debtEUR, 0));
      const contractorDebtEUR = round2(contractorDebts.reduce((s, d) => s + d.debtEUR, 0));
      const byCurrency = new Map<string, number>();
      for (const a of accounts) byCurrency.set(a.currency, round2((byCurrency.get(a.currency) ?? 0) + a.balance));

      return {
        generatedAt: new Date().toISOString(),
        current,
        upcoming,
        problems,
        debts: debtRows,
        financeSummary: {
          revenueEUR,
          paidEUR,
          clientDebtEUR,
          recordedCostEUR,
          contractorDebtEUR,
          profitAfterRecordedCostEUR: round2(revenueEUR - recordedCostEUR - contractorDebtEUR),
          accountBalances: [...byCurrency.entries()].map(([currency, balance]) => ({ currency: currency as Currency, balance })),
        },
      };
    },
  };
  return service;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
