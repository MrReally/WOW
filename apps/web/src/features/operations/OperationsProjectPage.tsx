import { IssuedRepairReplacement } from "./components/IssuedRepairReplacement.tsx";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { useLegacyNavigate } from "../../lib/legacyNav.tsx";
import { projectRentalDays, type Equipment, Finance, type People, type Projects } from "@sever/contracts";
import { ActionIcon, Avatar, Button, Card, Chip, EmptyState, ErrorState, Input, Loading, SectionHead, Select, WSGlyph } from "../../ui-kit/index.ts";
import { dateRange, dateTime, projectStatusLabel, projectStatusTone } from "../../lib/labels.ts";
import { configuredTime } from "../../lib/dateFormat.ts";
import { personInitials, personName } from "../../lib/people.ts";
import { useSession } from "../../app/session.ts";
import { useAllUnits, useAssignments, useContractorItems, useEquipmentModels, useIssueProjectQuantity, useIssueResolvedUnits, usePeople, useProject, useProjectEquipmentJournal, useProjectInvoice, useProjectVenues, useReservations, useReturnContractorItem, useReturnProjectQuantity, useSetContractorItemReceived, useSetProjectFinanceTracking, useUpdateAssignment } from "../projects/hooks.ts";
import { useAccounts, useCreateTransaction, useTransactions, useUpdateTransaction, useVoidTransaction } from "../finance/hooks.ts";
import { clientInvoiceLineVisible } from "@sever/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api.ts";
import { useContractors } from "../contractors/hooks.ts";
import { projectStageOrder, ProjectStageProgress } from "../projects/components/ProjectStageProgress.tsx";
import { useChangeStatus, useReturnUnits, useWarehouses } from "../warehouse/hooks.ts";
import {
  useClearOperationUnitMark,
  useBulkOperationUnitMark,
  useCompleteWarehouseTurnover,
  useCreateProjectTask,
  useDeleteProjectTask,
  useMarkBrokenUnit,
  useOperationBulkMarkEvents,
  useOperationEvents,
  useOperationUnitMarks,
  useProjectTasks,
  useProjectTimings,
  useRelocateReturnedUnit,
  useReverseReturnedUnit,
  useSetOperationStage,
  useSetOperationUnitMark,
  useSetOperationPackedQuantity,
  useUpdateProjectTask,
  useContractorOrders,
  useSetContractorOrderLineReceived,
  useCompleteContractorOrderReceipt,
  useSetContractorOrderLineReturned,
  useCompleteContractorOrderReturn,
} from "./hooks.ts";
import { isUnitVisibleForProject } from "../projects/reservationUnitAvailability.ts";
import { MapRouteButton } from "./components/MapRouteButton.tsx";
import { contractorProgress, warehouseProgress, type EquipmentProgress, type TrackedEquipmentStage } from "./equipmentProgress.ts";
import "./equipmentProgress.css";
import { WarehouseTurnoverPrompt } from "./WarehouseTurnoverPrompt.tsx";
import { confirmedWarehouseReturn, isResolvedReplacementDetachment } from "./warehouseReturnConfirmation.ts";

type OperationsTab = "turnover" | "contractors" | "timing" | "finance";

const stageLabel: Record<Projects.ProjectChecklistGroup, string> = {
  prep: "Сбор",
  pickup: "Забор",
  delivery: "Доставка",
  mount: "Монтаж",
  show: "Событие",
  dismantle: "Демонтаж",
  return: "Возврат",
};

const taskStatusLabel: Record<Projects.ProjectTaskStatus, string> = {
  todo: "Нужно",
  in_progress: "В работе",
  done: "Готово",
};

const markLabel: Record<Projects.OperationUnitMarkStatus, string> = {
  kit_checked: "комплект",
  ready: "Комплект проверен",
  packed: "В зоне забора",
  picked: "забрано",
  missing: "нет",
  left: "оставлено",
  delivered: "на месте",
  mounted: "монтаж",
  held_in_reserve: "оставлено в запасе",
  collected: "собрано",
  broken: "ремонт",
  lost: "утеря",
  returned: "склад",
};

const stageMarkActions: Partial<Record<Projects.ProjectChecklistGroup, { status: Projects.OperationUnitMarkStatus; label: string; tone?: "ok" | "warn" | "danger" }[]>> = {
  prep: [
    { status: "ready", label: "✓", tone: "ok" },
    { status: "packed", label: "▣", tone: "ok" },
  ],
  pickup: [
    { status: "picked", label: "✓", tone: "ok" },
    { status: "missing", label: "?", tone: "warn" },
    { status: "left", label: "–", tone: "warn" },
  ],
  delivery: [
    { status: "delivered", label: "✓", tone: "ok" },
  ],
  mount: [
    { status: "mounted", label: "✓", tone: "ok" },
  ],
  dismantle: [
    { status: "collected", label: "✓", tone: "ok" },
    { status: "missing", label: "?", tone: "warn" },
    { status: "broken", label: "!", tone: "warn" },
    { status: "lost", label: "×", tone: "danger" },
  ],
  return: [
    { status: "returned", label: "✓", tone: "ok" },
  ],
};

function nextStage(stage: Projects.ProjectChecklistGroup, stageOrder: Projects.ProjectChecklistGroup[]): Projects.ProjectChecklistGroup | null {
  const i = stageOrder.indexOf(stage);
  return i >= 0 && i < stageOrder.length - 1 ? stageOrder[i + 1]! : null;
}

function previousStage(stage: Projects.ProjectChecklistGroup, stageOrder: Projects.ProjectChecklistGroup[]): Projects.ProjectChecklistGroup | null {
  const i = stageOrder.indexOf(stage);
  return i > 0 ? stageOrder[i - 1]! : null;
}

export function kitCompletionStatus(stage: Projects.ProjectChecklistGroup): "ready" | "collected" | null {
  return stage === "prep" ? "ready" : stage === "dismantle" ? "collected" : null;
}

export function isKitComplete(componentIds: string[], requiredIds: string[]): boolean {
  return requiredIds.length > 0 && requiredIds.every((id) => componentIds.includes(id));
}

function currentTiming(list: Projects.TimingDTO[]) {
  const now = Date.now();
  return list.find((t) => Date.parse(t.startsAt) <= now && Date.parse(t.endsAt) >= now) ?? list.find((t) => Date.parse(t.startsAt) > now) ?? null;
}

export function OperationsProjectPage({ projectId: projectIdOverride }: { projectId?: string } = {}) {
  const params = useParams();
  const id = projectIdOverride ?? params.id ?? "";
  const navigate = useLegacyNavigate();
  const { can, user } = useSession();
  const project = useProject(id);
  const venues = useProjectVenues();
  const timings = useProjectTimings(id);
  const events = useOperationEvents(id);
  const setStage = useSetOperationStage(id);
  const completeTurnover = useCompleteWarehouseTurnover(id);
  const canManage = can("projects.timing.manage", "projects.manage");
  const canStepBack = can(
    project.data?.warehouseTurnoverCompletedAt
      ? "operations.stage.back.after.warehouse.turnover"
      : "operations.stage.back",
    "projects.timing.manage",
    "projects.manage",
  );
  const canListPeople = can("people.view", "operations.payroll.view", "operations.payroll.manage");
  const canViewProjectNote = can("projects.note.view");
  const canViewContractorTurnover=can("operations.contractor_turnover.view","operations.contractor_turnover.manage");
  const canManageContractorTurnover=can("operations.contractor_turnover.manage");
  const canViewOperationsFinance = can("operations.finance.view", "operations.finance.manage", "finance.view", "finance.manage");
  const canManageOperationsFinance = can("operations.finance.manage", "finance.manage");
  const contractorOrders=useContractorOrders(id,canViewContractorTurnover);
  const contractorItems=useContractorItems(id);
  const contractorTransactions=useTransactions(id, true, canViewOperationsFinance);
  const contractorAccounts=useAccounts(canViewOperationsFinance);
  const contractorDirectory=useContractors();
  const canOpenPlan = can("plans.view", "plans.manage", "operations.view");
  const canOpenProject = can("projects.view");
  const people = usePeople(canListPeople);
  const [activeTab, setActiveTab] = useState<OperationsTab>("turnover");
  const [timingMode, setTimingMode] = useState<"all" | "me">("all");

  if (project.isLoading) return <Loading />;
  if (project.error) return <ErrorState error={project.error} onRetry={project.refetch} />;
  if (!project.data) return <EmptyState title="Проект не найден" />;

  const activeStage = project.data.operationStage ?? "prep";
  const stageOrder = projectStageOrder(project.data.serviceMode);
  const upcomingStage = nextStage(activeStage, stageOrder);
  const rollbackStage = previousStage(activeStage, stageOrder);
  const seesWholeTiming = !!user?.operationsShowAllProjects || can("projects.timing.viewAll", "projects.timing.manage");
  const allTimings = timings.data ?? [];
  const myTimings = allTimings.filter(timing => !!user && timing.assigneeIds.includes(user.id));
  const visibleTimings = seesWholeTiming && timingMode === "all" ? allTimings : myTimings;
  const activeTiming = currentTiming(visibleTimings);
  const venue = project.data.venueId ? (venues.data ?? []).find((item) => item.id === project.data?.venueId) : null;
  const contractorReceptionStage = activeStage === "pickup" || activeStage === "delivery" || activeStage === "return";
  const supplierProgressUnavailable = canViewContractorTurnover && contractorReceptionStage &&
    (contractorOrders.data === undefined || (activeStage !== "delivery" && contractorItems.data === undefined));
  const supplierProgress = canViewContractorTurnover && contractorReceptionStage && !supplierProgressUnavailable
    ? contractorProgress(activeStage, contractorOrders.data ?? [], contractorItems.data ?? [], stageOrder.includes("delivery"))
    : null;
  const contractorIssues = new Set<string>();
  if (canViewContractorTurnover) {
    for (const order of contractorOrders.data ?? []) if (!order.returnCompletedAt) contractorIssues.add(order.contractorId);
    for (const item of contractorItems.data ?? []) if (!item.orderId && item.kind === "equipment" && !item.returnedAt) contractorIssues.add(item.contractorId);
  }
  if (canViewOperationsFinance) for (const item of contractorItems.data ?? []) if (!item.sitePlanningOnly && !item.paidAt && item.costEUR > 0) contractorIssues.add(item.contractorId);

  return (
    <div className="stack nested-mobile-page operations-project-page">
      <Button className="nested-mobile-page__back" variant="ghost" onClick={() => navigate("/operations")}>← Operations</Button>

      <Card>
        <div className="row row--between">
          <div style={{ minWidth: 0 }}>
            <p className="card__title">{project.data.name}</p>
            <p className="card__subtitle">{dateRange(project.data.startsAt, project.data.endsAt)}</p>
            {venue && <div className="row" style={{ gap: 6 }}><p className="card__subtitle" style={{ minWidth: 0 }}>📍 {venue.name}</p><MapRouteButton venue={venue} /></div>}
            {project.data.serviceMode === "dry_rental_pickup" && <p className="card__subtitle">Сухая аренда · самовывоз</p>}
            {project.data.serviceMode === "dry_rental_delivery" && <p className="card__subtitle">Сухая аренда · с доставкой</p>}
            {(project.data.dressCodeLabel || project.data.dressCodeUniform) && <p className="card__subtitle">👔 {[project.data.dressCodeLabel, project.data.dressCodeUniform ? "форма SEVER" : null].filter(Boolean).join(" · ")}</p>}
            {canViewProjectNote && project.data.note && <p className="project-note">📝 {project.data.note}</p>}
          </div>
          <Chip label={projectStatusLabel[project.data.status]} tone={projectStatusTone[project.data.status]} />
        </div>
        <ProjectStageProgress stage={activeStage} complete={!!project.data.warehouseTurnoverCompletedAt} serviceMode={project.data.serviceMode} />
      </Card>

      <div className="segmented-control operations-project-tabs" role="tablist" aria-label="Operations">
        {([
          { id: "turnover", label: "Оборот", glyph: "rows" },
          { id: "contractors", label: "Подряд", glyph: "person" },
          { id: "timing", label: "Тайминг", glyph: "calendar" },
          { id: "finance", label: "Финансы", glyph: "coin" },
        ] as const)
          .filter(tab => (tab.id !== "finance" || can("operations.finance.view", "operations.finance.manage", "operations.finance.writeoff", "operations.payroll.view", "operations.payroll.manage")) && (tab.id!=="contractors"||(canViewContractorTurnover || canViewOperationsFinance)))
          .map(tab => (
            <button
              key={tab.id}
              className={activeTab === tab.id ? "is-active" : ""}
              onClick={() => setActiveTab(tab.id)}
              aria-label={tab.label}
              role="tab"
              aria-selected={activeTab === tab.id}
              type="button"
            >
              {tab.glyph === "calendar" ? <ActionIcon name="calendar" /> : <WSGlyph type={tab.glyph} size={20} />}
              <span className="workspace-tab-label" aria-hidden="true">{tab.label}</span>
              {tab.id === "contractors" && contractorIssues.size > 0 && <span className="workspace-tab-count is-alert" aria-label={`${contractorIssues.size} подрядчиков с незакрытыми вопросами`}>{contractorIssues.size}</span>}
            </button>
          ))}
      </div>

      {activeTab === "turnover" && <>
        <SectionHead label="Сейчас" />
        {activeTiming ? <Card><p className="card__title">{activeTiming.title}</p><p className="card__subtitle">{dateTime(activeTiming.startsAt)} → {dateTime(activeTiming.endsAt)}</p></Card> : <EmptyState title="Сейчас нет назначенного события" />}
        {(canOpenPlan || canOpenProject) && (
          <div className="row">
            {canOpenPlan && <Button block variant="secondary" onClick={() => navigate(`/projects/${id}/plan`)}>Схема</Button>}
            {canOpenProject && <Button block variant="secondary" onClick={() => navigate(`/projects/${id}`)}>Проект</Button>}
          </div>
        )}
        <IssuedRepairReplacement project={project.data} />
        {!project.data.warehouseTurnoverCompletedAt && <StageEquipmentPanel projectId={id} projectName={project.data.name} venueId={project.data.venueId} stage={activeStage} supplierProgress={supplierProgress} supplierProgressUnavailable={supplierProgressUnavailable} onOpenContractors={() => setActiveTab("contractors")} canCompleteTurnover={can("warehouse.issue", "projects.manage", "projects.timing.manage")} turnoverPending={completeTurnover.isPending} turnoverError={completeTurnover.error} onCompleteTurnover={() => completeTurnover.mutate()} />}
        <TaskBoard projectId={id} canManage={canManage} canListPeople={canListPeople} currentUser={user ?? null} />
        <SectionHead label="Этап" />
        <Card>
          <div className="row row--between">
            <div style={{ minWidth: 0 }}><p className="card__title">{stageLabel[activeStage]}</p><p className="card__subtitle">{upcomingStage ? `Дальше: ${stageLabel[upcomingStage]}` : project.data.warehouseTurnoverCompletedAt ? "Складской оборот завершён" : "Финальный этап"}</p></div>
            <Chip label={`${stageOrder.indexOf(activeStage) + 1}/${stageOrder.length}`} tone="accent" />
          </div>
          <div className="row" style={{ marginTop: 12 }}>{rollbackStage && canStepBack && <Button block variant="secondary" disabled={setStage.isPending} onClick={() => setStage.mutate(rollbackStage)}>Назад · {stageLabel[rollbackStage]}</Button>}{upcomingStage && <Button block variant="primary" disabled={setStage.isPending} onClick={() => setStage.mutate(upcomingStage)}>Далее · {stageLabel[upcomingStage]}</Button>}{!upcomingStage && !project.data.warehouseTurnoverCompletedAt && <Button block variant="primary" disabled={completeTurnover.isPending} onClick={() => completeTurnover.mutate()}>Завершить оборот</Button>}</div>
        </Card>
        <StageHistory events={events.data ?? []} people={people.data ?? []} currentUser={user ?? null} />
      </>}

      {activeTab === "timing" && (
        <OperationsTimingPanel
          timings={visibleTimings}
          mode={seesWholeTiming ? timingMode : "me"}
          canSeeAll={seesWholeTiming}
          onModeChange={setTimingMode}
          people={people.data ?? []}
          currentUser={user ?? null}
        />
      )}

      {activeTab==="contractors"&&(canViewContractorTurnover || canViewOperationsFinance)&&<ContractorTurnoverPanel project={project.data} orders={contractorOrders.data??[]} items={contractorItems.data??[]} contractors={contractorDirectory.data??[]} canViewTurnover={canViewContractorTurnover} canManageTurnover={canManageContractorTurnover} canViewFinance={canViewOperationsFinance} canManageFinance={canManageOperationsFinance} accounts={contractorAccounts.data??[]} transactions={(contractorTransactions.data??[]).filter(transaction=>!transaction.voidedAt)}/>}

      {activeTab === "finance" && (can("operations.finance.view", "operations.finance.manage", "operations.finance.writeoff") || can("operations.payroll.view", "operations.payroll.manage")) && <OperationsFinancePanel project={project.data} canClientView={can("operations.finance.view", "operations.finance.manage", "operations.finance.writeoff")} canClientManage={can("operations.finance.manage")} canPayrollView={can("operations.payroll.view", "operations.payroll.manage")} canPayrollManage={can("operations.payroll.manage")} />}

    </div>
  );
}

