// Composition root. Wires modules together: each module gets the shared db pool
// and event bus, and exposes its public service. Cross-module references use
// only those public services (never internals) — the same way separate services
// would call each other. This file is the one place that knows the whole graph.

import { pool } from "./core/db.js";
import { EventBus } from "./core/eventBus.js";
import type { RouteContext } from "./core/module.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

import { createPeopleModule } from "./modules/people/index.js";
import { createEquipmentModule, siteOwnTargets, siteContractorIds } from "./modules/equipment/index.js";
import { createProjectsModule } from "./modules/projects/index.js";
import { hasSupplierPayment, createFinanceModule, syncContractorEstimate, siteEstimateIsEmpty, writeSiteEstimate } from "./modules/finance/index.js";
import { createVenuesModule } from "./modules/venues/index.js";
import { createPlansModule } from "./modules/plans/index.js";
import { createNotificationsModule } from "./modules/notifications/index.js";
import { createCatalogModule } from "./modules/catalog/index.js";
import { createOperationsModule } from "./modules/operations/index.js";
import { createAuditModule } from "./modules/audit/index.js";
import { createTransportModule } from "./modules/transport/index.js";
import { createAppSettingsModule } from "./modules/appSettings/index.js";
import { createContractorsModule, siteContractorTargets } from "./modules/contractors/index.js";
import { createSuppliesModule } from "./modules/supplies/index.js";
import { createSiteIntegrationModule } from "./modules/siteIntegration/index.js";
import { createApexService, type ApexDeps } from "./modules/apex/service.js";
import { forSiteViewer, registerSiteProjectGuard } from "./siteProjectGuard.js";
import { registerApexRoutes } from "./modules/apex/routes.js";
import { createBillingService } from "./modules/billing/service.js";
import { registerBillingRoutes } from "./modules/billing/routes.js";
import { editTelegramMessage, sendTelegramDocument, sendTelegramMessage, sendTelegramPhoto, setTelegramMessageLogger } from "./core/telegram.js";
import { formatDateTimeValue, formatDateValue, projectRentalDays, type AuthContext, type Notifications, type People, type Projects } from "@sever/contracts";
import type { DomainEvent } from "./core/eventBus.js";
import { BadRequest, Forbidden, NotFound } from "./core/errors.js";
import { projectViewer, requirePermission } from "./core/auth.js";
import { issuedElsewhere } from "./core/issuedElsewhere.js";

