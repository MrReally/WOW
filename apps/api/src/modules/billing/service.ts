import type { Equipment, Finance, ID, People, Projects, Venues } from "@sever/contracts";
import { amountAfterDiscountEUR, discountAmountEUR, projectRentalDays } from "@sever/contracts";
import { NotFound } from "../../core/errors.js";
import { createFullExportCsv } from "./export.js";
import { createTransactionCashExportCsv } from "./transactionExport.js";

// Billing is a read-only aggregator (like Apex): it owns no data and composes
// the public services of projects, equipment, finance and people to produce a
// project invoice / cost estimate. The rental bill is derived from reservations
// (qty × daily price × days); costs from crew rates + recorded expenses.

export interface BillingDeps {
  projects: Projects.ProjectsService;
  equipment: Equipment.EquipmentService;
  finance: Finance.FinanceService;
  people: People.PeopleService;
  venues: Venues.VenuesService;
}

export interface BillingService {
  projectInvoice(projectId: ID): Promise<Finance.ProjectInvoiceDTO>;
  outstandingClientDebts(): Promise<Finance.ProjectFinanceDTO[]>;
  contractorDebts(excludedProjectIds?: string[]): Promise<Projects.ContractorDebtDTO[]>;
  fullExportCsv(canViewProjectNotes: boolean, excludedProjectIds?: string[]): Promise<string>;
  transactionCashExportCsv(filter: { from: string; to: string }): Promise<string>;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
export function createBillingService(deps: BillingDeps): BillingService {
  async function projectInvoice(projectId: ID): Promise<Finance.ProjectInvoiceDTO> {
    const project = await deps.projects.getProject(projectId);
    if (!project) throw NotFound("project", projectId);

    const [reservations, kitReservations, assignments, projectRoles, models, types, txs, contractorItems, estimateLines, estimateSettings, fxRates, writtenOffEUR, exclusions] = await Promise.all([
      deps.projects.listReservations(projectId),
      deps.projects.listKitReservations?.(projectId) ?? Promise.resolve([]),
      deps.projects.listAssignments(projectId),
      deps.projects.listProjectRoles(projectId),
      deps.equipment.listModels(),
      deps.equipment.listTypes(),
      deps.finance.listTransactions({ projectId }),
      deps.projects.listContractorItems(projectId),
      deps.finance.listProjectEstimateLines(projectId),
      deps.finance.getProjectEstimateSettings(projectId),
      deps.finance.listFxRates(),
      deps.finance.projectWriteoffEUR(projectId),
      deps.finance.listProjectEstimateExclusions(projectId),
    ]);
    const rsdRateToEUR = fxRates.find((rate) => rate.currency === "RSD")?.rateToEUR ?? 0;
    const modelMap = new Map(models.map((m) => [m.id, m]));
    const typeName = new Map(types.map((t) => [t.id, t.name]));
    const projectDays = project.rentalDays ?? projectRentalDays(project.startsAt, project.endsAt);

    const kitChildIds=new Set(kitReservations.flatMap(kit=>kit.components.map(component=>component.reservationId)));
    const ownLines: Finance.InvoiceLineDTO[] = reservations.filter((r) => !r.isReserve && !kitChildIds.has(r.id)).map((r) => {
      const m = modelMap.get(r.modelId);
      const price = m?.dailyPriceEUR ?? 0;
      return {
        refId: r.id,
        source: "equipment",
        section: (m && typeName.get(m.typeId)) || "Equipment",
        label: m ? [m.subtype, m.name].filter(Boolean).join(" ") : r.modelId,
        detail: "",
        qty: r.qty,
        unitEUR: price,
        periods: projectDays,
        amountEUR: round2(price * r.qty * projectDays),
        costEUR: 0,
      };
    });
    const kitLines: Finance.InvoiceLineDTO[] = kitReservations.filter(kit=>!kit.isReserve).map(kit=>{
      const unitEUR=kit.dailyPriceEUR ?? 0;
      return {refId:kit.id,source:"equipment",section:"Equipment",label:kit.kitName,detail:kit.components.map(component=>`${component.modelName} × ${component.qtyPerKit}`).join(", "),qty:kit.qty,unitEUR:round2(unitEUR),periods:projectDays,amountEUR:round2(unitEUR*kit.qty*projectDays),costEUR:0};
    });
    const contractorLines: Finance.InvoiceLineDTO[] = contractorItems.map((it) => {
      const periods = it.pricingMode === "per_day" ? projectDays : 1;
      return {
        refId: it.id,
        source: "contractor",
        section: it.kind === "delivery" ? "Delivery" : it.kind === "setup" ? "Setup" : "Equipment",
        label: it.name,
        // Contractor details are operational-only and must never appear in a
        // client estimate, including for legacy rows that still have a note.
        detail: "",
        qty: it.qty,
        unitEUR: it.priceEUR,
        periods,
        amountEUR: round2(it.priceEUR * it.qty * periods),
        costEUR: round2(it.costEUR * it.qty * periods),
      };
    });
    const derivedRentalLines = [...ownLines, ...kitLines, ...contractorLines];
    const contractorCostEUR = round2(contractorLines.reduce((s, l) => s + l.costEUR, 0));

    const laborLines: Finance.InvoiceLineDTO[] = projectRoles.length > 0
      ? projectRoles
          .filter((role) => role.rateEUR != null)
          .map((role) => {
            return {
              refId: role.id,
              source: "labor",
              section: "Crew",
              label: role.title,
              quoteRoleTitle: role.title,
              detail: "",
              qty: role.requiredCount,
              unitEUR: round2(role.rateEUR ?? 0),
              periods: 1,
              amountEUR: round2((role.rateEUR ?? 0) * role.requiredCount),
              costEUR: round2((role.rateEUR ?? 0) * role.requiredCount),
            };
          })
      : assignments
          .filter((a) => (a.status === "added" || a.status === "accepted") && a.rateEUR != null)
          .map((a) => ({
            refId: a.id,
            source: "labor",
            section: "Crew",
            label: a.roleNote || "crew",
            detail: "",
            qty: 1,
            unitEUR: round2(a.rateEUR ?? 0),
            periods: 1,
            amountEUR: round2(a.rateEUR ?? 0),
            costEUR: round2(a.rateEUR ?? 0),
          }));
    const laborEUR = round2(laborLines.reduce((s, l) => s + l.amountEUR, 0));
    const estimateBySource = new Map(estimateLines.filter((line) => line.sourceRefId).map((line) => [line.sourceRefId!, line]));
    const contractorItemIds = new Set(contractorItems.map((item) => item.id));
    const excluded = new Set(exclusions.map(item => `${item.source === "manual" ? "manual" : "linked"}:${item.refId}`));
    const effectiveDerived = [...derivedRentalLines, ...laborLines].flatMap((derived) => {
      const saved = estimateBySource.get(derived.refId);
      if (saved?.hidden) return [];
      const clientExcluded = excluded.has(`linked:${derived.refId}`);
      return [saved ? {
        refId: saved.id,
        source: derived.source,
        clientExcluded,
        section: saved.section,
        label: saved.name,
        detail: contractorItemIds.has(derived.refId) ? "" : saved.comment,
        qty: saved.qty,
        unitEUR: saved.qty ? round2(amountAfterDiscountEUR(saved.priceEUR, saved.discountType, saved.discountValue, rsdRateToEUR) / saved.qty) : saved.priceEUR,
        periods: 1,
        amountEUR: amountAfterDiscountEUR(saved.priceEUR, saved.discountType, saved.discountValue, rsdRateToEUR),
        costEUR: saved.costEUR,
      } : { ...derived, clientExcluded }];
    });
    const manualLines: Finance.InvoiceLineDTO[] = estimateLines.filter((line) => line.source === "manual" && !line.hidden).map((line) => ({
      refId: line.id,
      source: "manual",
      clientExcluded: excluded.has(`manual:${line.sourceRefId ?? line.id}`),
      section: line.section,
      label: line.name,
      detail: line.comment,
      qty: line.qty,
      unitEUR: line.qty ? round2(amountAfterDiscountEUR(line.priceEUR, line.discountType, line.discountValue, rsdRateToEUR) / line.qty) : line.priceEUR,
      periods: 1,
      amountEUR: amountAfterDiscountEUR(line.priceEUR, line.discountType, line.discountValue, rsdRateToEUR),
      costEUR: line.manualCost?.effectiveEUR ?? line.costEUR,
    }));
    const rentalLines: Finance.InvoiceLineDTO[] = [...effectiveDerived, ...manualLines];
    const subtotalEUR = round2(rentalLines.reduce((sum, line) => sum + (line.clientExcluded ? 0 : line.amountEUR), 0));
    const discountEUR = discountAmountEUR(subtotalEUR, estimateSettings.totalDiscountType, estimateSettings.totalDiscountValue, rsdRateToEUR);
    const rentalEUR = round2(subtotalEUR - discountEUR);

    let paidEUR = 0;
    let recordedIncomeEUR = 0;
    let recordedExpenseEUR = 0;
    for (const t of txs) {
      if (t.kind === "income" && (t.category === "prepayment" || t.category === "debt_settlement")) paidEUR += t.amountEUR;
      else if (t.kind === "income" && t.category === "rental_revenue") recordedIncomeEUR += t.amountEUR;
      // Paying a planned obligation settles it; it is not a second cost.
      else if (t.kind === "expense" && !t.assignmentId && !t.contractorId && !t.includedInEstimate && !t.estimateLineId) recordedExpenseEUR += t.amountEUR;
    }
    paidEUR = round2(paidEUR);
    recordedIncomeEUR = round2(recordedIncomeEUR);
    recordedExpenseEUR = round2(recordedExpenseEUR);

    const invoiceEUR = round2(Math.max(0, rentalEUR - writtenOffEUR));
    const plannedCostEUR = estimateLines.length > 0
      ? round2(rentalLines.reduce((sum, line) => sum + line.costEUR, 0))
      : round2(laborEUR + contractorCostEUR);
    const costEUR = round2(plannedCostEUR + recordedExpenseEUR);

    return {
      projectId,
      days: projectDays,
      rentalLines,
      subtotalEUR,
      discountEUR,
      rentalEUR,
      laborLines,
      laborEUR,
      contractorCostEUR,
      recordedExpenseEUR,
      recordedIncomeEUR,
      paidEUR,
      writtenOffEUR,
      invoiceEUR,
      costEUR,
      profitEUR: round2(invoiceEUR - costEUR),
      dueEUR: round2(invoiceEUR - paidEUR),
    };
  }

  return {
    async projectInvoice(projectId) {
      return projectInvoice(projectId);
    },
    async outstandingClientDebts() {
      const projects = await deps.projects.listProjects();
      const rows = await Promise.all(
        projects
          .filter((p) => (p.status === "completed" || p.status === "awaiting_payment" || p.status === "awaiting_payouts") && p.financeTracked)
          .map(async (p) => ({ project: p, invoice: await projectInvoice(p.id) }))
      );
      return rows
        .filter(({ invoice }) => invoice.dueEUR > 0)
        .map(({ project, invoice }) => ({
          projectId: project.id,
          revenueEUR: invoice.invoiceEUR,
          prepaidEUR: invoice.paidEUR,
          costEUR: invoice.costEUR,
          debtEUR: invoice.dueEUR,
        }));
    },
    async contractorDebts(excludedProjectIds = []) {
      const projects = (await deps.projects.listProjects()).filter(p => !excludedProjectIds.includes(p.id) && p.financeTracked && p.status !== "cancelled");
      const totals = new Map<string, number>();
      for (const project of projects) {
        const [items, transactions] = await Promise.all([deps.projects.listContractorItems(project.id), deps.finance.listTransactions({ projectId: project.id, includeVoided: true })]);
        const payable = items.filter(item => !item.sitePlanningOnly);
        for (const contractorId of new Set(payable.map(item => item.contractorId))) {
          const positions = payable.filter(item => item.contractorId === contractorId);
          const payments = transactions.filter(t => t.contractorId === contractorId && t.kind === "expense" && !t.voidedAt);
          const hasLedger = transactions.some(t => t.contractorId === contractorId && t.kind === "expense");
          // Legacy paid markers are respected only where no ledger payment exists.
          const periods = project.rentalDays ?? projectRentalDays(project.startsAt, project.endsAt);
          const due = positions.reduce((sum, item) => sum + (hasLedger || !item.paidAt ? item.costEUR * item.qty * (item.pricingMode === "per_day" ? periods : 1) : 0), 0);
          const paid = payments.reduce((sum, t) => sum + t.amountEUR, 0);
          totals.set(contractorId, (totals.get(contractorId) ?? 0) + Math.max(0, round2(due - paid)));
        }
      }
      return [...totals].filter(([, debt]) => debt > 0).map(([contractorId, debtEUR]) => ({ contractorId, debtEUR: round2(debtEUR) }));
    },
    async fullExportCsv(canViewProjectNotes, excludedProjectIds) {
      return createFullExportCsv(deps, canViewProjectNotes, excludedProjectIds);
    },
    async transactionCashExportCsv(filter) {
      return createTransactionCashExportCsv(deps, filter);
    },
  };
}