function ContractorTurnoverPanel({project,orders,items,contractors,canViewTurnover,canManageTurnover,canViewFinance,canManageFinance,accounts,transactions}:{project:Projects.ProjectDTO;orders:Projects.ContractorOrderDTO[];items:Projects.ContractorItemDTO[];contractors:Equipment.ContractorDTO[];canViewTurnover:boolean;canManageTurnover:boolean;canViewFinance:boolean;canManageFinance:boolean;accounts:Finance.AccountDTO[];transactions:Finance.TransactionDTO[]}) {
  const receive=useSetContractorOrderLineReceived(),completeReceipt=useCompleteContractorOrderReceipt(),returnLine=useSetContractorOrderLineReturned(),completeReturn=useCompleteContractorOrderReturn(),receiveLegacyItem=useSetContractorItemReceived(),returnLegacyItem=useReturnContractorItem(),createTransaction=useCreateTransaction();
  const contractorName=(id:string)=>contractors.find(item=>item.id===id)?.name??"Подрядчик";
  const legacyEquipment=items.filter(item=>!item.orderId&&item.kind==="equipment");
  const projectCancelled=project.status==="cancelled";
  const money=(value:number|null|undefined)=>`${(Number(value??0)).toLocaleString("ru-RU",{maximumFractionDigits:2})} €`;
  return <div className="stack">
    {canViewTurnover&&<><SectionHead label="Оборот подрядчиков" />
    {orders.length===0&&legacyEquipment.length===0?<EmptyState title="Заказов подрядчикам в проекте нет"/>:orders.map(order=>{const allReceived=order.lines.every(line=>!!line.receivedAt),allReturned=order.lines.every(line=>!!line.returnedAt);const receiptLabel=order.fulfillmentMode==="dry_rental"?"Забор у подрядчика и приёмка":"Приём от подрядчика";const receivedLabel=order.fulfillmentMode==="dry_rental"?"забрано и принято":"принято";const returnLabel=order.fulfillmentMode==="dry_rental"?"Завершить возврат подрядчику":"Завершить передачу подрядчику";const receiptCancelled=projectCancelled&&!order.receiptCompletedAt;return <Card key={order.id}><div className="row row--between"><div><p className="card__title">{order.name}</p><p className="card__subtitle">{contractorName(order.contractorId)} · {order.fulfillmentMode==="dry_rental"?"забираем сами":"доставляет подрядчик"}</p></div><Chip label={order.returnCompletedAt?"оборот закрыт":receiptCancelled?"проект отменён":order.receiptCompletedAt?"принято":"ожидает приёмки"} tone={order.returnCompletedAt?"ok":receiptCancelled?"neutral":order.receiptCompletedAt?"accent":"warn"}/></div><div className="stack" style={{gap:8,marginTop:12}}>{order.lines.map(line=><div className="lrow" key={line.id}><span><strong>{line.name}</strong><small>Количество: {line.qty}</small>{line.note&&<small>{line.note}</small>}</span>{!order.receiptCompletedAt&&!receiptCancelled?<label className="chip chip--neutral"><input type="checkbox" checked={!!line.receivedAt} disabled={!canManageTurnover||receive.isPending} onChange={e=>receive.mutate({orderId:order.id,lineId:line.id,active:e.target.checked})}/> {receivedLabel}</label>:!receiptCancelled?<label className="chip chip--neutral"><input type="checkbox" checked={!!line.returnedAt} disabled={!canManageTurnover||!!order.returnCompletedAt||returnLine.isPending} onChange={e=>returnLine.mutate({orderId:order.id,lineId:line.id,active:e.target.checked})}/> возвращено</label>:null}</div>)}</div>{canManageTurnover&&!receiptCancelled&&!order.receiptCompletedAt&&<Button block style={{marginTop:12}} disabled={!allReceived||completeReceipt.isPending} onClick={()=>completeReceipt.mutate({orderId:order.id})}>{receiptLabel} завершены</Button>}{canManageTurnover&&order.receiptCompletedAt&&!order.returnCompletedAt&&<Button block style={{marginTop:12}} disabled={!allReturned||completeReturn.isPending} onClick={()=>completeReturn.mutate({orderId:order.id})}>{returnLabel}</Button>}</Card>;})}
    {legacyEquipment.length>0&&<Card><p className="card__title">Оборудование из планирования</p><div className="stack" style={{gap:8,marginTop:10}}>{legacyEquipment.map(item=>{const received=!!item.receivedAt; const returned=!!item.returnedAt; return <div className="lrow" key={item.id}><span><strong>{item.name}</strong><small>{contractorName(item.contractorId)} · {item.qty} шт. · {returned?"возвращено":received?"принято, нужно вернуть":"ожидает приёмки"}</small></span>{!returned&&canManageTurnover&&(received?<Button variant="secondary" disabled={returnLegacyItem.isPending} onClick={()=>returnLegacyItem.mutate(item.id)}>Вернуть</Button>:<Button variant="secondary" disabled={projectCancelled||receiveLegacyItem.isPending} onClick={()=>receiveLegacyItem.mutate({id:item.id,received:true})}>Забрали</Button>)}</div>;})}</div></Card>}
    </>}
    {canViewFinance&&<><SectionHead label="Оплаты подрядчикам"/><ContractorPayments project={project} items={items} contractors={contractors} transactions={transactions} accounts={accounts} canManage={canManageFinance} createTransaction={createTransaction} money={money}/></>}
  </div>;
}