export function createModules(bus: EventBus = new EventBus()) {
  const people = createPeopleModule(pool, bus);
  const equipment = createEquipmentModule(pool, bus);
  let projects!: ReturnType<typeof createProjectsModule>;
  const contractors = createContractorsModule(pool, id => projects.service.isContractorCatalogItemUsed(id));
  const appSettings = createAppSettingsModule(pool, bus);
  const venues = createVenuesModule(pool);
  projects = createProjectsModule(
    pool,
    bus,
    (unitIds) => Promise.all(unitIds.map((unitId) => equipment.service.getUnit(unitId))),
    (modelIds) => Promise.all(modelIds.map((modelId) => equipment.service.getModel(modelId))),
    (kitId) => equipment.service.getKit(kitId),
    appSettings.service,
    async (venueId) => venueId ? (await venues.service.get(venueId))?.name ?? null : null,
    async (ids) => (await contractors.service.listEquipment()).filter(item=>ids.includes(item.id)).map(item=>({id:item.id,maxQty:item.maxQty,note:item.note})),
    equipment.service,
    syncContractorEstimate, hasSupplierPayment,
  );
  bus.on("app_settings.project_name_template.updated", async () => projects.service.refreshProjectNames());
  const authorizeFinanceProject = async (auth: AuthContext, projectId: string) => {
    if (!await projects.service.getProject(projectId)) throw NotFound("project", projectId);
    // Transactions are addressed by their own ID, so the site rule is applied here as well.
    if ((await projects.service.hiddenSiteProjectIds(projectViewer(auth.userId, auth.permissions), projectId)).length) throw NotFound("project", projectId);
    if (!auth.permissions.includes("finance.view") && (await projects.service.siteConvertedProjectIds([projectId])).length) throw Forbidden("site project finance requires finance.view");
    if (auth.permissions.some(p => p === "finance.view" || p === "finance.manage" || p === "projects.manage") || auth.operationsShowAllProjects) return;
    const assignments = await projects.service.listAssignments(projectId);
    if (!assignments.some(a => a.userId === auth.userId && (a.status === "added" || a.status === "accepted"))) throw Forbidden("Нет доступа к финансам этого проекта");
  };
  const validateSupplier = async (input: import("@sever/contracts").Finance.CreateTransactionInput) => {
    if (input.contractorId) {
      const items = (await projects.service.listContractorItems(input.projectId!)).filter(item => item.contractorId === input.contractorId);
      if (!items.length) throw BadRequest("подрядчик не имеет позиций в проекте");
      if (input.kind === "expense" && items.every(item => item.sitePlanningOnly)) throw BadRequest("Заказ подрядчика с сайта пока только в плане. Сначала подтвердите бронирование.");
    }
  };
  const excludedSiteFinanceProjects = (auth: AuthContext) => auth.permissions.includes("finance.view") ? Promise.resolve([]) : projects.service.siteConvertedProjectIds();
  // Scoped current obligations for historical payroll/supplier attribution; no private contact metadata.
  async function historicalPayees(projectId:string,labels=true,excludeTransactionId?:string):Promise<import("@sever/contracts").Finance.BackdatedPayeesDTO>{
    const project=await projects.service.getProject(projectId);
    if(!project||!project.financeTracked||project.status==="cancelled")throw BadRequest("Project does not have tracked financial obligations");
    const [assignments,roles,items,transactions]=await Promise.all([projects.service.listAssignments(projectId),projects.service.listProjectRoles(projectId),projects.service.listContractorItems(projectId),finance.service.listTransactions({projectId,includeVoided:true})]);
    const round=(v:number)=>Math.max(0,Math.round(v*100)/100);
    const staff=await Promise.all(assignments.filter(a=>a.status==="added"||a.status==="accepted").map(async a=>{
      const ledger=transactions.filter(t=>t.assignmentId===a.id&&t.kind==="expense");
      const paid=ledger.length?ledger.filter(t=>!t.voidedAt&&t.id!==excludeTransactionId).reduce((sum,t)=>sum+t.amountEUR,0):a.paidEUR;
      const person=labels?await people.service.getById(a.userId):null;
      return {id:a.id,label:[person?.displayName??a.userId,roles.find(r=>r.id===a.roleId)?.title??a.roleNote].filter(Boolean).join(" · "),remainingEUR:round((a.rateEUR??0)-paid)};
    }));
    const payable=items.filter(i=>!i.sitePlanningOnly);
    const contractorNames=labels?await equipment.service.listContractors():[];
    const days=project.rentalDays??projectRentalDays(project.startsAt,project.endsAt);
    const suppliers=[...new Set(payable.map(item=>item.contractorId))].map(id=>{
      const ledger=transactions.filter(t=>t.contractorId===id&&t.kind==="expense");
      const due=payable.filter(item=>item.contractorId===id).reduce((sum,item)=>sum+(ledger.length||!item.paidAt?item.costEUR*item.qty*(item.pricingMode==="per_day"?days:1):0),0);
      const paid=ledger.filter(t=>!t.voidedAt&&t.id!==excludeTransactionId).reduce((sum,t)=>sum+t.amountEUR,0);
      return {id,label:contractorNames.find(c=>c.id===id)?.name??id,remainingEUR:round(due-paid)};
    });
    return {assignments:staff.filter(a=>a.remainingEUR>0),contractors:suppliers.filter(a=>a.remainingEUR>0)};
  }
  const finance = createFinanceModule(pool, bus, async (input) => {
    if (input.projectId && !await projects.service.getProject(input.projectId)) throw NotFound("project", input.projectId);
    if (input.unitId && !await equipment.service.getUnit(input.unitId)) throw NotFound("unit", input.unitId);
    if (input.assignmentId && !(await projects.service.listAssignments(input.projectId!)).some(a => a.id === input.assignmentId)) throw BadRequest("назначение не принадлежит проекту");
    await validateSupplier(input);
  }, authorizeFinanceProject, async (projectId, transactions, hiddenRefs) => {
    const project = await projects.service.getProject(projectId);
    if(!project || !hiddenRefs.length) throw BadRequest("No hidden underlying obligations");
    const [roles,assignments,contractorItems] = await Promise.all([projects.service.listProjectRoles(projectId),projects.service.listAssignments(projectId),projects.service.listContractorItems(projectId)]);
    const active=assignments.filter(a=>a.status==="added" || a.status==="accepted");
    const settled=(a: typeof active[number]) => {
      const ledger=transactions.filter(t=>t.assignmentId===a.id&&t.kind==="expense");
      return (ledger.length?ledger.filter(t=>!t.voidedAt).reduce((s,t)=>s+t.amountEUR,0):a.paidEUR)+0.005>=(a.rateEUR??0);
    };
    const days=project.rentalDays ?? projectRentalDays(project.startsAt,project.endsAt);
    for(const ref of hiddenRefs){
      if(ref.source==="labor"){
        const role=roles.find(r=>r.id===ref.source_ref_id);
        const workers=active.filter(a=>role ? a.roleId===role.id : a.id===ref.source_ref_id);
        if(!workers.length || (role && workers.length<role.requiredCount) || workers.some(a=>!settled(a))) throw BadRequest("Hidden crew costs are not settled");
      } else {
        const item=contractorItems.find(c=>c.id===ref.source_ref_id);
        if(!item) throw BadRequest("Underlying contractor row no longer exists");
        const ledger=transactions.filter(t=>t.contractorId===item.contractorId&&t.kind==="expense");
        const owed=contractorItems.filter(c=>c.contractorId===item.contractorId).reduce((s,c)=>s+(ledger.length||!c.paidAt?c.costEUR*c.qty*(c.pricingMode==="per_day"?days:1):0),0);
        if(ledger.filter(t=>!t.voidedAt).reduce((s,t)=>s+t.amountEUR,0)+0.005<owed) throw BadRequest("Hidden contractor costs are not settled");
      }
    }
  }, validateSupplier, excludedSiteFinanceProjects, async auth => {
    const [hidden, financeOnly] = await Promise.all([projects.service.hiddenSiteProjectIds(projectViewer(auth.userId, auth.permissions)), excludedSiteFinanceProjects(auth)]);
    return [...new Set([...hidden,...financeOnly])];
  },async(input,amountEUR,excludeTransactionId)=>{
    const payees=await historicalPayees(input.projectId!,false,excludeTransactionId);
    const payee=(input.assignmentId?payees.assignments:payees.contractors).find(p=>p.id===(input.assignmentId??input.contractorId));
    if(!payee||amountEUR>payee.remainingEUR+0.005)throw BadRequest("Historical payout exceeds the verified outstanding linked obligation");
  });
  bus.on("reservation.deleted", async (event) => {
    await finance.service.removeProjectEstimateLinesBySourceRef(event.reservationId);
  });
  bus.on("reservation.updated", async (event) => {
    // A source-linked automatic estimate line contains a snapshot of quantity
    // and amount. Drop that snapshot so billing regenerates it from the new reservation.
    await finance.service.removeProjectEstimateLinesBySourceRef(event.reservationId);
  });
  for (const type of ["project.role.updated", "project.assigned", "project.unassigned", "project.invite.responded"] as const) {
    bus.on(type, async (event) => {
      await finance.service.removeVisibleProjectEstimateLinesBySource(event.projectId, "labor");
    });
  }
  bus.on("project.duplicated", async (event) => {
    await finance.service.copyProjectEstimateLines(event.sourceProjectId, event.projectId, event.sourceRefMap);
  });
  const plans = createPlansModule(pool, async (projectId, userId) =>
    !!(await projects.service.getAvailabilityProjectContext(projectId, userId))?.assigned, () => equipment.service.listModels(),
    async id => (await projects.service.getProject(id))?.venueId ?? null, async id => !!await venues.service.get(id),
    {
      project: (id,userId) => projects.service.getProjectReadOnly(id,userId),
      capacity: models => equipment.service.planningCapacity(models),
      availability: (...args) => projects.service.catalogAvailability(...args),
    });
  bus.on("project.duplicated", async (event) => {
    await plans.service.copyCurrentPlan(event.sourceProjectId, event.projectId);
  });
  const notifications = createNotificationsModule(pool);
  const catalog = createCatalogModule(pool);
  const supplies = createSuppliesModule(
    pool,
    async (itemId) => !!await catalog.service.getItem(itemId),
    async (warehouseId) => (await equipment.service.listWarehouses()).some(warehouse => warehouse.id === warehouseId),
  );
  const operations = createOperationsModule(pool, equipment.service, projects.service, venues.service, appSettings.service);
  const audit = createAuditModule(pool);
  const transport = createTransportModule(pool);
  const siteIntegration = createSiteIntegrationModule(pool, {
    conversion: {
      lockWrites: (...args) => projects.service.siteConversion.lockWrites(...args),
      targets: async (sql, draft, lock) => {
        const own = await siteOwnTargets(sql, draft.equipment.filter(row => row.targetKind === "own_model").map(row => row.targetId), lock);
        const external = await siteContractorTargets(sql, draft.equipment.filter(row => row.targetKind === "contractor_catalog").map(row => row.targetId), lock);
        const existingIds = await siteContractorIds(sql, external.flatMap(row => row.contractorId ? [row.contractorId] : []), lock);
        return [...own, ...external.filter(row => row.contractorId && existingIds.includes(row.contractorId))];
      },
      prepare: (...args) => projects.service.siteConversion.prepare(...args),
      save: (...args) => projects.service.siteConversion.save(...args),
      financeEmpty: siteEstimateIsEmpty,
      writeEstimate: writeSiteEstimate,
    },
    importDraft: input => projects.service.importSiteDraft(input),
    targetsAvailable: async targets => {
      const contractorItems = await contractors.service.listEquipment(); // archived items excluded
      const found = await Promise.all(targets.map(async target => {
        if (target.targetKind === "contractor_catalog") return contractorItems.some(item => item.id === target.targetId && item.contractorId === target.contractorId);
        const model = await equipment.service.getModel(target.targetId);
        return !!model && !model.archivedAt;
      }));
      return found.every(Boolean);
    },
    findProjectId: importId => projects.service.findProjectIdBySiteImport(importId),
    requestedEquipment: projectId => projects.service.listRequestedEquipment(projectId),
    readProject: (projectId, userId) => projects.service.getProjectReadOnly(projectId, userId),
    targetName: async target => {
      if (target.targetKind === "own_model") return { name: (await equipment.service.getModel(target.targetId))?.name ?? null, contractorName: null };
      const [items, suppliers] = await Promise.all([contractors.service.listEquipment(), equipment.service.listContractors()]);
      return {
        name: items.find(item => item.id === target.targetId)?.name ?? null,
        contractorName: suppliers.find(supplier => supplier.id === target.contractorId)?.name ?? null,
      };
    },
  });
  // A site draft is an unreviewed request, so nobody is notified about it until
  // a manager moves it out of draft.
  const isSiteDraft = (project: Projects.ProjectDTO) => project.status === "draft" && !!project.sourceImportId;

  setTelegramMessageLogger(async (message) => {
    await people.service.logTelegramDialogMessage(message);
  });

  const billing = createBillingService({
    equipment: equipment.service,
    projects: projects.service,
    finance: finance.service,
    people: people.service,
    venues: venues.service,
  });
  const apexDeps: ApexDeps = {
    equipment: equipment.service,
    projects: { ...projects.service, contractorDebts: () => billing.contractorDebts() },
    finance: {
      ...finance.service,
      outstandingDebts: () => billing.outstandingClientDebts(),
      projectFinance: async (projectId) => {
        const invoice = await billing.projectInvoice(projectId);
        return { projectId, revenueEUR: invoice.invoiceEUR, prepaidEUR: invoice.paidEUR, costEUR: invoice.costEUR, debtEUR: invoice.dueEUR };
      },
    },
    people: people.service,
    venues: venues.service,
  };
  const apex = createApexService(apexDeps);
  const apexFor = (viewer: Projects.ProjectViewer, canSeeSiteFinance: boolean) => {
    const visible = forSiteViewer(viewer, apexDeps);
    if (canSeeSiteFinance) return createApexService({ ...apexDeps, ...visible });
    const excluded = projects.service.siteConvertedProjectIds();
    excluded.catch(() => undefined);
    return createApexService({ ...apexDeps, ...visible,
      projects: { ...visible.projects, contractorDebts: async () => billing.contractorDebts(await excluded) },
      finance: { ...apexDeps.finance,
        projectFinance: async id => { if ((await excluded).includes(id)) throw Forbidden("site project finance requires finance.view"); return apexDeps.finance.projectFinance(id); },
        outstandingDebts: async () => { const [rows, ids] = await Promise.all([apexDeps.finance.outstandingDebts(), excluded]); return rows.filter(row => !ids.includes(row.projectId)); },
        listTransactionsPage: async filter => apexDeps.finance.listTransactionsPage({...filter, excludedProjectIds: await excluded}),
      }
    });
  };
  // Keep legacy aggregate endpoints on the same economics as billing and Apex.
  finance.service.outstandingDebts = () => billing.outstandingClientDebts();
  finance.service.projectFinance = async (projectId) => {
    const invoice = await billing.projectInvoice(projectId);
    return { projectId, revenueEUR: invoice.invoiceEUR, prepaidEUR: invoice.paidEUR, costEUR: invoice.costEUR, debtEUR: invoice.dueEUR };
  };
  // Re-read the current facts on each event, serializing overlapping reconciliation
  // of the same project. A conditional status update protects manual cancellation.
  const settlementQueue = new Map<string, Promise<void>>();
  const completeProjectWhenSettled = (projectId: string, actorId: string | null = null, silent = false, allowCompleted = false): Promise<void> => {
    const before = settlementQueue.get(projectId) ?? Promise.resolve();
    const current = before.catch(() => undefined).then(async () => {
      const project = await projects.service.getProject(projectId);
      if (!project?.warehouseTurnoverCompletedAt ||
          (project.status !== "awaiting_payment" && project.status !== "awaiting_payouts" && !(allowCompleted && project.status === "completed"))) return;
      const [contractorOrders, contractorItems] = await Promise.all([
        projects.service.listContractorOrders(projectId), projects.service.listContractorItems(projectId),
      ]);
      // Closing our own stock does not imply the supplier's equipment was returned.
      const returnsClosed = contractorOrders.every(order => !!order.returnCompletedAt) &&
        contractorItems.every(item => item.kind !== "equipment" || !item.receivedAt || !!item.returnedAt);
      let target: "awaiting_payment" | "awaiting_payouts" | "completed" = "awaiting_payment";
      if (returnsClosed) {
        if (!project.financeTracked) target = "completed";
        else {
          const [invoice, assignments, transactions, costLines] = await Promise.all([
            billing.projectInvoice(projectId), projects.service.listAssignments(projectId),
            finance.service.listTransactions({ projectId, includeVoided: true }), finance.service.listProjectEstimateLines(projectId),
          ]);
          const active = assignments.filter(a => a.status === "added" || a.status === "accepted");
          const payrollSettled = active.every(a => {
            const ledger = transactions.filter(tx => tx.assignmentId === a.id && tx.kind === "expense");
            const paid = ledger.length ? ledger.filter(tx => !tx.voidedAt).reduce((sum, tx) => sum + tx.amountEUR, 0) : a.paidEUR;
            return paid + 0.005 >= (a.rateEUR ?? 0);
          });
          // Same ledger/legacy precedence and rental-day arithmetic as contractor debts.
          const days = project.rentalDays ?? projectRentalDays(project.startsAt, project.endsAt);
          const contractorSettled = [...new Set(contractorItems.map(item => item.contractorId))].every(contractorId => {
            const items = contractorItems.filter(item => item.contractorId === contractorId && !item.sitePlanningOnly);
            const ledger = transactions.filter(tx => tx.contractorId === contractorId && tx.kind === "expense");
            const owed = items.reduce((sum, item) => sum + (ledger.length || !item.paidAt ? item.costEUR * item.qty * (item.pricingMode === "per_day" ? days : 1) : 0), 0);
            const paid = ledger.filter(tx => !tx.voidedAt).reduce((sum, tx) => sum + tx.amountEUR, 0);
            return paid + 0.005 >= owed;
          });
          const manualSettled=costLines.every(l=>!l.manualCost || !["pending","partial"].includes(l.manualCost.status));
          if (invoice.dueEUR <= 0.005) target = payrollSettled && contractorSettled && manualSettled ? "completed" : "awaiting_payouts";
        }
      }
      if (target !== project.status) await projects.service.setSettlementStatus(projectId, project.status, target, actorId, silent);
    });
    settlementQueue.set(projectId, current);
    return current.finally(() => { if (settlementQueue.get(projectId) === current) settlementQueue.delete(projectId); });
  };
  const syncProjectPayment = async (event: { projectId: string | null; assignmentId: string | null; contractorId: string | null }) => {
    if (!event.projectId) return;
    const transactions = await finance.service.listTransactions({ projectId: event.projectId });
    if (event.assignmentId) {
      const paidEUR = Math.round(transactions
        .filter(transaction => transaction.assignmentId === event.assignmentId && transaction.kind === "expense")
        .reduce((sum, transaction) => sum + transaction.amountEUR, 0) * 100) / 100;
      await projects.service.updateAssignment(event.assignmentId, { paidEUR });
    }
    if (event.contractorId) {
      const project = await projects.service.getProject(event.projectId);
      const items = (await projects.service.listContractorItems(event.projectId)).filter(item => item.contractorId === event.contractorId && !item.sitePlanningOnly);
      const days = project?.rentalDays ?? projectRentalDays(project?.startsAt ?? null, project?.endsAt ?? null);
      const dueEUR = items.reduce((sum, item) => sum + item.costEUR * item.qty * (item.pricingMode === "per_day" ? days : 1), 0);
      const paidEUR = transactions
        .filter(transaction => transaction.contractorId === event.contractorId && transaction.kind === "expense")
        .reduce((sum, transaction) => sum + transaction.amountEUR, 0);
      await projects.service.setContractorItemsPaid(event.projectId, event.contractorId, dueEUR <= 0.005 || paidEUR + 0.005 >= dueEUR);
    }
  };
  bus.on("project.warehouse_turnover.completed", event => completeProjectWhenSettled(event.projectId, event.actorId));
  bus.on("project.assignment.payment.updated", event => completeProjectWhenSettled(event.projectId));
  bus.on("project.contractor_items.changed", event => completeProjectWhenSettled(event.projectId));
  bus.on("project.settlement_terms.changed", event => completeProjectWhenSettled(event.projectId));
  bus.on("finance.project_estimate.changed", async event => {
    // Historical closed rows are exempt; actively adding a new unresolved manual cost
    // to an already closed project only then reopens its financial settlement.
    const needsManual=(await finance.service.listProjectEstimateLines(event.projectId))
      .some(l=>l.manualCost && ["pending","partial"].includes(l.manualCost.status));
    await completeProjectWhenSettled(event.projectId,null,false,needsManual);
  });
  bus.on("finance.manual_cost.changed", event => completeProjectWhenSettled(event.projectId,null,false,true));
  for (const type of ["project.role.updated", "project.assigned", "project.unassigned", "project.invite.responded"] as const) {
    bus.on(type, event => completeProjectWhenSettled(event.projectId));
  }
  const reconcileProjectTransaction = async (event: { projectId: string | null; assignmentId: string | null; contractorId: string | null }) => {
    await syncProjectPayment(event);
    if (event.projectId) await completeProjectWhenSettled(event.projectId);
  };
  bus.on("finance.transaction.created", reconcileProjectTransaction);
  bus.on("finance.transaction.changed", async event => {
    await syncProjectPayment(event);
    if (event.projectId) await completeProjectWhenSettled(event.projectId, null, false, true);
  });

  // ── Notifications: react to domain events, deliver in-app + Telegram ──
  // This is the canonical cross-module reaction, wired here (never inside a
  // module). In-app always; Telegram only when a bot token is configured.
  async function notify(userId: string, n: Omit<Notifications.CreateNotificationInput, "userId">) {
    // Respect the recipient's per-kind preference (defaults to on).
    if (!(await notifications.service.isEnabled(userId, n.kind))) return;
    await notifications.service.create({ userId, ...n });
    const user = await people.service.getById(userId);
    await sendTelegramMessage(user?.telegramId ?? null, `<b>${escapeHtml(n.title)}</b>\n${escapeHtml(n.body)}`);
  }

  const publicName = (user: { nickname?: string | null; displayName?: string | null } | null | undefined, fallback = "Человек") =>
    user?.nickname?.trim() || user?.displayName?.trim() || fallback;
  const escapeHtml = (value: string | null | undefined) =>
    (value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const acceptedApplicationCopy: Record<People.CrewApplicationLanguage, {
    title: string;
    created: string;
  }> = {
    ru: {
      title: "Анкета SEVER Crew принята",
      created: "Аккаунт создан, Telegram уже привязан.",
    },
    sr: {
      title: "SEVER Crew prijava je prihvaćena",
      created: "Nalog je kreiran, Telegram je već povezan.",
    },
    en: {
      title: "SEVER Crew application accepted",
      created: "Your account has been created and Telegram is already linked.",
    },
  };

  const fmtActor = async (actorId?: string | null) => {
    if (!actorId) return "Система";
    const actor = await people.service.getById(actorId);
    return actor?.isSystem ? "Система" : publicName(actor, "Неизвестно");
  };

  const equipmentWarehouseNames = async (warehouseIds: Array<string | null>) => {
    const warehouses = await equipment.service.listWarehouses();
    const names = [...new Set(warehouseIds.map((id) => warehouses.find((warehouse) => warehouse.id === id)?.name).filter((name): name is string => Boolean(name)))];
    return names.length > 0 ? names.join(", ") : "Склад не указан";
  };
  const equipmentNumbers = async (unitIds: string[]) => {
    const units = await Promise.all(unitIds.map((id) => equipment.service.getUnit(id)));
    return units.map((unit, index) => unit?.assetTag ?? unitIds[index]!).join(", ");
  };

  const stageLabel: Record<string, string> = {
    prep: "Подготовка",
    pickup: "Забор",
    delivery: "Доставка",
    mount: "Монтаж",
    show: "Событие",
    dismantle: "Демонтаж",
    return: "Возврат",
  };
  const projectStatusLabel: Record<string, string> = {
    draft: "Черновик",
    confirmed: "Подтверждён",
    in_progress: "В работе",
    awaiting_payment: "Ждёт оплаты",
    awaiting_payouts: "Ожидает выплат",
    completed: "Завершён",
    cancelled: "Отменён",
  };

  async function advancedMessage(event: DomainEvent): Promise<{ title: string; body: string; link?: string | null; kind?: Notifications.NotificationKind } | null> {
    switch (event.type) {
      case "project.assigned": {
        const [project, user] = await Promise.all([projects.service.getProject(event.projectId), people.service.getById(event.userId)]);
        return { title: "Назначение на проект", body: `${publicName(user)} · ${project?.name ?? event.projectId}`, link: `/projects/${event.projectId}` };
      }
      case "project.unassigned": {
        if (event.removalScope === "none") return null;
        const [project, user] = await Promise.all([projects.service.getProject(event.projectId), people.service.getById(event.userId)]);
        return event.removalScope === "role"
          ? { title: "Сняли с должности на проекте", body: `${publicName(user)} · ${event.roleNote ?? "Роль не указана"} · ${project?.name ?? event.projectId}`, link: `/projects/${event.projectId}` }
          : {
              title: event.hasPendingInvites ? "Сняли с подтверждённого участия в проекте" : "Сняли с проекта",
              body: `${publicName(user)} · ${project?.name ?? event.projectId}${event.hasPendingInvites ? " · Остальные приглашения остаются в силе" : ""}`,
              link: `/projects/${event.projectId}`,
            };
      }
      case "project.invited": {
        const [project, user] = await Promise.all([projects.service.getProject(event.projectId), people.service.getById(event.userId)]);
        return { title: "Приглашение в проект", body: `${publicName(user)} · ${project?.name ?? event.projectId}`, link: `/projects/${event.projectId}` };
      }
      case "project.invite.responded": {
        const [project, user] = await Promise.all([projects.service.getProject(event.projectId), people.service.getById(event.userId)]);
        return { title: event.accepted ? "Приглашение принято" : "Приглашение отклонено", body: `${publicName(user)} · ${project?.name ?? event.projectId}`, link: `/projects/${event.projectId}` };
      }
      case "project.ping.created": {
        const [project, user, pings] = await Promise.all([
          projects.service.getProject(event.projectId),
          people.service.getById(event.userId),
          projects.service.listPings(event.projectId),
        ]);
        const ping = pings.find((item) => item.id === event.pingId);
        return {
          title: "Пинг отправлен",
          body: `${ping?.title ?? "Пинг"} · ${project?.name ?? event.projectId}\nКому: ${publicName(user)}`,
          link: `/projects/${event.projectId}`,
        };
      }
      case "project.ping.confirmed": {
        const [project, user] = await Promise.all([projects.service.getProject(event.projectId), people.service.getById(event.userId)]);
        return { title: "Участие по пингу подтверждено", body: `${publicName(user)} · ${project?.name ?? event.projectId}`, link: `/projects/${event.projectId}` };
      }
      case "project.ping.declined": {
        const [project, user] = await Promise.all([projects.service.getProject(event.projectId), people.service.getById(event.userId)]);
        const changedMind = event.previousStatus === "confirmed";
        return {
          title: changedMind ? "Отказ после подтверждения участия" : "Отказ по пингу",
          body: `${publicName(user)} · ${project?.name ?? event.projectId}`,
          link: `/projects/${event.projectId}`,
          kind: "problem",
        };
      }
      case "project.invite.cancelled": {
        const [project, user] = await Promise.all([projects.service.getProject(event.projectId), people.service.getById(event.userId)]);
        return { title: "Приглашение отменено", body: `${publicName(user)} · ${project?.name ?? event.projectId}${event.reason === "project_cancelled" ? " · Отмена мероприятия" : ""}`, link: `/projects/${event.projectId}` };
      }
      case "project.operation_stage.changed": {
        const project = await projects.service.getProject(event.projectId);
        return {
          title: "Этап проекта",
          body: `${project?.name ?? event.projectId} · ${event.fromStage ? `${stageLabel[event.fromStage]} → ` : ""}${stageLabel[event.toStage]} · ${await fmtActor(event.actorId)}`,
          link: `/operations/projects/${event.projectId}`,
        };
      }
      case "people.application.submitted":
        return null;
      case "equipment.units.issued": {
        const [project, warehouseNames, numbers] = await Promise.all([
          projects.service.getProject(event.projectId),
          equipmentWarehouseNames(event.warehouseIds),
          equipmentNumbers(event.unitIds),
        ]);
        return { title: `Выдача оборудования - ${warehouseNames}`, body: `${event.count} ед. · ${project?.name ?? event.projectId} · ${await fmtActor(event.actorId)}\nНомера: ${numbers}`, link: `/projects/${event.projectId}` };
      }
      case "equipment.unit.returned": {
        const [project, unit, warehouseNames] = await Promise.all([
          projects.service.getProject(event.projectId),
          equipment.service.getUnit(event.unitId),
          equipmentWarehouseNames([event.warehouseId]),
        ]);
        const action = event.complete ? "Возврат оборудования" : "Возврат с некомплектом";
        return { title: `${action} - ${warehouseNames}`, body: `${unit?.assetTag ?? event.unitId} · ${project?.name ?? event.projectId} · ${await fmtActor(event.actorId)}`, link: `/projects/${event.projectId}` };
      }
      case "equipment.return.incomplete": {
        const [project, warehouseNames, numbers] = await Promise.all([
          projects.service.getProject(event.projectId),
          equipmentWarehouseNames([event.warehouseId]),
          equipmentNumbers(event.missingUnitIds),
        ]);
        return { title: `Некомплект - ${warehouseNames}`, body: `${event.missingUnitIds.length} ед. · ${project?.name ?? event.projectId}\nНомера: ${numbers}`, link: `/projects/${event.projectId}` };
      }
      case "equipment.unit.transferred": {
        const [unit, warehouses] = await Promise.all([equipment.service.getUnit(event.unitId), equipment.service.listWarehouses()]);
        const wh = (id: string | null) => warehouses.find((w) => w.id === id)?.name ?? "—";
        return { title: `Перемещение между складами - ${wh(event.fromWarehouseId)} → ${wh(event.toWarehouseId)}`, body: `${unit?.assetTag ?? event.unitId} · ${wh(event.fromWarehouseId)} → ${wh(event.toWarehouseId)} · ${await fmtActor(event.actorId)}`, link: `/warehouse/units/${event.unitId}` };
      }
      case "people.user.created": {
        const user = await people.service.getById(event.userId);
        if (user?.isSystem) return null;
        return { title: "Новый пользователь", body: publicName(user, event.userId), link: "/settings" };
      }
      default:
        return null;
    }
  }

  bus.onAny(async (event) => {
    const msg = await advancedMessage(event);
    if (!msg) return;
    const recipients = await people.service.listWithPermission("notifications.advanced");
    const projectId = "projectId" in event && typeof event.projectId === "string" ? event.projectId : null;
    const projectAssignments = projectId
      ? await projects.service.listAssignments(projectId)
      : [];
    const activeProjectUserIds = new Set(projectAssignments
      .filter((assignment) => assignment.status === "added" || assignment.status === "accepted")
      .map((assignment) => assignment.userId));
    for (const user of recipients) {
      // A departing staff member who also subscribes to advanced notifications
      // has already received the personal notice, so don't send a second copy.
      if (event.type === "project.unassigned" && event.userId === user.id && await notifications.service.isEnabled(user.id, "info")) continue;
      if (projectId) {
        const permissions = await people.service.permissionsForUser(user.id);
        const eventPermission = event.type === "project.operation_stage.changed" ? "notifications.project.stage"
          : event.type === "equipment.units.issued" ? "notifications.equipment.issued"
          : event.type === "equipment.return.incomplete" ? "notifications.equipment.incomplete"
          : null;
        if (eventPermission && !permissions.includes(eventPermission)) continue;
        const seesAllProjects = permissions.includes("projects.manage") || permissions.includes("projects.reservation.manage");
        const seesOwnProject = (permissions.includes("projects.view") || permissions.includes("operations.view")) && activeProjectUserIds.has(user.id);
        if (!seesAllProjects && !seesOwnProject) continue;
      }
      if (!(await notifications.service.isAdvancedEnabled(user.id, event.type as Notifications.AdvancedNotificationEvent))) continue;
      await notifications.service.create({ userId: user.id, kind: msg.kind ?? "info", title: msg.title, body: msg.body, link: msg.link ?? null });
      await sendTelegramMessage(user.telegramId, `<b>${escapeHtml(msg.title)}</b>\n${escapeHtml(msg.body)}`);
    }
  });

  bus.on("project.assigned", async (e) => {
    const project = await projects.service.getProject(e.projectId);
    if (!project) return;
    await notify(e.userId, {
      kind: "assigned",
      title: "Вас назначили на проект",
      body: project.name,
      link: `/projects/${e.projectId}`,
    });
  });

  bus.on("project.unassigned", async (e) => {
    if (e.removalScope === "none") return;
    const project = await projects.service.getProject(e.projectId);
    if (!project) return;
    await notify(e.userId, {
      kind: "info",
      sourceKey: `unassignment:${e.assignmentId}`,
      title: e.removalScope === "role"
        ? "Вас сняли с должности на проекте"
        : e.hasPendingInvites ? "Вас сняли с подтверждённого участия в проекте" : "Вас сняли с проекта",
      body: e.removalScope === "role"
        ? `${e.roleNote ?? "Роль не указана"} · ${project.name}`
        : `${project.name}${e.hasPendingInvites ? " · Остальные приглашения остаются в силе" : ""}`,
      link: `/projects/${e.projectId}`,
    });
  });

  bus.on("project.status.changed", async (e) => {
    const [project, assignments] = await Promise.all([
      projects.service.getProject(e.projectId),
      projects.service.listAssignments(e.projectId),
    ]);
    if (!project) return;
    const activeUserIds = [...new Set(assignments
      .filter((assignment) => assignment.status === "added" || assignment.status === "accepted" || (project.status === "cancelled" && assignment.cancellationReason === "project_cancelled"))
      .map((assignment) => assignment.userId)
      .filter((userId) => userId !== e.actorId))];
    const leadership = await Promise.all(activeUserIds.map(async (userId) => ({
      userId,
      permissions: await people.service.permissionsForUser(userId),
    })));
    for (const recipient of leadership) {
      if (!recipient.permissions.includes("projects.manage") && !recipient.permissions.includes("projects.timing.manage")) continue;
      await notify(recipient.userId, {
        kind: e.toStatus === "cancelled" ? "problem" : "info",
        title: "Статус проекта изменён",
        body: `«${project.name}»: ${projectStatusLabel[e.fromStatus]} → ${projectStatusLabel[e.toStatus]}`,
        link: `/projects/${e.projectId}`,
      });
    }
  });

  bus.on("project.status.personnel_announcement", async (e) => {
    const [project, assignments] = await Promise.all([
      projects.service.getProject(e.projectId),
      projects.service.listAssignments(e.projectId),
    ]);
    if (!project) return;
    const recipientIds = [...new Set(assignments
      .filter((assignment) => assignment.status === "added" || assignment.status === "accepted" || (project.status === "cancelled" && assignment.cancellationReason === "project_cancelled"))
      .map((assignment) => assignment.userId)
      .filter((userId) => userId !== e.actorId))];
    for (const userId of recipientIds) {
      await notify(userId, {
        kind: e.status === "cancelled" ? "problem" : "info",
        title: e.status === "cancelled" ? "Проект отменён" : "Статус проекта",
        body: `«${project.name}»: ${projectStatusLabel[e.status]}`,
        link: `/projects/${e.projectId}`,
      });
    }
  });

  // ── Invitations: deliver an accept/decline message to the invited person ──
  async function deliverInvitation(e: { projectId: string; userId: string; assignmentId: string }, refresh = false) {
    const [project, user, assignment, roles, dateTimeSettings] = await Promise.all([
      projects.service.getProject(e.projectId),
      people.service.getById(e.userId),
      projects.service.getAssignment(e.assignmentId),
      projects.service.listProjectRoles(e.projectId),
      appSettings.service.getDateTimeSettings(),
    ]);
    if (!project || !assignment || project.status === "cancelled" || assignment.status !== "invited") return;
    if (!(await notifications.service.isEnabled(e.userId, "assigned"))) return;
    const role = roles.find((item) => item.id === assignment.roleId);
    const venue = project.venueId ? await venues.service.get(project.venueId) : null;
    const engagementStartsAt = role?.effectiveStartsAt ?? project.startsAt;
    const engagementEndsAt = role?.effectiveEndsAt ?? project.endsAt;
    const displayDateTime = (value: string | null) => value ? formatDateTimeValue(value, dateTimeSettings, "ru-RU") : "дата не указана";
    // In-app record so it shows in their inbox too.
    const invitation = {
      sourceKey: `invite:${e.assignmentId}`,
      userId: e.userId,
      kind: "assigned" as const,
      title: "Приглашение на проект",
      body: `${project.name} · ${assignment.roleNote ?? "роль не указана"} · ${displayDateTime(engagementStartsAt)} — ${displayDateTime(engagementEndsAt)}${assignment.dressCodeEnabled ? ` · Дресс-код: ${[project.dressCodeLabel, project.dressCodeUniform ? "форма SEVER" : null].filter(Boolean).join(" · ") || "не указан"}` : ""}`,
      link: `/projects/${e.projectId}`,
    };
    const legacy = refresh ? (await notifications.service.listForUser(e.userId, { limit: 100 })).filter(item => !item.sourceKey && item.title === invitation.title && item.link === invitation.link && item.body.startsWith(`${project.name} · ${assignment.roleNote ?? "роль не указана"} · `)) : [];
    if (legacy.length === 1) await notifications.service.update(legacy[0]!.id, invitation);
    else await notifications.service.create(invitation);
    const rate = assignment.rateEUR != null ? `${assignment.rateEUR} €` : "по договорённости";
    const lines = [
      `<b>Приглашение на проект</b>`,
      `«${project.name}»`,
      `🎚 Роль: ${assignment.roleNote ?? "—"}`,
      ...(role?.comment ? [`💬 Комментарий: ${escapeHtml(role.comment)}`] : []),
      `🕒 Занятость: ${displayDateTime(engagementStartsAt)} — ${displayDateTime(engagementEndsAt)}`,
      `📍 Локация: ${venue ? `${venue.name}${venue.address ? ` · ${venue.address}` : ""}` : "—"}`,
      ...(assignment.dressCodeEnabled && (project.dressCodeLabel || project.dressCodeUniform) ? [`👔 Дресс-код: ${[project.dressCodeLabel, project.dressCodeUniform ? "форма SEVER" : null].filter(Boolean).join(" · ")}`] : []),
      `💶 Ставка: ${rate}`,
    ];
    const keyboard = { inlineKeyboard: [[
      { text: "✅ Принять", callbackData: `inv:accept:${e.assignmentId}` },
      { text: "❌ Отклонить", callbackData: `inv:decline:${e.assignmentId}` },
    ]] };
    const edited = refresh && await editTelegramMessage(assignment.telegramChatId, assignment.telegramMessageId, lines.join("\n"), keyboard);
    if (!edited) {
      const sent = await sendTelegramMessage(user?.telegramId ?? null, lines.join("\n"), keyboard);
      if (sent) await projects.service.recordAssignmentTelegramMessage(e.assignmentId, sent.chatId, sent.messageId);
    }
  }
  bus.on("project.invited", e => deliverInvitation(e));
  bus.on("project.role.updated", async e => {
    const assignments = await projects.service.listAssignments(e.projectId);
    for (const assignment of assignments) {
      if (assignment.roleId === e.roleId && assignment.status === "invited") {
        await deliverInvitation({ projectId: e.projectId, userId: assignment.userId, assignmentId: assignment.id }, true);
      }
    }
  });
  bus.on("project.dress_code.changed", async e => {
    const [project, assignments] = await Promise.all([projects.service.getProject(e.projectId), projects.service.listAssignments(e.projectId)]);
    if (!project || project.status === "cancelled") return;
    for (const assignment of assignments) {
      if (e.roleId ? assignment.roleId !== e.roleId : !assignment.dressCodeEnabled) continue;
      if (assignment.status === "invited") {
        await deliverInvitation({ projectId: e.projectId, userId: assignment.userId, assignmentId: assignment.id }, true);
      } else if (assignment.status === "accepted" || assignment.status === "added") {
        const dressCode = assignment.dressCodeEnabled
          ? [project.dressCodeLabel, project.dressCodeUniform ? "форма SEVER" : null].filter(Boolean).join(" · ") || "не указан"
          : "снят";
        await notify(assignment.userId, {
          kind: "assigned", title: "Дресс-код изменён",
          body: `«${project.name}»\n🎚 Роль: ${assignment.roleNote ?? "роль не указана"}\n👔 Дресс-код: ${dressCode}`,
          link: `/projects/${e.projectId}`,
        });
      }
    }
  });

  bus.on("project.invite.responded", async (e) => {
    const assignment = await projects.service.getAssignment(e.assignmentId);
    if (!assignment?.invitedByUserId) return;
    const [project, who] = await Promise.all([
      projects.service.getProject(e.projectId),
      people.service.getById(e.userId),
    ]);
    await notify(assignment.invitedByUserId, {
      kind: e.accepted ? "info" : "problem",
      title: e.accepted ? "Приглашение принято" : "Приглашение отклонено",
      body: `${publicName(who)} ${e.accepted ? "принял" : "отклонил"} участие в «${project?.name ?? ""}»`,
      link: `/projects/${e.projectId}`,
    });
  });

  bus.on("project.invite.cancelled", async (e) => {
    const [project, assignment] = await Promise.all([
      projects.service.getProject(e.projectId),
      projects.service.getAssignment(e.assignmentId),
    ]);
    const roleNote = assignment?.roleNote ?? e.roleNote;
    const role = roleNote ? `«${roleNote}»` : "эта роль";
    const body = e.reason === "project_cancelled"
      ? `Приглашение на проект «${project?.name ?? ""}» отменено. Причина: отмена мероприятия.`
      : e.reason === "already_assigned"
      ? `Вы уже участвуете в проекте «${project?.name ?? ""}» в другой роли. Это приглашение отменено.`
      : e.reason === "role_removed"
        ? `Роль ${role} в проекте «${project?.name ?? ""}» удалена. Это приглашение отменено.`
        : e.reason === "assignment_removed"
          ? `Приглашение на роль ${role} в проекте «${project?.name ?? ""}» отменено.`
          : `На роль ${role} в проекте «${project?.name ?? ""}» уже найдено нужное количество людей. Это приглашение отменено.`;
    const manuallyRemoved = e.reason === "assignment_removed" || e.reason === "role_removed";
    const deliverCancellation = manuallyRemoved && await notifications.service.isEnabled(e.userId, "assigned");
    let newCancellation = false;
    if (deliverCancellation) {
      // Keep one inbox entry for the invitation rather than leaving a live-
      // looking invite alongside a misleading removal notice.
      const cancellation = {
        sourceKey: `invite:${e.assignmentId}`,
        userId: e.userId,
        kind: "assigned" as const,
        title: "Приглашение отменено",
        body,
        link: `/projects/${e.projectId}`,
      };
      const inbox = await notifications.service.listForUser(e.userId, { limit: 100 });
      const legacy = inbox.filter(item => !item.sourceKey && item.title === "Приглашение на проект" && item.link === cancellation.link && item.body.startsWith(`${project?.name ?? ""} · ${roleNote ?? "роль не указана"} · `));
      if (!inbox.some(item => item.sourceKey === cancellation.sourceKey) && legacy.length === 1) {
        newCancellation = Boolean(await notifications.service.adoptOrRetitleLegacy(legacy[0]!.id, "Приглашение на проект", cancellation));
      } else {
        // Make replay of the same cancellation a no-op for the app inbox and
        // the fallback send, even after that notification has been read.
        newCancellation = Boolean(await notifications.service.createOrRetitle(cancellation));
      }
    }
    const edited = await editTelegramMessage(assignment?.telegramChatId ?? e.telegramChatId ?? null, assignment?.telegramMessageId ?? e.telegramMessageId ?? null, escapeHtml(body), { inlineKeyboard: [] });
    if (!edited && newCancellation) {
      const user = await people.service.getById(e.userId);
      await sendTelegramMessage(user?.telegramId ?? null, escapeHtml(body));
    }
  });

  bus.on("project.ping.created", async (e) => {
    const [project, user, pings, dateTimeSettings] = await Promise.all([
      projects.service.getProject(e.projectId),
      people.service.getById(e.userId),
      projects.service.listPings(e.projectId),
      appSettings.service.getDateTimeSettings(),
    ]);
    const ping = pings.find((item) => item.id === e.pingId);
    if (!project || !user || !ping) return;
    const extra = ping.message.trim() ? `\n${escapeHtml(ping.message.trim())}` : "";
    await sendTelegramMessage(
      user.telegramId,
      `<b>${escapeHtml(ping.title)}</b>\n«${escapeHtml(project.name)}»\n🗓 ${project.startsAt ? formatDateTimeValue(project.startsAt, dateTimeSettings, "ru-RU") : "дата не указана"} — ${project.endsAt ? formatDateTimeValue(project.endsAt, dateTimeSettings, "ru-RU") : "дата не указана"}${extra}`,
      {
        inlineKeyboard: [[
          { text: "✅ Буду", callbackData: `ping:yes:${ping.id}` },
          { text: "❌ Не буду", callbackData: `ping:no:${ping.id}` },
        ]],
      }
    );
  });

  bus.on("project.operation_stage.changed", async (e) => {
    const [project, assignees, actor] = await Promise.all([
      projects.service.getProject(e.projectId),
      projects.service.listAssignments(e.projectId),
      e.actorId ? people.service.getById(e.actorId) : Promise.resolve(null),
    ]);
    if (!project) return;
    const actorName = actor?.isSystem ? "Система" : publicName(actor, "Система");
    const body = `${e.fromStage ? `${stageLabel[e.fromStage]} → ` : ""}${stageLabel[e.toStage]} · ${actorName}`;
    const recipientIds = [...new Set(
      assignees
        .filter((a) => a.status === "added" || a.status === "accepted")
        .map((a) => a.userId)
        .filter((id) => id !== e.actorId)
    )];
    for (const userId of recipientIds) {
      if (!(await people.service.permissionsForUser(userId)).includes("notifications.project.stage")) continue;
      await notify(userId, {
        kind: "stage",
        title: project.name,
        body,
        link: `/operations/projects/${e.projectId}`,
      });
    }
  });

  bus.on("people.application.submitted", async (e) => {
    const [application, dateTimeSettings] = await Promise.all([
      people.service.getApplication(e.applicationId),
      appSettings.service.getDateTimeSettings(),
    ]);
    if (!application) return;
    const reviewers = await people.service.listWithPermission("people.applications.review");
    const body = [
      `<b>Новая анкета Crew</b>`,
      `${escapeHtml(application.firstName)} ${escapeHtml(application.lastName)}${application.patronymic ? ` ${escapeHtml(application.patronymic)}` : ""}`,
      `Ник: ${escapeHtml(application.nickname)}`,
      `Email: ${escapeHtml(application.email)}`,
      `Дата рождения: ${escapeHtml(formatDateValue(application.birthDate, dateTimeSettings, "ru-RU"))}`,
      `Языки: ${escapeHtml(application.languages)}`,
      `О себе: ${escapeHtml(application.about)}`,
      `Источник: ${escapeHtml(application.source)}`,
      application.telegramUsername ? `Telegram: ${escapeHtml(application.telegramUsername)}` : `Telegram ID: ${escapeHtml(application.telegramId)}`,
    ].join("\n");
    for (const reviewer of reviewers) {
      if (!(await notifications.service.isAdvancedEnabled(reviewer.id, "people.application.submitted"))) continue;
      await notifications.service.create({ userId: reviewer.id, kind: "info", title: "Новая анкета Crew", body: `${application.nickname} · ${application.email}`, link: "/crew" });
      const sentPhoto = await sendTelegramPhoto(reviewer.telegramId, application.photoFileId, body);
      if (!sentPhoto) await sendTelegramMessage(reviewer.telegramId, body);
    }
  });

  bus.on("people.application.accepted", async (e) => {
    const [user, application] = await Promise.all([
      people.service.getById(e.userId),
      people.service.getApplication(e.applicationId),
    ]);
    if (!user?.telegramId) return;
    const c = acceptedApplicationCopy[application?.language ?? "ru"];
    const lines = [
      `<b>${c.title}</b>`,
      "",
      c.created,
      user.email ? `Email: ${escapeHtml(user.email)}` : null,
    ].filter(Boolean).join("\n");
    await sendTelegramMessage(user.telegramId, lines);
  });

  bus.on("equipment.units.issued", async (e) => {
    const [project, assignees] = await Promise.all([
      projects.service.getProject(e.projectId),
      projects.service.listAssignments(e.projectId),
    ]);
    if (!project) return;
    const numbers = await equipmentNumbers(e.unitIds);
    for (const a of assignees.filter((assignment) => assignment.status === "added" || assignment.status === "accepted")) {
      if (a.userId === e.actorId) continue; // don't notify the person doing it
      if (!(await people.service.permissionsForUser(a.userId)).includes("notifications.equipment.issued")) continue;
      await notify(a.userId, {
        kind: "issued",
        title: "Оборудование выдано",
        body: `${e.count} ед. на проект «${project.name}»\nНомера: ${numbers}`,
        link: `/projects/${e.projectId}`,
      });
    }
  });

  bus.on("equipment.return.incomplete", async (e) => {
    const [project, assignees] = await Promise.all([
      projects.service.getProject(e.projectId),
      projects.service.listAssignments(e.projectId),
    ]);
    if (!project) return;
    const numbers = await equipmentNumbers(e.missingUnitIds);
    for (const a of assignees.filter((assignment) => assignment.status === "added" || assignment.status === "accepted")) {
      if (!(await people.service.permissionsForUser(a.userId)).includes("notifications.equipment.incomplete")) continue;
      await notify(a.userId, {
        kind: "problem",
        title: "Некомплект при возврате",
        body: `${e.missingUnitIds.length} ед. не вернулись с «${project.name}»\nНомера: ${numbers}`,
        link: `/projects/${e.projectId}`,
      });
    }
  });

  // Telegram inline-button taps (invite accept/decline) route through here. The
  // bot stays decoupled — it knows nothing about assignments, just calls this.
  async function handleTelegramCallback(data: string, fromChatId: string): Promise<string | null> {
    const pingMatch = data.match(/^ping:(yes|no):(.+)$/);
    if (pingMatch) {
      const yes = pingMatch[1] === "yes";
      const pingId = pingMatch[2]!;
      const users = await people.service.list();
      const user = users.find((item) => item.telegramId === fromChatId);
      if (!user) return "Этот Telegram не привязан к аккаунту.";
      const updated = await projects.service.respondToPing(pingId, yes ? "confirmed" : "declined", user.id);
      const project = await projects.service.getProject(updated.projectId);
      return yes
        ? `✅ Подтверждено: «${project?.name ?? "проект"}».`
        : `❌ Отмечено: вы не будете на «${project?.name ?? "проект"}».`;
    }
    const m = data.match(/^inv:(accept|decline):(.+)$/);
    if (!m) return null;
    const accept = m[1] === "accept";
    const assignmentId = m[2]!;
    const assignment = await projects.service.getAssignment(assignmentId);
    if (!assignment) return "Приглашение не найдено.";
    const user = await people.service.getById(assignment.userId);
    if (!user || user.telegramId !== fromChatId) return "Это приглашение адресовано не вам.";
    if (assignment.status === "accepted" || assignment.status === "declined" || assignment.status === "cancelled") {
      if (assignment.status === "accepted") return "✅ Вы уже приняли это приглашение.";
      if (assignment.status === "declined") return "❌ Вы уже отклонили участие.";
      const project = await projects.service.getProject(assignment.projectId);
      const role = assignment.roleNote ? `«${assignment.roleNote}»` : "эту роль";
      return `Приглашение отменено: на ${role} в проекте «${project?.name ?? ""}» уже найден человек.`;
    }
    const updated = await projects.service.respondToInvite(assignmentId, accept, assignment.userId);
    const project = await projects.service.getProject(assignment.projectId);
    if (updated.status === "cancelled") {
      const role = updated.roleNote ? `«${updated.roleNote}»` : "эту роль";
      return `Приглашение отменено: на ${role} в проекте «${project?.name ?? ""}» уже найден человек.`;
    }
    const [venue, dateTimeSettings, projectRoles] = await Promise.all([
      project?.venueId ? venues.service.get(project.venueId) : null,
      appSettings.service.getDateTimeSettings(),
      projects.service.listProjectRoles(assignment.projectId),
    ]);
    const acceptedRole = projectRoles.find(item => item.id === assignment.roleId);
    const display = (value: string | null | undefined) => value ? formatDateTimeValue(value, dateTimeSettings, "ru-RU") : "дата не указана";
    const rate = assignment.rateEUR != null ? `${assignment.rateEUR} €` : "по договорённости";
    return accept
      ? [`✅ <b>Приглашение принято</b>`, `«${project?.name ?? ""}»`, `🎚 Роль: ${assignment.roleNote ?? "—"}`, `🕒 ${display(acceptedRole?.effectiveStartsAt ?? project?.startsAt)} — ${display(acceptedRole?.effectiveEndsAt ?? project?.endsAt)}`, `📍 ${venue ? `${venue.name}${venue.address ? ` · ${venue.address}` : ""}` : "—"}`, ...(assignment.dressCodeEnabled && (project?.dressCodeLabel || project?.dressCodeUniform) ? [`👔 ${[project?.dressCodeLabel, project?.dressCodeUniform ? "форма SEVER" : null].filter(Boolean).join(" · ")}`] : []), `💶 Ставка: ${rate}`, `Подробности — в приложении.`].join("\n")
      : `❌ Вы отклонили участие в проекте «${project?.name ?? ""}».`;
  }

  async function dispatchDueReminders() {
    const due = await projects.service.listDueReminders(new Date().toISOString());
    for (const reminder of due) {
      const [project, assignments, timings] = await Promise.all([
        projects.service.getProject(reminder.projectId),
        projects.service.listAssignments(reminder.projectId),
        projects.service.listTimings(reminder.projectId),
      ]);
      if (!project) {
        await projects.service.markReminderSent(reminder.id);
        continue;
      }
      const dynamicIds = assignments
        .filter((a) => a.status === "added" || a.status === "accepted")
        .map((a) => a.userId);
      const timing = reminder.timingId ? timings.find((item) => item.id === reminder.timingId) : null;
      const timingRoleUserIds = timing
        ? assignments
            .filter((assignment) => timing.roleIds.includes(assignment.roleId ?? "") && (assignment.status === "added" || assignment.status === "accepted"))
            .map((assignment) => assignment.userId)
        : [];
      const recipientIds = timing ? [...timing.assigneeIds, ...timingRoleUserIds] : reminder.recipientMode === "selected" ? reminder.userIds : dynamicIds;
      for (const userId of [...new Set(recipientIds)]) {
        await projects.service.createPing({
          projectId: reminder.projectId,
          userId,
          reminderId: reminder.id,
          title: timing?.title ?? reminder.title,
          message: reminder.note ?? null,
          createdByUserId: reminder.createdByUserId,
        });
      }
      await projects.service.markReminderSent(reminder.id);
    }
  }

  function startReminderScheduler() {
    void dispatchDueReminders();
    return setInterval(() => void dispatchDueReminders(), 60_000);
  }

  const intervalLabel = (minutes: number) => minutes % 1440 === 0
    ? `${minutes / 1440} дн.`
    : minutes % 60 === 0 ? `${minutes / 60} ч.` : `${minutes} мин.`;

  async function projectProblemLines(project: Projects.ProjectDTO, allProjects: Projects.ProjectDTO[], projectProblems: import("@sever/contracts").Problem[]) {
    const [roles, assignments, reservations, timings, contractorItems] = await Promise.all([
      projects.service.listProjectRoles(project.id),
      projects.service.listAssignments(project.id),
      projects.service.listReservations(project.id),
      projects.service.listTimings(project.id),
      projects.service.listContractorItems(project.id),
    ]);
    const lines: string[] = [];
    const activeAssignments = assignments.filter(item => item.status === "added" || item.status === "accepted");
    const missingRoles = roles.map(role => ({ role, missing: Math.max(0, role.requiredCount - activeAssignments.filter(item => item.roleId === role.id).length) })).filter(item => item.missing > 0);
    if (missingRoles.length) lines.push(`Люди: ${missingRoles.map(item => `${item.role.title} — ${item.missing}`).join(", ")}`);

    const unbooked = contractorItems.filter(item => item.kind === "equipment" && !item.booked);
    if (unbooked.length) lines.push(`Не забронировано: ${unbooked.map(item => `${item.name} × ${item.qty}`).join(", ")}`);

    const modelEntries = await Promise.all([...new Set(reservations.map(item => item.modelId))].map(async id => [id, await equipment.service.getModel(id)] as const));
    const modelById = new Map(modelEntries);
    const unallocated = reservations.filter(item => {
      const model = modelById.get(item.modelId);
      return model?.trackingMode === "serial" && (model.effectiveReservationAssignmentMode ?? "planning") === "planning" && item.resolvedUnitIds.length < item.qty;
    });
    if (unallocated.length) lines.push(`Не распределено: ${unallocated.map(item => `${modelById.get(item.modelId)?.name ?? item.modelId} — ${item.qty - item.resolvedUnitIds.length}`).join(", ")}`);
    const elsewhere = await issuedElsewhere(project.id, reservations, equipment.service, projects.service);
    if (elsewhere.length) lines.push(`Назначено, но выдано на другой проект: ${elsewhere.map(item => `${item.assetTag} — «${item.holder?.name ?? "другой проект"}»`).join(", ")}`);
    if (!timings.length) lines.push("Полностью отсутствует тайминг");

    const conflictLines = new Set<string>();
    for (const reservation of reservations) {
      if (!reservation.startsAt || !reservation.endsAt) continue;
      const overlaps = await projects.service.findOverlapping(reservation.modelId, reservation.startsAt, reservation.endsAt);
      for (const other of overlaps.filter(item => item.id !== reservation.id && item.projectId !== project.id)) {
        const otherProject = allProjects.find(item => item.id === other.projectId);
        const shared = reservation.resolvedUnitIds.filter(id => other.resolvedUnitIds.includes(id));
        if (shared.length) {
          const tags = await Promise.all(shared.map(async id => (await equipment.service.getUnit(id))?.assetTag ?? id));
          conflictLines.add(`${tags.join(", ")} — «${project.name}» / «${otherProject?.name ?? other.projectId}»`);
        }
      }
    }
    const shortageProblems = projectProblems.filter(problem => problem.kind === "reservation_conflict" && problem.refs.projectId === project.id);
    for (const problem of shortageProblems) {
      const model = problem.refs.modelId ? modelById.get(problem.refs.modelId) ?? await equipment.service.getModel(problem.refs.modelId) : null;
      conflictLines.add(`${model?.name ?? "Оборудование"}: ${problem.detail}`);
    }
    if (conflictLines.size) lines.push(`Пересечения броней: ${[...conflictLines].join("; ")}`);
    return lines;
  }

  async function dispatchProjectProblemNotifications() {
    const now = Date.now();
    const [{ intervalsMinutes }, allProjects, recipients, projectProblems] = await Promise.all([
      appSettings.service.getProjectProblemNotificationSettings(),
      projects.service.listProjects(),
      people.service.listWithPermission("apex.projectProblems.notify"),
      projects.service.listProblems(),
    ]);
    if (!recipients.length || !intervalsMinutes.length) return;
    const upcoming = allProjects.filter(project => project.startsAt && !["completed", "cancelled"].includes(project.status) && !isSiteDraft(project) && Date.parse(project.startsAt) > now);
    for (const project of upcoming) {
      const remainingMinutes = (Date.parse(project.startsAt!) - now) / 60_000;
      // Pick the nearest crossed threshold. This catches up after downtime
      // without sending every older interval as a burst on startup.
      const intervalMinutes = intervalsMinutes.filter(value => value >= remainingMinutes).sort((a, b) => a - b)[0];
      if (intervalMinutes == null) continue;
      const lines = await projectProblemLines(project, allProjects, projectProblems);
      if (!lines.length) continue;
      if (!(await appSettings.service.claimProjectProblemNotification(project.id, project.startsAt!, intervalMinutes))) continue;
      const title = `Проблемы проекта за ${intervalLabel(intervalMinutes)}`;
      const body = `«${project.name}»\n${lines.map(line => `• ${line}`).join("\n")}`;
      for (const user of recipients) {
        await notifications.service.create({ userId: user.id, kind: "problem", title, body, link: `/projects/${project.id}`, sourceKey: `project-problems:${project.id}:${project.startsAt}:${intervalMinutes}` });
        await sendTelegramMessage(user.telegramId, `<b>${escapeHtml(title)}</b>\n${escapeHtml(body)}`, {
          // The bot reloads current project data after a tap; notification text
          // is never treated as the source of truth for a remediation action.
          inlineKeyboard: [[{ text: "Решить проблемы", callbackData: `nav:project:problems:${project.id}` }]],
        });
      }
    }
  }

  function startProjectProblemScheduler() {
    void dispatchProjectProblemNotifications();
    return setInterval(() => void dispatchProjectProblemNotifications(), 60_000);
  }

  const remainingDaysLabel = (startsAt: string, now: number) => {
    const days = Math.max(1, Math.ceil((Date.parse(startsAt) - now) / 86_400_000));
    const suffix = days % 10 === 1 && days % 100 !== 11 ? "день" : [2, 3, 4].includes(days % 10) && ![12, 13, 14].includes(days % 100) ? "дня" : "дней";
    return `${days} ${suffix}`;
  };

  async function dispatchClientFollowupNotifications() {
    const now = Date.now();
    const [{ draftIntervalsMinutes, confirmedIntervalsMinutes }, allProjects, recipients, dateTimeSettings] = await Promise.all([
      appSettings.service.getClientFollowupNotificationSettings(),
      projects.service.listProjects(),
      people.service.listWithPermission("apex.clientFollowups.notify"),
      appSettings.service.getDateTimeSettings(),
    ]);
    if (!recipients.length || (!draftIntervalsMinutes.length && !confirmedIntervalsMinutes.length)) return;
    const upcoming = allProjects.filter(project => project.startsAt && Date.parse(project.startsAt) > now && (project.status === "draft" || project.status === "confirmed") && !isSiteDraft(project));
    const triggered: Array<{ project: Projects.ProjectDTO; kind: "draft" | "confirmed"; intervalMinutes: number }> = [];
    for (const project of upcoming) {
      const kind = project.status === "draft" ? "draft" : "confirmed";
      const intervals = kind === "draft" ? draftIntervalsMinutes : confirmedIntervalsMinutes;
      const remainingMinutes = (Date.parse(project.startsAt!) - now) / 60_000;
      const intervalMinutes = intervals.filter(value => value >= remainingMinutes).sort((a, b) => a - b)[0];
      if (intervalMinutes == null) continue;
      if (await appSettings.service.claimClientFollowupNotification(project.id, project.startsAt!, kind, intervalMinutes)) {
        triggered.push({ project, kind, intervalMinutes });
      }
    }
    if (!triggered.length) return;

    const draftWindowMinutes = Math.max(0, ...draftIntervalsMinutes);
    const draftsInWindow = upcoming
      .filter(project => project.status === "draft" && (Date.parse(project.startsAt!) - now) / 60_000 <= draftWindowMinutes)
      .sort((a, b) => Date.parse(a.startsAt!) - Date.parse(b.startsAt!));
    const projectLine = (project: Projects.ProjectDTO) => `• «${project.name}» — ${remainingDaysLabel(project.startsAt!, now)}, ${formatDateValue(project.startsAt!, dateTimeSettings, "ru-RU")}`;
    const dueDrafts = triggered.filter(item => item.kind === "draft");
    const dueConfirmed = triggered.filter(item => item.kind === "confirmed");
    const sections: string[] = [];
    if (dueDrafts.length) sections.push(["Подошёл срок для черновиков", ...dueDrafts.map(item => `${projectLine(item.project)}, статус: Черновик`)].join("\n"));
    if (dueConfirmed.length) sections.push(["Связаться с клиентом и подтвердить, что всё в силе", ...dueConfirmed.map(item => `${projectLine(item.project)}, статус: Подтверждён`)].join("\n"));
    const windowLabel = intervalLabel(draftWindowMinutes);
    sections.push([`Все черновики в ближайшие ${windowLabel}`, ...(draftsInWindow.length ? draftsInWindow.map(projectLine) : ["• Нет мероприятий"])].join("\n"));
    const title = `Работа с клиентами · ${formatDateValue(new Date(now), dateTimeSettings, "ru-RU")}`;
    const plainBody = sections.join("\n\n");
    const sourceKey = `client-followups:${triggered.map(item => `${item.kind}:${item.project.id}:${item.intervalMinutes}`).sort().join("|")}`;
    for (const user of recipients) {
      await notifications.service.create({ userId: user.id, kind: "info", title, body: plainBody, link: "/projects", sourceKey });
      await sendTelegramMessage(user.telegramId, `<b>${escapeHtml(title)}</b>\n${escapeHtml(plainBody)}`);
    }
  }

  function startClientFollowupScheduler() {
    void dispatchClientFollowupNotifications();
    return setInterval(() => void dispatchClientFollowupNotifications(), 60_000);
  }

  function startInventoryScheduler() {
    const tick = () => operations.service.listInventoryProcesses(true).catch(error => console.error("[inventory] schedule failed:", error));
    void tick();
    return setInterval(() => void tick(), 60_000);
  }

  async function reconcileSettledProjects() {
    const awaiting = (await projects.service.listProjects()).filter(project =>
      (project.status === "awaiting_payment" || project.status === "awaiting_payouts") && project.warehouseTurnoverCompletedAt
    );
    const results = await Promise.allSettled(awaiting.map(project => completeProjectWhenSettled(project.id, null, true)));
    for (const [index, result] of results.entries()) {
      if (result.status === "rejected") {
        // A malformed legacy project must not prevent the API from starting;
        // keep it awaiting payment and surface the failed reconciliation.
        console.error(`[settlement] failed to reconcile project ${awaiting[index]?.id}:`, result.reason);
      }
    }
  }

  const modules = [appSettings, people, equipment, contractors, projects, finance, venues, plans, notifications, catalog, supplies, operations, transport, audit, siteIntegration];

  return { bus, appSettings, people, equipment, contractors, projects, finance, historicalPayees, venues, plans, notifications, catalog, supplies, operations, transport, audit, siteIntegration, apex, apexFor, billing, modules, authorizeFinanceProject, excludedSiteFinanceProjects, handleTelegramCallback, startReminderScheduler, startProjectProblemScheduler, startClientFollowupScheduler, startInventoryScheduler, reconcileSettledProjects, completeProjectWhenSettled };
}

export type Wiring = ReturnType<typeof createModules>;

export function registerAllRoutes(
  app: FastifyInstance,
  wiring: Wiring,
  ctx: RouteContext
): void {
  registerSiteProjectGuard(app, ctx, { projects: wiring.projects.service, plans: wiring.plans.service, operations: wiring.operations.service, equipment: wiring.equipment.service });
  for (const m of wiring.modules) m.registerRoutes(app, ctx);

  app.get<{Params:{id:string}}>("/api/backoffice/finance/projects/:id/historical-payees",async req=>{
    const auth=await ctx.auth(req);requirePermission(auth,"finance.manage");requirePermission(auth,"finance.transaction.backdate");await wiring.authorizeFinanceProject(auth,req.params.id);return wiring.historicalPayees(req.params.id);
  });

  // Manual project completion is coordinated here, rather than in Projects:
  // the composition root is the only place allowed to combine public services
  // from finance, equipment and projects.
  const completionCheck = async (projectId: string) => {
    const project = await wiring.projects.service.getProject(projectId);
    if (!project) throw NotFound("project", projectId);
    const issues: { code: string; title: string; detail: string; autoResolvable: boolean }[] = [];
    if (!project.warehouseTurnoverCompletedAt) {
      issues.push({ code: "warehouse_turnover", title: "Не завершён складской оборот", detail: "Сначала проведите возврат собственного оборудования в Operations.", autoResolvable: false });
    }
    const orders = await wiring.projects.service.listContractorOrders(projectId);
    for (const order of orders.filter(order => !order.returnCompletedAt)) {
      issues.push({
        code: "contractor_order_return", title: "Не возвращено оборудование подрядчику",
        detail: `${order.name} · ${order.lines.filter(line => !line.returnedAt).map(line => `${line.name} × ${line.qty}`).join(", ") || "возврат не завершён"}`,
        autoResolvable: !!order.receiptCompletedAt,
      });
    }
    if (project.financeTracked) {
      const [invoice, assignments, contractorItems] = await Promise.all([
        wiring.billing.projectInvoice(projectId), wiring.projects.service.listAssignments(projectId), wiring.projects.service.listContractorItems(projectId),
      ]);
      if (invoice.dueEUR > 0.005) issues.push({ code: "client_debt", title: "Не закрыта оплата клиента", detail: `К получению: ${invoice.dueEUR.toFixed(2)} EUR`, autoResolvable: true });
      for (const assignment of assignments.filter(item => (item.status === "added" || item.status === "accepted") && item.paidEUR + 0.005 < (item.rateEUR ?? 0))) {
        issues.push({ code: "crew_payment", title: "Не выплачен гонорар", detail: `${assignment.userId} · ${((assignment.rateEUR ?? 0) - assignment.paidEUR).toFixed(2)} EUR`, autoResolvable: true });
      }
      const byContractor = new Map<string, typeof contractorItems>();
      for (const item of contractorItems) byContractor.set(item.contractorId, [...(byContractor.get(item.contractorId) ?? []), item]);
      for (const [contractorId, items] of byContractor) {
        const days = project.rentalDays ?? projectRentalDays(project.startsAt, project.endsAt);
        const itemCost = (item: typeof items[number]) => item.costEUR * item.qty * (item.pricingMode === "per_day" ? days : 1);
        const unpaid = items.filter(item => !item.sitePlanningOnly && !item.paidAt && itemCost(item) > 0);
        if (unpaid.length) issues.push({ code: "contractor_payment", title: "Не оплачен подрядчик", detail: `${unpaid.length} поз. · ${unpaid.reduce((sum, item) => sum + itemCost(item), 0).toFixed(2)} EUR`, autoResolvable: true });
        const unreturned = items.filter(item => item.kind === "equipment" && !item.orderId && item.receivedAt && !item.returnedAt);
        if (unreturned.length) issues.push({ code: "contractor_return", title: "Не возвращено оборудование подрядчику", detail: unreturned.map(item => `${item.name} × ${item.qty}`).join(", "), autoResolvable: true });
      }
    }
    return { project, issues, canComplete: issues.length === 0 };
  };

  app.post<{ Params: { id: string } }>("/api/projects/:id/debt-writeoff", async req => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "operations.finance.writeoff");
    await wiring.authorizeFinanceProject(auth, req.params.id);
    const project = await wiring.projects.service.getProject(req.params.id);
    if (!project) throw NotFound("project", req.params.id);
    if (!project.financeTracked || project.status === "cancelled") throw BadRequest("списание долга для проекта недоступно");
    const invoice = await wiring.billing.projectInvoice(req.params.id);
    if (invoice.dueEUR <= 0.005) throw BadRequest("долг клиента уже закрыт");
    await wiring.finance.service.writeoffProjectDebt(req.params.id, invoice.dueEUR, auth.userId);
    await wiring.completeProjectWhenSettled(req.params.id, auth.userId);
    return wiring.billing.projectInvoice(req.params.id);
  });

  app.get<{ Params: { id: string } }>("/api/projects/:id/completion-check", async req => {
    const auth = await ctx.auth(req); requirePermission(auth, "projects.manage");
    const check = await completionCheck(req.params.id);
    return { ...check, canAutoResolve: auth.permissions.includes("projects.complete.override") && check.issues.every(issue => issue.autoResolvable) };
  });
  app.post<{ Params: { id: string } }>("/api/projects/:id/complete-manually", async req => {
    const auth = await ctx.auth(req); requirePermission(auth, "projects.manage");
    const body = z.object({ accountId: z.string().uuid().optional() }).parse(req.body);
    let check = await completionCheck(req.params.id);
    if (check.issues.length === 0) return wiring.projects.service.setStatus(req.params.id, "completed", auth.userId);
    requirePermission(auth, "projects.complete.override");
    if (check.issues.some(issue => !issue.autoResolvable)) throw BadRequest("есть обязательства, которые можно закрыть только вручную", check.issues);
    if (check.issues.some(issue => issue.autoResolvable) && !body.accountId) throw BadRequest("выберите EUR-счёт для автоматического урегулирования оплат", check.issues);
    if (body.accountId) {
      const account = (await wiring.finance.service.listAccounts()).find(item => item.id === body.accountId);
      if (!account || account.currency !== "EUR") throw BadRequest("для автоматического урегулирования нужен EUR-счёт");
      const [invoice, assignments, contractorItems] = await Promise.all([
        wiring.billing.projectInvoice(req.params.id), wiring.projects.service.listAssignments(req.params.id), wiring.projects.service.listContractorItems(req.params.id),
      ]);
      if (invoice.dueEUR > 0.005) await wiring.finance.service.createTransaction({ accountId: account.id, projectId: req.params.id, kind: "income", category: "debt_settlement", amount: invoice.dueEUR, currency: "EUR", note: "Ручное завершение проекта: подтверждена оплата клиента", createdByUserId: auth.userId });
      for (const assignment of assignments.filter(item => (item.status === "added" || item.status === "accepted") && item.paidEUR + 0.005 < (item.rateEUR ?? 0))) {
        await wiring.finance.service.createTransaction({ accountId: account.id, projectId: req.params.id, assignmentId: assignment.id, kind: "expense", category: "salary", amount: (assignment.rateEUR ?? 0) - assignment.paidEUR, currency: "EUR", note: "Ручное завершение проекта: подтверждена выплата", createdByUserId: auth.userId });
      }
      const byContractor = new Map<string, typeof contractorItems>();
      for (const item of contractorItems) byContractor.set(item.contractorId, [...(byContractor.get(item.contractorId) ?? []), item]);
      for (const [contractorId, items] of byContractor) {
        const days = check.project.rentalDays ?? projectRentalDays(check.project.startsAt, check.project.endsAt);
        const due = items.filter(item => !item.sitePlanningOnly && !item.paidAt).reduce((sum, item) => sum + item.costEUR * item.qty * (item.pricingMode === "per_day" ? days : 1), 0);
        if (due > 0.005) await wiring.finance.service.createTransaction({ accountId: account.id, projectId: req.params.id, contractorId, kind: "expense", category: "other", amount: due, currency: "EUR", note: "Ручное завершение проекта: подтверждена оплата подрядчику", createdByUserId: auth.userId });
        if (items.some(item => item.kind === "equipment" && !item.orderId && !item.returnedAt)) await wiring.projects.service.returnContractorItems(req.params.id, contractorId);
      }
    }
    for (const order of await wiring.projects.service.listContractorOrders(req.params.id)) {
      if (order.returnCompletedAt) continue;
      for (const line of order.lines.filter(line => !line.returnedAt)) await wiring.projects.service.setContractorOrderLineReturned(order.id, line.id, true);
      await wiring.projects.service.completeContractorOrderReturn(order.id);
    }
    check = await completionCheck(req.params.id);
    if (check.issues.length) throw BadRequest("после урегулирования остались обязательства", check.issues);
    return wiring.projects.service.setStatus(req.params.id, "completed", auth.userId);
  });
  registerApexRoutes(app, ctx, auth => wiring.apexFor(projectViewer(auth.userId, auth.permissions), auth.permissions.includes("finance.view")));
  registerBillingRoutes(app, ctx, wiring.billing, wiring.appSettings.service, sendTelegramDocument, wiring.authorizeFinanceProject, wiring.excludedSiteFinanceProjects);
}

/** Used by the migration runner — collects each module's DDL. */
export function collectMigrations(): { name: string; sql: string }[] {
  const { modules } = createModules();
  return modules.map((m) => ({ name: m.name, sql: m.migration }));
}