function OperationsTimingPanel({
  timings,
  mode,
  canSeeAll,
  onModeChange,
  people,
  currentUser,
}: {
  timings: Projects.TimingDTO[];
  mode: "all" | "me";
  canSeeAll: boolean;
  onModeChange: (mode: "all" | "me") => void;
  people: People.UserDTO[];
  currentUser: People.UserDTO | null;
}) {
  const sorted = [...timings].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const now = Date.now();
  const person = (userId: string) => userId === currentUser?.id ? currentUser : people.find(item => item.id === userId);

  return (
    <>
      {canSeeAll && (
        <div className="segmented-control operations-timing-mode" role="tablist" aria-label="Режим тайминга">
          <button type="button" className={mode === "all" ? "is-active" : ""} role="tab" aria-selected={mode === "all"} onClick={() => onModeChange("all")}>Полный тайминг</button>
          <button type="button" className={mode === "me" ? "is-active" : ""} role="tab" aria-selected={mode === "me"} onClick={() => onModeChange("me")}>Мой тайминг</button>
        </div>
      )}
      {sorted.length > 0 ? (
        <Card className="operations-timing-card">
          {sorted.map((timing, index) => {
            const startsAt = Date.parse(timing.startsAt);
            const endsAt = Date.parse(timing.endsAt);
            const state = endsAt < now ? "done" : startsAt <= now && endsAt >= now ? "now" : "upcoming";
            const assignees = timing.assigneeIds.map(person).filter((item): item is People.UserDTO => Boolean(item));
            return (
              <div className={`operations-timing-row operations-timing-row--${state}`} key={timing.id}>
                <div className="operations-timing-row__time">
                  <strong>{configuredTime(timing.startsAt)}</strong>
                  <span>{configuredTime(timing.endsAt)}</span>
                </div>
                <div className="operations-timing-row__content">
                  <strong>{timing.title}</strong>
                  {assignees.length > 0 && (
                    <div className="operations-timing-row__people" aria-label={assignees.map(item => personName(item, "")).join(", ")}>
                      {assignees.slice(0, 4).map(item => <Avatar key={item.id} initials={personInitials(item)} size={24} src={item.usePhotoAsAvatar ? item.photoUrl : null} />)}
                      {assignees.length > 4 && <Avatar initials={`+${assignees.length - 4}`} size={24} />}
                    </div>
                  )}
                </div>
                {state === "now" && <Chip label="сейчас" tone="info" />}
                {state === "done" && <Chip label="готово" tone="neutral" />}
                {index < sorted.length - 1 && <span className="operations-timing-row__separator" aria-hidden="true" />}
              </div>
            );
          })}
        </Card>
      ) : (
        <EmptyState title={mode === "me" ? "Вас нет в тайминге" : "Тайминг не заполнен"} />
      )}
    </>
  );
}

function OperationsFinancePanel({ project, canClientView, canClientManage, canPayrollView, canPayrollManage }: { project: Projects.ProjectDTO; canClientView: boolean; canClientManage: boolean; canPayrollView: boolean; canPayrollManage: boolean }) {
  const projectId = project.id;
  const navigate = useLegacyNavigate();
  const { can } = useSession();
  const qc = useQueryClient();
  const writeoff = useMutation({ mutationFn: () => api.post<Finance.ProjectInvoiceDTO>(`/api/projects/${projectId}/debt-writeoff`, {}), onSuccess: () => { void qc.invalidateQueries({ queryKey: ["projects"] }); void qc.invalidateQueries({ queryKey: ["finance"] }); void qc.invalidateQueries({ queryKey: ["apex"] }); } });
  const invoice = useProjectInvoice(projectId, canClientView && project.financeTracked), accounts = useAccounts(canClientManage || canPayrollManage), createTransaction = useCreateTransaction(), assignments = useAssignments(projectId), people = usePeople(canPayrollView || canClientManage), transactions = useTransactions(projectId, true, canClientManage || canPayrollView), setFinanceTracking = useSetProjectFinanceTracking();
  const activeTransactions = (transactions.data ?? []).filter(transaction => !transaction.voidedAt);
  const active = (assignments.data ?? []).filter(x => x.status === "added" || x.status === "accepted");
  const name = (id:string) => personName((people.data ?? []).find(x => x.id === id), id);
  const money = (value: number | null | undefined) => {
    const amount = Number(value);
    return `${(Number.isFinite(amount) ? amount : 0).toLocaleString("ru-RU", { maximumFractionDigits: 2 })} €`;
  };
  return <>
    <SectionHead label="Финансы проекта" />
    <Card><div className="row row--between"><div><p className="card__title">{project.financeTracked ? "Финансы учитываются" : "Финансы не учитываются"}</p><p className="card__subtitle">{project.financeTracked ? "Проект участвует в долгах клиентов и подрядчиков" : "Исключён из долгов и не блокирует завершение"}</p></div>{canClientManage && <Button variant="secondary" disabled={setFinanceTracking.isPending} onClick={() => setFinanceTracking.mutate({ id: projectId, financeTracked: !project.financeTracked })}>{project.financeTracked ? "Не учитывать" : "Включить учёт"}</Button>}</div></Card>
    {!project.financeTracked && <ProjectTransactionList transactions={transactions.data ?? []} accounts={accounts.data ?? []} people={people.data ?? []} canClientManage={canClientManage} canPayrollManage={canPayrollManage} />}
    {project.financeTracked && <>
    {canClientView && <Card>
      <div className="row row--between">
        <div><p className="card__subtitle">Счёт</p><p className="card__title">{money(invoice.data?.invoiceEUR ?? 0)}</p></div>
        <div><p className="card__subtitle">Получено</p><p className="card__title">{money(invoice.data?.paidEUR ?? 0)}</p></div>
        {(invoice.data?.writtenOffEUR ?? 0) > 0 && <div><p className="card__subtitle">Списано</p><p className="card__title">{money(invoice.data?.writtenOffEUR)}</p></div>}
        <div><p className="card__subtitle">{(invoice.data?.dueEUR ?? 0) >= 0 ? "Осталось" : "Переплата"}</p><p className="card__title">{money(Math.abs(invoice.data?.dueEUR ?? 0))}</p></div>
      </div>
      {(invoice.data?.rentalLines.filter(clientInvoiceLineVisible).length ?? 0) > 0 && <div className="stack" style={{ marginTop: 10, gap: 6 }}>
        {invoice.data!.rentalLines.filter(clientInvoiceLineVisible).map(line => <div className="row row--between" key={line.refId}><span>{line.label} · {line.qty}{line.periods > 1 ? ` × ${line.periods} дн.` : ""}</span><strong>{money(line.amountEUR)}</strong></div>)}
      </div>}
      {can("finance.view", "finance.manage") && <Button block variant="secondary" className="operations-finance__invoice-action" onClick={() => navigate(`/projects/${projectId}/invoice`)}>Открыть смету и PDF</Button>}
      {canClientManage && <PaymentComposer accounts={accounts.data ?? []} label="Оплата клиента" pending={createTransaction.isPending} onPay={(account, amount) => createTransaction.mutate({ accountId: account.id, projectId, kind: "income", category: (invoice.data?.paidEUR ?? 0) > 0 ? "debt_settlement" : "prepayment", amount, currency: account.currency, note: "Оплата клиента из Operations" }, { onSuccess: () => invoice.refetch() })} />}
      {can("operations.finance.writeoff") && (invoice.data?.dueEUR ?? 0) > 0.005 && <Button block variant="secondary" disabled={writeoff.isPending} onClick={() => { if (window.confirm(`Списать долг клиента ${money(invoice.data?.dueEUR)} без поступления на счёт?`)) writeoff.mutate(); }}>Списать долг</Button>}
      {writeoff.error && <p role="alert">{String(writeoff.error)}</p>}
    </Card>}
    {canPayrollView && <Card><p className="card__title">Выплаты команде</p><div className="stack" style={{marginTop:10}}>{active.map(assignment => {
      const due = assignment.rateEUR ?? 0;
      const recorded = activeTransactions.filter(transaction => transaction.assignmentId === assignment.id && transaction.kind === "expense").reduce((sum, transaction) => sum + transaction.amountEUR, 0);
      const paid = Math.max(Number.isFinite(Number(assignment.paidEUR)) ? Number(assignment.paidEUR) : 0, recorded);
      const rest = Math.max(0, due - paid);
      return <div className="stack" style={{ gap: 6 }} key={assignment.id}><div className="row row--between"><div><p>{name(assignment.userId)} · {assignment.roleNote ?? "Роль"}</p><p className="card__subtitle">ставка {money(due)} · выплачено {money(paid)}{rest ? ` · осталось ${money(rest)}` : ""}</p></div><label className="chip chip--neutral"><input type="checkbox" checked={due <= 0 || rest <= 0.005} readOnly /> оплачено</label></div>{canPayrollManage && due > 0 && rest > 0.005 && <PaymentComposer accounts={accounts.data ?? []} label="Выплата" max={rest} pending={createTransaction.isPending} onPay={(account, amount) => createTransaction.mutate({ accountId: account.id, projectId, assignmentId: assignment.id, kind: "expense", category: "salary", amount, currency: account.currency, note: `Выплата ${name(assignment.userId)} · ${assignment.roleNote ?? "роль"}` })} />}</div>;
    })}</div></Card>}
    <ProjectTransactionList transactions={transactions.data ?? []} accounts={accounts.data ?? []} people={people.data ?? []} canClientManage={canClientManage} canPayrollManage={canPayrollManage} />
    </>}
  </>;
}

function PaymentComposer({ accounts, label, max, pending, onPay }: { accounts: Finance.AccountDTO[]; label: string; max?: number; pending: boolean; onPay: (account: Finance.AccountDTO, amount: number) => void }) {
  const [accountId, setAccountId] = useState(""), [amount, setAmount] = useState("");
  const account = accounts.find(item => item.id === accountId) ?? accounts[0];
  const limit = account?.currency === "EUR" ? max : undefined;
  const value = Math.min(limit ?? Number.POSITIVE_INFINITY, Math.max(0, Number(amount) || 0));
  return <div className="row"><Select value={account?.id ?? ""} onChange={event => setAccountId(event.target.value)} options={accounts.map(item => ({ value: item.id, label: `${item.name} · ${item.currency}` }))} /><Input type="number" min="0" max={limit} value={amount} onChange={event => setAmount(event.target.value)} placeholder={`${label}${account ? `, ${account.currency}` : ""}`} /><Button variant="secondary" disabled={!account || value <= 0 || pending} onClick={() => { onPay(account!, value); setAmount(""); }}>{label}</Button></div>;
}

function ContractorPayments({ project, items, contractors, transactions, accounts, canManage, createTransaction, money }: { project: Projects.ProjectDTO; items: Projects.ContractorItemDTO[]; contractors: Equipment.ContractorDTO[]; transactions: Finance.TransactionDTO[]; accounts: Finance.AccountDTO[]; canManage: boolean; createTransaction: ReturnType<typeof useCreateTransaction>; money: (value: number | null | undefined) => string }) {
  const projectId = project.id;
  const days = project.rentalDays ?? projectRentalDays(project.startsAt, project.endsAt);
  const contractorIds = [...new Set(items.map(item => item.contractorId))];
  if (!contractorIds.length) return null;
  return <Card><p className="card__title">Оплата подрядчиков</p><div className="stack" style={{ marginTop: 10 }}>{contractorIds.map(contractorId => {
    const due = items.filter(item => item.contractorId === contractorId && !item.sitePlanningOnly && !item.financialsHidden).reduce((sum, item) => sum + item.costEUR * item.qty * (item.pricingMode === "per_day" ? days : 1), 0);
    const paid = transactions.filter(transaction => transaction.contractorId === contractorId && transaction.kind === "expense").reduce((sum, transaction) => sum + transaction.amountEUR, 0);
    const rest = Math.max(0, due - paid);
    const contractorName = contractors.find(contractor => contractor.id === contractorId)?.name ?? "Подрядчик";
    return <div className="stack" style={{ gap: 6 }} key={contractorId}><div className="row row--between"><div><p>{contractorName}</p><p className="card__subtitle">к оплате {money(due)} · выплачено {money(paid)}{rest ? ` · осталось ${money(rest)}` : ""}</p></div><Chip label={rest <= 0.005 ? "оплачено" : "не оплачено"} tone={rest <= 0.005 ? "ok" : "warn"} /></div>{canManage && rest > 0.005 && <PaymentComposer accounts={accounts} label="Оплатить" max={rest} pending={createTransaction.isPending} onPay={(account, amount) => createTransaction.mutate({ accountId: account.id, projectId, contractorId, kind: "expense", category: "other", amount, currency: account.currency, note: `Оплата подрядчику ${contractorName}` })} />}</div>;
  })}</div></Card>;
}

function ProjectTransactionList({ transactions, accounts, people, canClientManage, canPayrollManage }: { transactions: Finance.TransactionDTO[]; accounts: Finance.AccountDTO[]; people: People.UserDTO[]; canClientManage: boolean; canPayrollManage: boolean }) {
  const update = useUpdateTransaction(), voidTx = useVoidTransaction();
  if (!transactions.length) return <EmptyState title="Транзакций по проекту пока нет" />;
  const accountName = (id: string) => accounts.find(account => account.id === id)?.name ?? "Неизвестный счёт";
  const actorName = (id: string | null) => id ? personName(people.find(person => person.id === id), id.slice(0, 8)) : "Система";
  return <details><summary className="btn btn--ghost">Транзакции · {transactions.length}</summary><div className="stack" style={{ marginTop: 8 }}>{transactions.map(transaction => {
    const canManage=!transaction.backdated&&(transaction.category==="salary"?canPayrollManage:canClientManage);
    return <TransactionEditor key={transaction.id} transaction={transaction} accounts={accounts} accountName={accountName} actorName={actorName} canManage={canManage} pending={update.isPending || voidTx.isPending} onSave={input => update.mutate({ id: transaction.id, input })} onVoid={() => { if (confirm("Отменить эту оплату? Баланс счёта и итог проекта будут пересчитаны.")) voidTx.mutate(transaction.id); }} />;
  })}</div></details>;
}

function TransactionEditor({ transaction, accounts, accountName, actorName, canManage, pending, onSave, onVoid }: { transaction: Finance.TransactionDTO; accounts: Finance.AccountDTO[]; accountName: (id: string) => string; actorName: (id: string | null) => string; canManage: boolean; pending: boolean; onSave: (input: Finance.UpdateTransactionInput) => void; onVoid: () => void }) {
  const [editing, setEditing] = useState(false), [accountId, setAccountId] = useState(transaction.accountId), [amount, setAmount] = useState(String(transaction.amount)), [note, setNote] = useState(transaction.note ?? "");
  const selectedAccount = accounts.find(account => account.id === accountId);
  return <Card style={transaction.voidedAt ? { opacity: 0.55 } : undefined}><div className="row row--between"><div><p className="card__title">{transaction.note || (transaction.kind === "income" ? "Оплата клиента" : "Выплата")}</p><p className="card__subtitle">{transaction.backdated?Finance.transactionEffectiveDate(transaction):dateTime(Finance.transactionEffectiveAt(transaction))}{transaction.backdated?" · задним числом; записано "+dateTime(transaction.createdAt):""} · {accountName(transaction.accountId)} · внёс {actorName(transaction.createdByUserId)}{transaction.updatedAt ? ` · изменил ${actorName(transaction.updatedByUserId)}` : ""}{transaction.voidedAt ? ` · отменил ${actorName(transaction.voidedByUserId)}` : ""}</p></div><strong style={{ color: transaction.kind === "income" ? "var(--ok)" : "var(--danger)" }}>{transaction.kind === "income" ? "+" : "−"}{transaction.amount.toLocaleString("ru-RU")} {transaction.currency}</strong></div>{editing && !transaction.voidedAt && <div className="stack" style={{ marginTop: 8 }}><Select value={accountId} onChange={event => setAccountId(event.target.value)} options={accounts.map(account => ({ value: account.id, label: `${account.name} · ${account.currency}` }))} /><Input type="number" min="0.01" value={amount} onChange={event => setAmount(event.target.value)} placeholder={selectedAccount?.currency ?? transaction.currency} /><p className="card__subtitle">При смене валюты сумма пересчитывается по текущему курсу выбранного счёта.</p><Input value={note} onChange={event => setNote(event.target.value)} placeholder="Комментарий" /><div className="row"><Button disabled={pending || !(Number(amount) > 0)} onClick={() => { onSave({ accountId, amount: Number(amount), note: note.trim() || null }); setEditing(false); }}>Сохранить</Button><Button variant="ghost" onClick={() => setEditing(false)}>Отмена</Button></div></div>}{canManage && !transaction.voidedAt && !editing && <div className="row" style={{ marginTop: 8 }}><Button variant="ghost" onClick={() => setEditing(true)}>Изменить</Button><Button variant="ghost" disabled={pending} onClick={onVoid}>Отменить оплату</Button></div>}</Card>;
}

function avatarUrl(user: People.UserDTO | null | undefined): string | null {
  return user?.usePhotoAsAvatar ? user.photoUrl : null;
}

function StageHistory({
  events,
  people,
  currentUser,
}: {
  events: Projects.ProjectOperationEventDTO[];
  people: People.UserDTO[];
  currentUser: People.UserDTO | null;
}) {
  if (events.length === 0) return null;
  const peopleById = new Map(people.map((person) => [person.id, person]));
  const actorName = (actorId: string | null) => {
    if (!actorId) return "Система";
    if (actorId === currentUser?.id) return personName(currentUser, "Вы");
    return personName(peopleById.get(actorId), "Кто-то");
  };
  return (
    <>
      <SectionHead label="История" meta={`${events.length}`} />
      <Card>
        <div className="stack">
          {events.slice(0, 5).map((event) => (
            <div key={event.id} className="row row--between">
              <div style={{ minWidth: 0 }}>
                <p className="card__title" style={{ fontSize: 15 }}>
                  {event.fromStage ? `${stageLabel[event.fromStage]} → ${stageLabel[event.toStage]}` : stageLabel[event.toStage]}
                </p>
                <p className="card__subtitle">{dateTime(event.createdAt)} · {actorName(event.actorId)}</p>
              </div>
              <Chip label="этап" tone="neutral" />
            </div>
          ))}
        </div>
      </Card>
    </>
  );
}

const progressStageLabels: Record<TrackedEquipmentStage, string> = {
  prep: "В зоне забора",
  pickup: "Забрано",
  delivery: "Доставлено",
  mount: "Монтаж отмечен",
  dismantle: "Собрано",
  return: "Возвращено",
};

export function StageProgressCard({ stage, owned, supplier, supplierUnavailable, onOpenContractors }: {
  stage: TrackedEquipmentStage;
  owned: EquipmentProgress | null;
  supplier: EquipmentProgress | null;
  supplierUnavailable: boolean;
  onOpenContractors: () => void;
}) {
  if (!owned?.total && !supplier?.total && !supplierUnavailable) return null;
  const done = (owned?.done ?? 0) + (supplier?.done ?? 0);
  const total = (owned?.total ?? 0) + (supplier?.total ?? 0);
  const label = progressStageLabels[stage];
  const completeData = owned !== null && !supplierUnavailable;
  return <Card className="operations-equipment-progress">
    <div className="row row--between">
      <p className="card__title">Прогресс по оборудованию</p>
      {completeData && total > 0 && <strong>{done} из {total}</strong>}
    </div>
    {completeData && total > 0 && <progress aria-label={`Прогресс по оборудованию · ${stageLabel[stage]}`} max={total} value={done} />}
    <div className="row operations-equipment-progress__details">
      {!!owned?.total && <span>Свой склад: {label.toLowerCase()} {owned.done} из {owned.total}</span>}
      {!!supplier?.total && <span>Подряд: {stage === "return" ? "возвращено" : "принято"} {supplier.done} из {supplier.total}</span>}
      {!!supplier?.total && <button type="button" className="operations-equipment-progress__link" onClick={onOpenContractors}>Открыть подряд</button>}
      {supplierUnavailable && <span>Данные по подряду пока недоступны</span>}
    </div>
  </Card>;
}

function StageEquipmentPanel({ projectId, projectName, venueId, stage, supplierProgress, supplierProgressUnavailable, onOpenContractors, canCompleteTurnover, turnoverPending, turnoverError, onCompleteTurnover }: {
  projectId: string;
  projectName: string;
  venueId: string | null;
  stage: Projects.ProjectChecklistGroup;
  supplierProgress: EquipmentProgress | null;
  supplierProgressUnavailable: boolean;
  onOpenContractors: () => void;
  canCompleteTurnover: boolean;
  turnoverPending: boolean;
  turnoverError: unknown;
  onCompleteTurnover: () => void;
}) {
  const navigate = useLegacyNavigate();
  const { can, user } = useSession();
  const reservations = useReservations(projectId);
  const models = useEquipmentModels();
  const units = useAllUnits();
  const warehouses = useWarehouses();
  const venues = useProjectVenues();
  const marks = useOperationUnitMarks(projectId);
  const setMark = useSetOperationUnitMark(projectId);
  const clearMark = useClearOperationUnitMark(projectId);
  const bulkMark = useBulkOperationUnitMark(projectId);
  const bulkEvents = useOperationBulkMarkEvents(projectId);
  const changeStatus = useChangeStatus();
  const markBroken = useMarkBrokenUnit(projectId);
  const issueUnits = useIssueResolvedUnits();
  const returnUnits = useReturnUnits();
  const relocateReturnedUnit = useRelocateReturnedUnit(projectId);
  const reverseReturn = useReverseReturnedUnit(projectId);
  const journal = useProjectEquipmentJournal(projectId);
  const issueQuantity = useIssueProjectQuantity();
  const setPackedQuantity = useSetOperationPackedQuantity(projectId);
  const returnQuantity = useReturnProjectQuantity();
  const canMarkStatus = can("warehouse.unit.status");
  const [returnLocationByUnit, setReturnLocationByUnit] = useState<Record<string,string>>({});
  const [quantityLocationByModel, setQuantityLocationByModel] = useState<Record<string,string>>({});
  const [issueWarehouseByModel, setIssueWarehouseByModel] = useState<Record<string,string>>({});
  const [actualUnitIdsByReservation, setActualUnitIdsByReservation] = useState<Record<string, string[]>>({});
  const [actualQuantityByModel, setActualQuantityByModel] = useState<Record<string, string>>({});
  const [packingDraft, setPackingDraft] = useState<Record<string, string | undefined>>({});
  const [bulkPreview, setBulkPreview] = useState<Projects.BulkOperationUnitMarkResult | null>(null);
  const [bulkSelected, setBulkSelected] = useState<string[]>([]);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const qc=useQueryClient();
  const canReconcile=can("operations.quantity_reconcile")&&can("warehouse.issue");
  const [reconcile,setReconcile]=useState<{needId:string;modelId:string;warehouseId:string;qty:number;stock:Equipment.ModelStockDTO;requestId:string}|null>(null);
  const [reconcileReason,setReconcileReason]=useState("");
  const [physicallyConfirmed,setPhysicallyConfirmed]=useState(false);
  const [reconcileError,setReconcileError]=useState<string|null>(null);
  const [returnQuantityDraft,setReturnQuantityDraft]=useState<Record<string,string>>({});
  const reconcileIssue=useMutation({mutationFn:(input:{modelId:string;warehouseId:string;qty:number;expectedTotal:number;expectedAvailable:number;confirmedPhysicalQuantity:number;reason:string;requestId:string})=>api.post(`/api/projects/${projectId}/reconcile-quantity-issue`,input),onSuccess:()=>{setReconcile(null);setReconcileError(null);qc.invalidateQueries({queryKey:["projects"]});qc.invalidateQueries({queryKey:["equipment"]});qc.invalidateQueries({queryKey:["apex"]});},onError:error=>setReconcileError(String(error))});
  const issueCounted=(needId:string,modelId:string,warehouseId:string,qty:number,onSuccess?:()=>void)=>{
    setReconcile(null);setReconcileError(null);
    issueQuantity.mutate({projectId,modelId,warehouseId,qty},{onSuccess,onError:async()=>{
      if (!canReconcile) return;
      try {
        const stock=await api.get<Equipment.ModelStockDTO>(`/api/equipment/models/${modelId}/stock?warehouseId=${warehouseId}`);
        if(stock.inStock<0||stock.inStock>=qty)return;
        setReconcile({needId,modelId,warehouseId,qty,stock,requestId:crypto.randomUUID()});setReconcileReason("");setPhysicallyConfirmed(false);
      } catch(error){setReconcileError(String(error));}
    }});
  };
  if (stage === "show") return null;

  const modelName = (modelId: string) => {
    const model = models.data?.find((item) => item.id === modelId);
    return model?.name ?? modelId;
  };
  const venue = (venues.data ?? []).find((item) => item.id === venueId);
  const venueWarehouse = (warehouses.data ?? []).find((item) => item.placeId === venueId);
  const venueLocationValue = venueId ? venueWarehouse?.id ?? `venue:${venueId}` : null;
  const defaultWarehouseId = (warehouses.data ?? []).find((warehouse) => warehouse.isDefault)?.id ?? (warehouses.data ?? [])[0]?.id ?? "";
  const returnLocationOptions = [
    ...(venue && venueLocationValue ? [{ value: venueLocationValue, label: `Оставить на площадке: ${venue.name}` }] : []),
    ...(warehouses.data ?? []).filter((warehouse) => !venueId || warehouse.placeId !== venueId).map((warehouse) => ({ value: warehouse.id, label: `Вернуть: ${warehouse.name}` })),
  ];
  const activeWarehouseOptions = (warehouses.data ?? []).map((warehouse) => ({ value: warehouse.id, label: `Склад: ${warehouse.name}` }));
  const returnInput = (location: string) => location.startsWith("venue:") ? { venueId: location.slice(6) } : { warehouseId: location };
  const unitById = new Map((units.data ?? []).map((unit) => [unit.id, unit]));
  const marksByUnit = new Map<string, Projects.OperationUnitMarkDTO[]>();
  const invalidPickupMarks=new Set<string>();
  for (const mark of (marks.data ?? []).filter((item) => item.stage === stage)) {
    const physical=unitById.get(mark.unitId);
    if(stage==="pickup"&&mark.status==="picked" && !(physical?.status==="on_project"&&physical.currentProjectId===projectId||physical?.status==="installed"&&!physical.currentProjectId&&physical.installedVenueId===venueId)) { invalidPickupMarks.add(mark.unitId); continue; }
    if (!marksByUnit.has(mark.unitId)) marksByUnit.set(mark.unitId, []);
    marksByUnit.get(mark.unitId)!.push(mark);
  }
  const warehouseName = (warehouseId: string | null | undefined) =>
    (warehouses.data ?? []).find((w) => w.id === warehouseId)?.name ?? "Склад ?";
  const reservedRows = (reservations.data ?? []).flatMap((reservation) =>
    reservation.resolvedUnitIds.map((unitId) => ({ key: `${reservation.id}:${unitId}`, modelId: reservation.modelId, unit: unitById.get(unitId), isReserve: reservation.isReserve }))
  ).filter((row) => !row.unit || isUnitVisibleForProject(row.unit, { venueId }));
  const reservedUnitIds = new Set(reservedRows.map((row) => row.unit?.id).filter(Boolean));
  const assignedUnitIds = new Set((reservations.data ?? []).flatMap((reservation) => reservation.resolvedUnitIds));
  // Also show units that were issued without being resolved into a reservation.
  // This is what makes legacy rentals such as Space X Wedding returnable again.
  const issuedExtras = (units.data ?? []).filter((unit) => unit.status === "on_project" && unit.currentProjectId === projectId && !reservedUnitIds.has(unit.id)).map((unit) => ({ key: `issued:${unit.id}`, modelId: unit.modelId, unit, isReserve: false }));
  const resolved = [...reservedRows, ...issuedExtras];
  const byWarehouse = new Map<string, { warehouseId: string | null; isReserve: boolean; rows: typeof resolved }>();
  for (const row of resolved) {
    const key = `${row.isReserve ? "reserve" : "main"}:${row.unit?.warehouseId ?? "none"}`;
    if (!byWarehouse.has(key)) byWarehouse.set(key, { warehouseId: row.unit?.warehouseId ?? null, isReserve: row.isReserve, rows: [] });
    byWarehouse.get(key)!.rows.push(row);
  }
  const serialModelIds = new Set((models.data ?? []).filter((model) => model.trackingMode === "serial").map((model) => model.id));
  const modelById = new Map((models.data ?? []).map((model) => [model.id, model]));
  const visibleResolvedCount = (reservation: Projects.ReservationDTO) => reservation.resolvedUnitIds.filter((unitId) => {
    const unit = unitById.get(unitId);
    return !unit || isUnitVisibleForProject(unit, { venueId });
  }).length;
  const planningUnresolved = (reservations.data ?? []).filter((reservation) => serialModelIds.has(reservation.modelId) && (modelById.get(reservation.modelId)?.effectiveReservationAssignmentMode ?? "planning") === "planning" && visibleResolvedCount(reservation) < reservation.qty);
  const operationsReservations = (reservations.data ?? []).filter((reservation) => serialModelIds.has(reservation.modelId) && modelById.get(reservation.modelId)?.effectiveReservationAssignmentMode === "operations");
  const quantityNeeds = (reservations.data ?? [])
    .filter((reservation) => !serialModelIds.has(reservation.modelId))
    .sort((a, b) => Number(a.isReserve) - Number(b.isReserve));
  const prepQuantityNeeds = quantityNeeds.filter(need => modelById.get(need.modelId)?.effectiveReservationAssignmentMode === "operations");
  const quantityOutstanding = (modelId: string) => Math.max(0, (journal.data ?? []).filter((entry) => entry.modelId === modelId).reduce((total, entry) =>
    total + (entry.action === "issued" ? entry.qty ?? 0 : entry.action === "returned" || entry.action === "return_incomplete" ? -(entry.qty ?? 0) : 0), 0));
  const title =
    stage === "return"
      ? "Вернуть"
      : stage === "dismantle"
        ? "Собрать"
        : stage === "mount"
          ? "Монтаж"
          : stage === "delivery"
            ? "Доставка"
            : stage === "pickup"
              ? "Забрать"
              : "Собрать";
  const actions = stageMarkActions[stage] ?? [];
  const progressDataAvailable = reservations.data !== undefined && models.data !== undefined && units.data !== undefined &&
    marks.data !== undefined && (stage !== "pickup" && stage !== "return" || journal.data !== undefined);
  const planSerial = (reservations.data ?? []).reduce((count, row) => count + (serialModelIds.has(row.modelId) ? row.qty : 0), 0);
  const progressSerial = resolved.flatMap(row => row.unit ? [{ id: row.unit.id, isReserve: row.isReserve,
    statuses: (marksByUnit.get(row.unit.id) ?? []).map(mark => mark.status) }] : []);
  // Returning only makes sense for equipment actually issued. Include returned legacy extras,
  // even after the unit itself leaves this project's list of currently issued units.
  const currentIssuedIds = new Set((units.data ?? []).filter(unit => unit.status === "on_project" && unit.currentProjectId === projectId).map(unit => unit.id));
  const returnMovements = new Map<string, Equipment.JournalEntryDTO>();
  const ambiguousReturnMovements = new Set<string>();
  if (stage === "return") {
    for (const entry of journal.data ?? []) {
      if (!entry.unitId || !["issued", "returned", "return_incomplete", "return_reversed", "replacement_detached"].includes(entry.action)) continue;
      const previous = returnMovements.get(entry.unitId);
      if (previous && Date.parse(entry.at) === Date.parse(previous.at) && previous.id !== entry.id) ambiguousReturnMovements.add(entry.unitId);
      if (!previous || Date.parse(entry.at) > Date.parse(previous.at)) returnMovements.set(entry.unitId, entry);
    }
  }
  const returnSerialIds = new Set([...currentIssuedIds, ...returnMovements.keys(), ...(marks.data ?? []).filter(mark =>
    (mark.stage === "pickup" && mark.status === "picked") || (mark.stage === "return" && mark.status === "returned"),
  ).map(mark => mark.unitId)]);
  const currentReturnExpected = new Set([...assignedUnitIds, ...currentIssuedIds, ...(marks.data ?? []).filter(mark =>
    (mark.stage === "pickup" && mark.status === "picked") || (mark.stage === "return" && mark.status === "returned"),
  ).map(mark => mark.unitId)]);
  const returnSerial = [...returnSerialIds].filter(unitId =>
    ambiguousReturnMovements.has(unitId) ||
    !isResolvedReplacementDetachment(projectId, unitById.get(unitId), currentReturnExpected.has(unitId), returnMovements.get(unitId))
  ).map(unitId => {
    const movement = returnMovements.get(unitId);
    const statuses = (marksByUnit.get(unitId) ?? []).map(mark => mark.status);
    // A partial-return entry for a returned serial moves it to stock. Missing items have no destination status.
    if (!statuses.includes("returned") &&
      (movement?.action === "returned" || (movement?.action === "return_incomplete" && movement.toStatus === "in_stock"))) statuses.push("returned");
    return { id: unitId, isReserve: false, statuses };
  });
  const ownedProgress = progressDataAvailable
    ? warehouseProgress(stage, stage === "return" ? returnSerial : progressSerial,
      stage === "return" ? 0 : planSerial + issuedExtras.filter(row => !!row.unit && !assignedUnitIds.has(row.unit.id)).length,
      quantityNeeds, journal.data ?? [], prepQuantityNeeds)
    : null;
  const markUnit = (unitId: string, status: Projects.OperationUnitMarkStatus, active: boolean, note?: string | null) => {
    if (stage === "return" && status === "returned" && active) {
      reverseReturn.mutate({ unitId });
      return;
    }
    if (active) {
      clearMark.mutate({ stage, unitId, status });
      return;
    }
    const unit = unitById.get(unitId);
    if (stage === "return" && status === "returned" && unit?.status === "on_project") {
      const location = returnLocationByUnit[unitId] || defaultWarehouseId;
      returnUnits.mutate({ projectId, returnedUnitIds: [unitId], expectedUnitIds: [unitId], ...returnInput(location) }, { onSuccess: () => setMark.mutate({ stage, unitId, status }) });
      return;
    }
    if (status === "broken" && canMarkStatus) {
      const problem = note?.trim();
      if (!problem) return;
      markBroken.mutate({ unitId, stage, problem });
      return;
    }
    setMark.mutate({ stage, unitId, status, note });
    if (status === "lost" && canMarkStatus) {
      changeStatus.mutate({ id: unitId, status: "lost", note: `Демонтаж · ${projectId}` });
    }
  };
  const bulkableStage = stage === "delivery" || stage === "mount" || stage === "dismantle" ? stage : null;
  const bulkStatus = stage === "delivery" ? "delivered" : stage === "mount" ? "mounted" : stage === "dismantle" ? "collected" : null;
  const bulkMarkAll = async () => {
    if (!bulkableStage || !bulkStatus) return;
    const ids = resolved.map(row => row.unit?.id).filter((id): id is string => Boolean(id));
    if (!ids.length) return;
    setBulkError(null);
    try {
      const preview = await bulkMark.mutateAsync({ stage: bulkableStage, status: bulkStatus, unitIds: ids, confirm: false });
      setBulkPreview(preview);
      setBulkSelected(preview.candidateUnitIds);
    } catch (error) {
      setBulkError(String(error));
    }
  };
  const confirmBulkMark = async () => {
    if (!bulkPreview || !bulkableStage || !bulkStatus) return;
    setBulkError(null);
    try {
      await bulkMark.mutateAsync({ stage: bulkableStage, status: bulkStatus, unitIds: resolved.map(row => row.unit?.id).filter((id): id is string => Boolean(id)), previewCandidateUnitIds: bulkPreview.candidateUnitIds, expectedCandidateUnitIds: bulkSelected, confirm: true });
      setBulkPreview(null);
      setBulkSelected([]);
    } catch (error) {
      setBulkError(String(error));
    }
  };

  const returnDataSettled = [reservations, units, marks, journal].every(query => query.isSuccess && !query.isFetching) &&
    !returnUnits.isPending && !setMark.isPending && !clearMark.isPending && !returnQuantity.isPending && !reverseReturn.isPending;
  const returnCompletion = stage === "return" && returnDataSettled
    ? confirmedWarehouseReturn(projectId, reservations.data!.flatMap(row => row.resolvedUnitIds), units.data!, marks.data!, journal.data!)
    : null;
  return (
    <>
      {stage === "return" && canCompleteTurnover && user?.id && <WarehouseTurnoverPrompt key={`${user.id}:${projectId}`} projectId={projectId} userId={user.id} completion={returnCompletion} pending={turnoverPending} error={turnoverError} onComplete={onCompleteTurnover} />}
      <StageProgressCard stage={stage} owned={ownedProgress} supplier={supplierProgress} supplierUnavailable={supplierProgressUnavailable} onOpenContractors={onOpenContractors} />
      <div className="row row--between" style={{ gap: 8 }}>
        <SectionHead label="По приборам" meta={title} />
        {can("operations.bulk_mark") && bulkableStage && <Button variant="secondary" disabled={bulkMark.isPending || !resolved.some(row => row.unit)} onClick={() => void bulkMarkAll()}>Отметить все</Button>}
      </div>
      {bulkPreview && <Card>
        <p className="card__title">Предпросмотр: {bulkPreview.marked} из {bulkPreview.requested}</p>
        <p className="card__subtitle">Снимите приборы, которые не нужно отмечать. Резерв, уже отмеченные и недоступные приборы исключены автоматически.</p>
        <div className="stack" style={{ marginTop: 8 }}>{bulkPreview.candidates.map(candidate => <label key={candidate.unitId} className="row"><input type="checkbox" checked={bulkSelected.includes(candidate.unitId)} onChange={event => setBulkSelected(current => event.target.checked ? [...current, candidate.unitId] : current.filter(id => id !== candidate.unitId))} /><span>{candidate.modelName} · {candidate.assetTag}</span></label>)}</div>
        {bulkPreview.skipped.length > 0 && <ul className="card__subtitle">{bulkPreview.skipped.map(item => <li key={item.unitId}>{item.unitId.slice(0, 8)} — {item.reason}</li>)}</ul>}
        {bulkError && <p role="alert" style={{ color: "var(--danger)" }}>{bulkError}</p>}
        <div className="row" style={{ marginTop: 10 }}><Button disabled={bulkMark.isPending || bulkSelected.length === 0} onClick={() => void confirmBulkMark()}>Подтвердить {bulkSelected.length}</Button><Button variant="ghost" onClick={() => { setBulkPreview(null); setBulkSelected([]); }}>Отмена</Button></div>
      </Card>}
      {bulkError && !bulkPreview && <p role="alert" style={{ color: "var(--danger)" }}>{bulkError}</p>}
      {(bulkEvents.data?.length ?? 0) > 0 && <details><summary className="btn btn--ghost">Журнал массовых отметок · {bulkEvents.data!.length}</summary><div className="stack" style={{ marginTop: 8 }}>{bulkEvents.data!.slice(0, 10).map(event => <p className="card__subtitle" key={event.id}>{dateTime(event.createdAt)} · {stageLabel[event.stage]} · {event.status} · {event.unitIds.length} приборов · {event.actorId?.slice(0, 8) ?? "система"}</p>)}</div></details>}
      {reconcileError && !reconcile && <p role="alert">{reconcileError}</p>}
      <div className="stack">
        {reservations.isLoading || models.isLoading || units.isLoading || warehouses.isLoading || venues.isLoading || marks.isLoading || journal.isLoading ? (
          <Loading />
        ) : marks.error ? (
          <ErrorState error={marks.error} onRetry={marks.refetch} />
        ) : resolved.length === 0 && planningUnresolved.length === 0 && operationsReservations.length === 0 && quantityNeeds.length === 0 ? (
          <EmptyState title="Список пуст" />
        ) : (
          <>
            {[...byWarehouse.entries()].map(([groupKey, group]) => (
              <Card key={groupKey} className={group.isReserve ? "operations-reserve-card" : undefined}>
                <div className="row row--between">
                  <div><p className="card__title">{group.isReserve ? "Эксплуатационный запас" : warehouseName(group.warehouseId)}</p>{group.isReserve && <p className="card__subtitle operations-reserve-card__warning">Не подключать без необходимости · {warehouseName(group.warehouseId)}</p>}</div>
                  <Chip label={group.isReserve ? `ЗАПАС · ${group.rows.length}` : `${group.rows.length}`} tone={group.isReserve ? "warn" : "neutral"} />
                </div>
                <div className="stack" style={{ marginTop: 10 }}>
                  {group.rows.map(({ key, modelId, unit, isReserve }) => {
                    const unitMarks = unit ? (marksByUnit.get(unit.id) ?? []) : [];
                    const alreadyReturned = unitMarks.some((mark) => mark.status === "returned");
                    const unitReturnLocations = alreadyReturned ? activeWarehouseOptions : returnLocationOptions;
                    const selectedLocation = unit ? (returnLocationByUnit[unit.id] || (alreadyReturned ? unit.warehouseId : defaultWarehouseId) || "") : "";
                    return (
                    <UnitStageRow
                      key={key}
                      unit={unit}
                      modelName={modelName(modelId)}
                      isReserve={isReserve}
                      marks={unitMarks}
                      invalidPickup={!!unit&&invalidPickupMarks.has(unit.id)}
                      actions={isReserve && stage === "mount" ? [
                        { status: "held_in_reserve", label: "○", tone: "warn" },
                        { status: "mounted", label: "✓", tone: "ok" },
                      ] : actions}
                      kitComponents={(models.data?.find((model) => model.id === modelId)?.requiredComponentModelIds ?? []).map((componentId) => ({ id: componentId, name: modelName(componentId) }))}
                      disabled={setMark.isPending || clearMark.isPending || changeStatus.isPending || markBroken.isPending || issueUnits.isPending || returnUnits.isPending || relocateReturnedUnit.isPending || reverseReturn.isPending}
                      onOpen={() => unit && navigate(`/warehouse/units/${unit.id}`, { state: { from: `/operations/projects/${projectId}` } })}
                      onMark={(status, active, note) => unit && markUnit(unit.id, status, active, note)}
                      onKitComponentsChange={async (componentIds) => {
                        const componentStatus = kitCompletionStatus(stage);
                        if (!unit || !componentStatus) return;
                        const componentMark = unitMarks.find((mark) => mark.status === "kit_checked");
                        const requiredIds = models.data?.find((item) => item.id === modelId)?.requiredComponentModelIds ?? [];
                        const componentComplete = isKitComplete(componentIds, requiredIds);
                        if (componentIds.length > 0) {
                          await setMark.mutateAsync({ stage, unitId: unit.id, status: "kit_checked", note: componentIds.join(",") });
                        } else if (componentMark) {
                          await clearMark.mutateAsync({ stage, unitId: unit.id, status: "kit_checked" });
                        }
                        const overallMark = unitMarks.some((mark) => mark.status === componentStatus);
                        if (componentComplete && !overallMark) {
                          await setMark.mutateAsync({ stage, unitId: unit.id, status: componentStatus });
                        } else if (!componentComplete && overallMark) {
                          await clearMark.mutateAsync({ stage, unitId: unit.id, status: componentStatus });
                        }
                      }}
                      returnLocations={stage === "return" ? unitReturnLocations : []}
                      selectedLocation={selectedLocation}
                      onSelectLocation={location => {
                        if (!unit) return;
                        if (alreadyReturned && unit.status === "in_stock") {
                          relocateReturnedUnit.mutate({ unitId: unit.id, warehouseId: location }, {
                            onSuccess: () => setReturnLocationByUnit(current => ({ ...current, [unit.id]: location })),
                          });
                          return;
                        }
                        setReturnLocationByUnit(current => ({ ...current, [unit.id]: location }));
                      }}
                    />
                    );
                  })}
                </div>
              </Card>
            ))}
            {quantityNeeds.length > 0 && (
              <Card>
                <div className="row row--between">
                  <p className="card__title">Количество / кабели</p>
                  <Chip label={`${quantityNeeds.length}`} tone="neutral" />
                </div>
                <div className="stack" style={{ marginTop: 10 }}>
                  {quantityNeeds.map((need, needIndex) => {
                    const precedingQty = quantityNeeds.slice(0, needIndex).filter(item => item.modelId === need.modelId).reduce((sum, item) => sum + item.qty, 0);
                    const outstanding = Math.max(0, Math.min(need.qty, quantityOutstanding(need.modelId) - precedingQty));
                    const remaining = Math.max(0, need.qty - outstanding);
                    const assignByFact = modelById.get(need.modelId)?.effectiveReservationAssignmentMode === "operations";
                    const packed = need.packedQty ?? 0;
                    const packingValue = packingDraft[need.id] ?? String(packed || need.qty);
                    const packingCount = Number(packingValue);
                    const canPack = packingValue.trim() !== "" && Number.isSafeInteger(packingCount) &&
                      packingCount >= 1 && packingCount <= need.qty && packingCount !== packed;
                    const markPacked = (qty: number) => setPackedQuantity.mutate({ reservationId: need.id, qty }, {
                      onSuccess: () => setPackingDraft(current => ({ ...current, [need.id]: undefined })),
                    });
                    const actualQuantity = Math.max(0, Math.trunc(Number(actualQuantityByModel[need.id] ?? remaining) || 0));
                    const returnLocation = quantityLocationByModel[need.modelId] || defaultWarehouseId;
                    const returnedQty=Number(returnQuantityDraft[need.id]??outstanding);
                    const issueWarehouseId = issueWarehouseByModel[need.modelId] || defaultWarehouseId;
                    return <div key={need.id} className={`row row--between ${need.isReserve ? "operations-reserve-line" : ""}`} style={{ flexWrap: "wrap" }}>
                      <div style={{ minWidth: 0 }}>
                        <p className="card__title" style={{ fontSize: 16 }}>{modelName(need.modelId)} × {need.qty}</p>
                        <p className="card__subtitle">{need.isReserve ? "ЭКСПЛУАТАЦИОННЫЙ ЗАПАС · не подключать" : outstanding > 0 ? `на проекте ${outstanding}` : assignByFact ? "количество отмечается по факту" : "на складе"}</p>
                      </div>
                      {stage === "prep" && assignByFact ? <div className="row" style={{ flexWrap: "wrap" }}>
                        <Chip label={`В зоне забора: ${packed} из ${need.qty}`} tone={packed === need.qty ? "ok" : "neutral"} />
                        <Input aria-label={`Количество в зоне забора: ${modelName(need.modelId)}`} type="number" min={1} max={need.qty} value={packingValue} onChange={event => setPackingDraft(current => ({ ...current, [need.id]: event.target.value }))} />
                        <Button disabled={!canPack || setPackedQuantity.isPending} onClick={() => markPacked(packingCount)}>Отметить в зоне забора</Button>
                        {packed > 0 && <Button variant="secondary" disabled={setPackedQuantity.isPending} onClick={() => markPacked(0)}>Снять отметку</Button>}
                      </div> : stage === "pickup" && assignByFact ? <div className="row"><Select value={issueWarehouseId} onChange={event => setIssueWarehouseByModel(current => ({ ...current, [need.modelId]: event.target.value }))} options={(warehouses.data ?? []).map(warehouse => ({ value: warehouse.id, label: warehouse.name }))} /><Input type="number" min="1" max={remaining} value={actualQuantityByModel[need.id] ?? String(remaining || 1)} onChange={event => setActualQuantityByModel(current => ({ ...current, [need.id]: event.target.value }))} /><Button disabled={issueQuantity.isPending || actualQuantity < 1 || actualQuantity > remaining} onClick={() => issueCounted(need.id,need.modelId,issueWarehouseId,actualQuantity,()=>setActualQuantityByModel(current=>({...current,[need.id]:""})))}>Выдать {actualQuantity}</Button></div>
                        : stage === "pickup" && remaining > 0 ? <div className="row"><Select value={issueWarehouseId} onChange={event => setIssueWarehouseByModel(current => ({ ...current, [need.modelId]: event.target.value }))} options={(warehouses.data ?? []).map(warehouse => ({ value: warehouse.id, label: warehouse.name }))} /><Button disabled={issueQuantity.isPending} onClick={() => issueCounted(need.id,need.modelId,issueWarehouseId,remaining)}>Выдать {remaining}</Button></div>
                        : stage === "return" && outstanding > 0 ? <div className="row"><Select value={returnLocation} onChange={event => setQuantityLocationByModel(current => ({ ...current, [need.modelId]: event.target.value }))} options={returnLocationOptions} /><Input aria-label={`Количество к возврату: ${modelName(need.modelId)}`} type="number" min={1} max={outstanding} value={returnQuantityDraft[need.id]??String(outstanding)} onChange={event=>setReturnQuantityDraft(current=>({...current,[need.id]:event.target.value}))}/><Button disabled={returnQuantity.isPending || !returnLocation || !Number.isSafeInteger(returnedQty)||returnedQty<1||returnedQty>outstanding} onClick={() => returnQuantity.mutate({ projectId, modelId: need.modelId, qty: returnedQty, ...returnInput(returnLocation) },{onSuccess:()=>setReturnQuantityDraft(current=>{const next={...current};delete next[need.id];return next;})})}>Разместить {returnedQty}</Button></div>
                        : <Chip label={outstanding > 0 ? "ВЫДАНО" : "ОЖИДАЕТ"} tone={outstanding > 0 ? "warn" : "neutral"} />}
      {reconcile?.needId === need.id && stage==="pickup" && canReconcile && <div className="card card--flat" style={{width:"100%"}}>
        <p className="card__title">Сверить и выдать: {modelName(reconcile.modelId)}</p>
        <p className="card__subtitle">{projectName} · {(warehouses.data??[]).find(w=>w.id===reconcile.warehouseId)?.name}</p>
        <p>Всего: {reconcile.stock.total} → {reconcile.stock.total+reconcile.qty-reconcile.stock.inStock}. Доступно сейчас: {reconcile.stock.inStock}. Недостаёт: {reconcile.qty-reconcile.stock.inStock}. Выдать: {reconcile.qty}.</p>
        <Input aria-label="Причина сверки" placeholder="Причина расхождения" value={reconcileReason} onChange={event=>setReconcileReason(event.target.value)} disabled={reconcileIssue.isPending}/>
        <label className="row"><input type="checkbox" checked={physicallyConfirmed} onChange={event=>setPhysicallyConfirmed(event.target.checked)} disabled={reconcileIssue.isPending}/> Фактически всё выдаваемое количество находится на выбранном складе.</label>
        {reconcileError && <p role="alert">{reconcileError}</p>}
        <div className="row"><Button disabled={!physicallyConfirmed||!reconcileReason.trim()||reconcileIssue.isPending} onClick={()=>reconcileIssue.mutate({modelId:reconcile.modelId,warehouseId:reconcile.warehouseId,qty:reconcile.qty,expectedTotal:reconcile.stock.total,expectedAvailable:reconcile.stock.inStock,confirmedPhysicalQuantity:reconcile.qty,reason:reconcileReason.trim(),requestId:reconcile.requestId})}>Сверить и выдать</Button><Button variant="ghost" disabled={reconcileIssue.isPending} onClick={()=>setReconcile(null)}>Отмена</Button></div>
      </div>}

                    </div>;
                  })}
                </div>
              </Card>
            )}
            {operationsReservations.length > 0 && (
              <Card>
                <div className="row row--between">
                  <p className="card__title">По факту при сборе</p>
                  <Chip label={`${operationsReservations.length}`} tone="info" />
                </div>
                <div className="stack" style={{ marginTop: 10 }}>
                  {operationsReservations.map((reservation) => {
                    const selected = new Set(actualUnitIdsByReservation[reservation.id] ?? []);
                    const available = (units.data ?? []).filter(unit => unit.modelId === reservation.modelId && (!assignedUnitIds.has(unit.id) || reservation.resolvedUnitIds.includes(unit.id)) && (unit.status === "in_stock" || (unit.status === "installed" && !!venueId && unit.installedVenueId === venueId)));
                    const issuedCount = reservation.resolvedUnitIds.filter(unitId => {
                      const unit = unitById.get(unitId);
                      return unit?.status === "on_project" && unit.currentProjectId === projectId;
                    }).length;
                    const toggle = (unitId: string) => setActualUnitIdsByReservation(current => ({ ...current, [reservation.id]: selected.has(unitId) ? [...selected].filter(id => id !== unitId) : [...selected, unitId] }));
                    return <div key={reservation.id} className="stack" style={{ gap: 8 }}>
                      <div className="row row--between"><div><p className="card__title" style={{ fontSize: 16 }}>{modelName(reservation.modelId)}</p><p className="card__subtitle">{reservation.isReserve ? "ЭКСПЛУАТАЦИОННЫЙ ЗАПАС · " : ""}план {reservation.qty} · уже собрано {issuedCount} · выбрано {selected.size}</p></div>{reservation.isReserve ? <Chip label="НЕ ПОДКЛЮЧАТЬ" tone="warn" /> : stage !== "prep" && <Chip label="выбор на сборе" tone="neutral" />}</div>
                      {stage === "prep" && <>
                        <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>{available.map(unit => <label key={unit.id} className={`chip ${selected.has(unit.id) ? "chip--info chip--solid" : "chip--neutral"}`}><input type="checkbox" checked={selected.has(unit.id)} onChange={() => toggle(unit.id)} /> {unit.assetTag}{unit.status === "installed" ? " · инсталлировано" : ""}</label>)}</div>
                        {available.length === 0 ? <p className="card__subtitle">Нет свободных единиц на складе.</p> : <Button disabled={selected.size === 0 || selected.size + issuedCount > reservation.qty || issueUnits.isPending} onClick={() => issueUnits.mutate({ projectId, unitIds: [...selected], reservationId: reservation.id }, { onSuccess: () => { for (const unitId of selected) setMark.mutate({ stage: "prep", unitId, status: "ready" }); setActualUnitIdsByReservation(current => ({ ...current, [reservation.id]: [] })); } })}>Собрать по факту · {selected.size}</Button>}
                      </>}
                    </div>;
                  })}
                </div>
              </Card>
            )}
            {planningUnresolved.length > 0 && (
              <Card>
                <div className="row row--between">
                  <p className="card__title">Не распределено</p>
                  <Chip label={`${planningUnresolved.length}`} tone="warn" />
                </div>
                <div className="stack" style={{ marginTop: 10 }}>
                  {planningUnresolved.map((reservation) => (
                    <div key={reservation.id} className="row row--between">
                      <div style={{ minWidth: 0 }}>
                        <p className="card__title" style={{ fontSize: 16 }}>{modelName(reservation.modelId)}</p>
                        <p className="card__subtitle">{visibleResolvedCount(reservation)}/{reservation.qty}</p>
                      </div>
                      <Chip label={reservation.isReserve ? "ЗАПАС · не распределено" : "не распределено"} tone="warn" />
                    </div>
                  ))}
                </div>
              </Card>
            )}
          </>
        )}
      </div>
    </>
  );
}

function UnitStageRow({
  unit,
  modelName,
  isReserve,
  marks,
  invalidPickup=false,
  actions,
  kitComponents,
  disabled,
  onOpen,
  onMark,
  onKitComponentsChange,
  returnLocations,
  selectedLocation,
  onSelectLocation,
}: {
  unit: Equipment.EquipmentUnitDTO | undefined;
  modelName: string;
  isReserve: boolean;
  marks: Projects.OperationUnitMarkDTO[];
  invalidPickup?: boolean;
  actions: { status: Projects.OperationUnitMarkStatus; label: string; tone?: "ok" | "warn" | "danger" }[];
  kitComponents: { id: string; name: string }[];
  disabled: boolean;
  onOpen: () => void;
  onMark: (status: Projects.OperationUnitMarkStatus, active: boolean, note?: string | null) => void;
  onKitComponentsChange: (componentIds: string[]) => Promise<void>;
  returnLocations: { value: string; label: string }[];
  selectedLocation: string;
  onSelectLocation: (location: string) => void;
}) {
  const missingMark = marks.find((mark) => mark.status === "missing");
  const componentMark = marks.find((mark) => mark.status === "kit_checked");
  const [editingMissing, setEditingMissing] = useState(false);
  const [kitExpanded, setKitExpanded] = useState(false);
  const [checkedComponentIds, setCheckedComponentIds] = useState<string[]>(() => componentMark?.note?.split(",").filter(Boolean) ?? []);
  const [editingBroken, setEditingBroken] = useState(false);
  const [brokenDescription, setBrokenDescription] = useState("");
  const [missingIds, setMissingIds] = useState<string[]>(() => missingMark?.note?.split(",").filter(Boolean) ?? []);
  useEffect(() => setMissingIds(missingMark?.note?.split(",").filter(Boolean) ?? []), [missingMark?.note]);
  useEffect(() => setCheckedComponentIds(componentMark?.note?.split(",").filter(Boolean) ?? []), [componentMark?.note]);
  const activeStatuses = new Set(marks.map((mark) => mark.status));
  const missingNames = kitComponents.filter((item) => missingIds.includes(item.id)).map((item) => item.name);
  const visibleMarks = marks.filter((mark) => mark.status !== "kit_checked");
  const visibleMarkLabels = visibleMarks.map((mark) => mark.status === "missing" && missingNames.length ? `нет: ${missingNames.join(", ")}` : mark.status === "broken" && mark.note ? `ремонт: ${mark.note}` : mark.status === "mounted" && isReserve ? "запас использован" : markLabel[mark.status]);
  if (checkedComponentIds.length > 0 && checkedComponentIds.length < kitComponents.length) visibleMarkLabels.push(`комплект ${checkedComponentIds.length}/${kitComponents.length}`);
  const markText = visibleMarkLabels.length > 0 ? visibleMarkLabels.join(" · ") : "не отмечено";
  const hasProblem = visibleMarks.some((mark) => mark.status === "lost" || mark.status === "broken" || mark.status === "missing" || mark.status === "left");
  const canCheckKit = kitComponents.length > 0 && (actions.some((action) => action.status === "ready") || actions.some((action) => action.status === "collected"));
  const toggleKitComponent = async (componentId: string) => {
    const next = checkedComponentIds.includes(componentId) ? checkedComponentIds.filter((id) => id !== componentId) : [...checkedComponentIds, componentId];
    setCheckedComponentIds(next);
    await onKitComponentsChange(next);
  };
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="row row--between" style={{ width: "100%", gap: 8, flexWrap: "wrap" }}>
        <button
          style={{ flex: 1, minWidth: 0, border: "none", background: "transparent", color: "inherit", padding: 0, textAlign: "left", cursor: unit ? "pointer" : "default" }}
          disabled={!unit}
          onClick={onOpen}
        >
          <p className="card__title" style={{ fontSize: 16 }}>{unit?.assetTag ?? "Не найдено"}</p>
          <p className="card__subtitle">{modelName}{isReserve ? " · ЭКСПЛУАТАЦИОННЫЙ ЗАПАС" : ""}</p>
        </button>
        {kitComponents.length > 0 && <button className="chip chip--neutral" style={{ border: "none", cursor: "pointer" }} aria-expanded={kitExpanded} aria-label={kitExpanded ? "Скрыть состав комплекта" : "Показать состав комплекта"} onClick={() => setKitExpanded((value) => !value)}>{kitExpanded ? "▾" : "▸"} комплект</button>}
        <Chip label={markText} tone={visibleMarks.length > 0 ? (hasProblem ? "warn" : "ok") : "neutral"} />
      </div>
      {invalidPickup && <div className="row"><span className="card__subtitle">Прибор не выдан на этот проект.</span><button className="btn btn--ghost" disabled={disabled} onClick={()=>onMark("picked",true)}>Снять ошибочную отметку</button></div>}
      {kitExpanded && kitComponents.length > 0 && (
        <div className="card card--flat" style={{ padding: 10 }}>
          <div className="row row--between"><p className="card__subtitle">Состав комплекта</p><Chip label={`${checkedComponentIds.length}/${kitComponents.length}`} tone={checkedComponentIds.length === kitComponents.length ? "ok" : "neutral"} /></div>
          <div className="stack" style={{ gap: 7, marginTop: 8 }}>
            {kitComponents.map((item) => <label key={item.id} className="row" style={{ opacity: canCheckKit ? 1 : 0.72 }}><input type="checkbox" checked={checkedComponentIds.includes(item.id)} disabled={!canCheckKit || disabled} onChange={() => void toggleKitComponent(item.id)} /> <span>{item.name}</span></label>)}
          </div>
          {!canCheckKit && <p className="card__subtitle" style={{ marginTop: 8 }}>Отметки доступны на этапах сбора и демонтажа.</p>}
        </div>
      )}
      <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
        {unit && returnLocations.length > 0 && <Select value={selectedLocation} disabled={disabled} onChange={e => onSelectLocation(e.target.value)} options={returnLocations} />}
        {unit && actions.filter((action) => !(kitComponents.length > 0 && (action.status === "ready" || action.status === "collected"))).map((action) => {
          const active = activeStatuses.has(action.status);
          return (
            <button
              key={action.status}
              className={`chip ${active ? "chip--accent chip--solid" : action.tone === "danger" ? "chip--danger" : action.tone === "ok" ? "chip--ok" : "chip--neutral"}`}
              style={{ border: "none", cursor: "pointer" }}
              aria-label={active ? `Снять: ${markLabel[action.status]}` : markLabel[action.status]}
              title={active ? `Снять: ${markLabel[action.status]}` : markLabel[action.status]}
              disabled={disabled}
              onClick={() => action.status === "mounted" && isReserve && !active && !confirm("Использовать этот прибор из эксплуатационного запаса?")
                ? undefined
                : action.status === "missing" && kitComponents.length
                ? setEditingMissing(!editingMissing)
                : action.status === "broken" && !active
                  ? setEditingBroken(!editingBroken)
                  : onMark(action.status, active)}
            >
              {action.label} {action.status === "mounted" && isReserve ? "использовать запас" : markLabel[action.status]}
            </button>
          );
        })}
      </div>
      {editingMissing && (
        <div className="card card--flat" style={{ padding: 10 }}>
          <p className="card__subtitle">Чего именно нет в комплекте</p>
          <div className="stack" style={{ gap: 6, marginTop: 8 }}>
            {kitComponents.map((item) => <label key={item.id} className="row"><input type="checkbox" checked={missingIds.includes(item.id)} onChange={() => setMissingIds((current) => current.includes(item.id) ? current.filter((id) => id !== item.id) : [...current, item.id])} /> <span>{item.name}</span></label>)}
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <Button block disabled={disabled || missingIds.length === 0} onClick={() => { onMark("missing", false, missingIds.join(",")); setEditingMissing(false); }}>Отметить некомплект</Button>
            {missingMark && <Button block variant="secondary" disabled={disabled} onClick={() => { onMark("missing", true); setEditingMissing(false); }}>Снять отметку</Button>}
          </div>
        </div>
      )}
      {editingBroken && (
        <div className="card card--flat" style={{ padding: 10 }}>
          <p className="card__subtitle">Опишите, что сломано</p>
          <Input value={brokenDescription} onChange={(event) => setBrokenDescription(event.target.value)} placeholder="Например: не включается, повреждён разъём" />
          <div className="row" style={{ marginTop: 8 }}>
            <Button block disabled={disabled || !brokenDescription.trim()} onClick={() => { onMark("broken", false, brokenDescription.trim()); setEditingBroken(false); }}>Отправить в ремонт</Button>
            <Button block variant="secondary" disabled={disabled} onClick={() => setEditingBroken(false)}>Отмена</Button>
          </div>
        </div>
      )}
    </div>
  );
}

function TaskBoard({
  projectId,
  canManage,
  canListPeople,
  currentUser,
}: {
  projectId: string;
  canManage: boolean;
  canListPeople: boolean;
  currentUser: People.UserDTO | null;
}) {
  const timings = useProjectTimings(projectId);
  const tasks = useProjectTasks(projectId);
  const people = usePeople(canListPeople);
  const createTask = useCreateProjectTask(projectId);
  const updateTask = useUpdateProjectTask(projectId);
  const deleteTask = useDeleteProjectTask(projectId);
  const [title, setTitle] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [timingId, setTimingId] = useState("");
  const [pick, setPick] = useState<"person" | "time" | null>(null);
  const timingMap = useMemo(() => new Map((timings.data ?? []).map((t) => [t.id, t])), [timings.data]);
  const userId = currentUser?.id ?? null;
  const peopleById = useMemo(() => new Map((people.data ?? []).map((person) => [person.id, person])), [people.data]);
  const selectedAssignee = assigneeId ? (assigneeId === userId ? currentUser : peopleById.get(assigneeId)) : null;
  const taskRank = (task: Projects.ProjectTaskDTO) => task.assigneeId === userId ? 0 : task.assigneeId ? 2 : 1;
  const list = [...(tasks.data ?? [])].sort((a, b) =>
    taskRank(a) - taskRank(b) ||
    Date.parse(a.createdAt) - Date.parse(b.createdAt)
  );
  const open = list.filter((t) => t.status !== "done");
  const done = list.filter((t) => t.status === "done");

  const add = () => {
    const clean = title.trim();
    if (!clean) return;
    createTask.mutate(
      { title: clean, assigneeId: assigneeId || null, timingId: timingId || null },
      { onSuccess: () => { setTitle(""); setAssigneeId(""); setTimingId(""); setPick(null); } }
    );
  };

  return (
    <>
      <SectionHead label="Задачи" meta={`${open.length}`} />
      <div className="stack">
        {canManage && (
          <CompactAdd
            value={title}
            placeholder="Новая задача"
            disabled={!title.trim() || createTask.isPending}
            pick={pick}
            onPick={setPick}
            onValue={setTitle}
            onAdd={add}
            personActive={!!assigneeId}
            timeActive={!!timingId}
            personIcon={selectedAssignee ? (
              <Avatar initials={personInitials(selectedAssignee)} src={avatarUrl(selectedAssignee)} size={24} />
            ) : undefined}
            personSlot={
              <Select
                value={assigneeId}
                onChange={(e) => setAssigneeId(e.target.value)}
                options={[
                  { value: "", label: "Любой" },
                  ...(userId ? [{ value: userId, label: "Я" }] : []),
                  ...((canListPeople ? (people.data ?? []) : []).filter((p) => p.id !== userId).map((p) => ({ value: p.id, label: p.nickname || p.displayName }))),
                ]}
              />
            }
            timeSlot={
              <Select
                value={timingId}
                onChange={(e) => setTimingId(e.target.value)}
                options={[
                  { value: "", label: "Без события" },
                  ...((timings.data ?? []).map((t) => ({ value: t.id, label: t.title }))),
                ]}
              />
            }
          />
        )}
        {tasks.isLoading ? (
          <Loading />
        ) : tasks.error ? (
          <ErrorState error={tasks.error} onRetry={tasks.refetch} />
        ) : list.length === 0 ? (
          <EmptyState title="Задач нет" />
        ) : (
          <>
            <TaskList items={open} timingMap={timingMap} peopleById={peopleById} currentUser={currentUser} canManage={canManage} updateTask={updateTask} deleteTask={deleteTask} />
            {done.length > 0 && <TaskList items={done.slice(0, 4)} timingMap={timingMap} peopleById={peopleById} currentUser={currentUser} canManage={canManage} updateTask={updateTask} deleteTask={deleteTask} />}
          </>
        )}
      </div>
    </>
  );
}

function TaskList({
  items,
  timingMap,
  peopleById,
  currentUser,
  canManage,
  updateTask,
  deleteTask,
}: {
  items: Projects.ProjectTaskDTO[];
  timingMap: Map<string, Projects.TimingDTO>;
  peopleById: Map<string, People.UserDTO>;
  currentUser: People.UserDTO | null;
  canManage: boolean;
  updateTask: ReturnType<typeof useUpdateProjectTask>;
  deleteTask: ReturnType<typeof useDeleteProjectTask>;
}) {
  const nextStatus = (status: Projects.ProjectTaskStatus): Projects.ProjectTaskStatus =>
    status === "todo" ? "in_progress" : status === "in_progress" ? "done" : "todo";
  return (
    <div className="stack">
      {items.map((task) => {
        const timing = task.timingId ? timingMap.get(task.timingId) : null;
        const assignee = task.assigneeId === currentUser?.id ? currentUser : task.assigneeId ? peopleById.get(task.assigneeId) : null;
        const isMine = !!task.assigneeId && task.assigneeId === currentUser?.id;
        return (
          <Card
            key={task.id}
            style={isMine ? { borderColor: "color-mix(in srgb, var(--accent) 55%, var(--bdr))", background: "color-mix(in srgb, var(--accent) 10%, var(--s1))" } : undefined}
          >
            <div className="row row--between" style={{ alignItems: "flex-start" }}>
              <button
                className={`icon-btn ${task.status === "done" ? "icon-btn--ok" : ""}`}
                title={taskStatusLabel[task.status]}
                aria-label={taskStatusLabel[task.status]}
                disabled={updateTask.isPending}
                onClick={() => updateTask.mutate({ id: task.id, input: { status: nextStatus(task.status) } })}
              >
                {task.status === "done" ? "✓" : task.status === "in_progress" ? "…" : "○"}
              </button>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p className="card__title" style={{ textDecoration: task.status === "done" ? "line-through" : undefined }}>{task.title}</p>
                <p className="card__subtitle" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  {assignee && <Avatar initials={personInitials(assignee)} src={avatarUrl(assignee)} size={20} />}
                  <span>{timing ? timing.title : "Без события"}</span>
                </p>
              </div>
              {canManage && (
                <button className="icon-btn icon-btn--danger" aria-label="Удалить" title="Удалить" disabled={deleteTask.isPending} onClick={() => deleteTask.mutate(task.id)}>
                  ×
                </button>
              )}
            </div>
          </Card>
        );
      })}
    </div>
  );
}

function CompactAdd({
  value,
  placeholder,
  disabled,
  pick,
  personSlot,
  timeSlot,
  personIcon,
  personActive,
  timeActive,
  onPick,
  onValue,
  onAdd,
}: {
  value: string;
  placeholder: string;
  disabled: boolean;
  pick?: "person" | "time" | null;
  personSlot?: ReactNode;
  timeSlot?: ReactNode;
  personIcon?: ReactNode;
  personActive?: boolean;
  timeActive?: boolean;
  onPick?: (pick: "person" | "time" | null) => void;
  onValue: (value: string) => void;
  onAdd: () => void;
}) {
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="row" style={{ gap: 6 }}>
        <Input
          value={value}
          onChange={(e) => onValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !disabled) onAdd(); }}
          placeholder={placeholder}
          style={{ height: 42 }}
        />
        {personSlot && (
          <button className={`icon-btn ${personActive ? "icon-btn--active" : ""}`} aria-label="Назначить" title="Назначить" onClick={() => onPick?.(pick === "person" ? null : "person")}>
            {personIcon ?? <WSGlyph type="person" size={18} />}
          </button>
        )}
        {timeSlot && (
          <button className={`icon-btn ${timeActive ? "icon-btn--warn" : ""}`} aria-label="Событие" title="Событие" onClick={() => onPick?.(pick === "time" ? null : "time")}>
            <WSGlyph type="rows" size={18} />
          </button>
        )}
        <button className="icon-btn icon-btn--ok" aria-label="Добавить" title="Добавить" disabled={disabled} onClick={onAdd}>
          +
        </button>
      </div>
      {pick === "person" && personSlot}
      {pick === "time" && timeSlot}
    </div>
  );
}
