import { inviteCancellationReasonLabel } from "../../lib/labels.ts";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useLocation, useParams, useNavigate, useSearchParams } from "react-router-dom";
import type { Equipment, Finance, People, Projects, Transport } from "@sever/contracts";
import { amountAfterDiscountEUR, discountAmountEUR, PROJECT_STATUSES } from "@sever/contracts";
import { Card, Button, SectionTitle, StatusBadge, Chip, Select, Field, Input, Textarea, Loading, ErrorState, EmptyState, Sheet } from "../../ui-kit/index.ts";
import { api } from "../../lib/api.ts";
import { projectStatusLabel, projectStatusTone, dateRange, dateTime, eur } from "../../lib/labels.ts";
import { toast } from "../../lib/toastBus.ts";
import { useSession } from "../../app/session.ts";
import { useI18n } from "../../app/i18n.tsx";
import {
  useProject,
  useClients,
  useReservations,
  useTimings,
  useAssignments,
  useProjectRoles,
  usePeople,
  useEquipmentModels,
  useEquipmentStorageZones,
  useEquipmentTypes,
  useSetProjectStatus,
  useAnnounceProjectStatus,
  useCreateReservation,
  useUpdateReservation,
  useDeleteReservation,
  useAddTiming,
  useUpdateTiming,
  useSetTimingAssignees,
  useSetTimingRoles,
  useDeleteTiming,
  useAddAssignment,
  useRemoveAssignment,
  useCreateProjectRole,
  useUpdateProjectRole,
  useDeleteProjectRole,
  useAllUnits,
  useProjectInvoice,
  useCreateProjectPing,
  useCreateProjectReminder,
  useDeleteProjectReminder,
  useProjectPings,
  useProjectReminders,
  useReservationAvailabilities,
  useReservationAvailability,
  useContractorItems,
  useProjectSeries,
  useProjectSeriesOccurrences,
} from "./hooks.ts";
import { ReservationEquipmentState } from "./ReservationEquipmentState.tsx";
import { ResolveReservationSheet } from "./components/ResolveReservationSheet.tsx";
import { EditProjectSheet } from "./components/EditProjectSheet.tsx";
import { DuplicateProjectSheet } from "./components/DuplicateProjectSheet.tsx";
import { TimingTimeline } from "./components/TimingTimeline.tsx";
import { TimingReminderPicker } from "./components/TimingReminderPicker.tsx";
import { RoleEngagementPicker } from "./components/RoleEngagementPicker.tsx";
import { ContractorEquipment } from "./components/ContractorEquipment.tsx";
import { ProjectStageProgress } from "./components/ProjectStageProgress.tsx";
import { SiteOrderPanel } from "../siteOrders/SiteOrderPanel.tsx";
import { useProjectSiteOrder } from "../siteOrders/hooks.ts";
import { useAccounts } from "../finance/hooks.ts";
import { ManualCostControl } from "../finance/components/ManualCostControl.tsx";
import { toLocalInput, isoFromLocal } from "../../lib/datetime.ts";
import { ConfiguredDateTimeInput } from "../../app/ConfiguredDateTimeInput.tsx";
import { configuredDate } from "../../lib/dateFormat.ts";
import { personName } from "../../lib/people.ts";
import { useFxRates, useInvoiceVersions, useProjectEstimateLines, useProjectEstimateSettings, useReplaceProjectEstimateLines, useSetProjectEstimateSettings } from "../finance/hooks.ts";
import { clientInvoiceLineVisible } from "@sever/contracts";
import { useVenues } from "../plans/hooks.ts";
import { useWarehouses } from "../warehouse/hooks.ts";
import { useRouteQuote, useTransportConfig, useVehicles } from "../transport/hooks.ts";
import { staleDurationEstimateIds, withoutSourceEstimateLine } from "./estimateReconciliation.ts";
import { isUnitVisibleForProject } from "./reservationUnitAvailability.ts";
import { issuedUnitsForReservation } from "./reservationIssuedUnits.ts";
import { type InvoiceMessageLang } from "./invoiceMessage.ts";
import { useInvoiceMessageCopy } from "./useInvoiceMessageCopy.ts";
import { PassListSheet } from "./components/PassListSheet.tsx";
import { equipmentModelMatches, personMatches, type EquipmentSearchData } from "../../lib/search.ts";

const ASSIGN_STATUS: Record<Projects.AssignmentStatus, { label: string; tone: "ok" | "info" | "warn" | "neutral" }> = {
  added: { label: "в команде", tone: "ok" },
  invited: { label: "приглашён", tone: "info" },
  accepted: { label: "принял", tone: "ok" },
  declined: { label: "отклонил", tone: "warn" },
  cancelled: { label: "отменён", tone: "neutral" },
};

const assignmentRank = (status: Projects.AssignmentStatus) =>
  status === "added" || status === "accepted" ? 0 : status === "invited" ? 1 : status === "declined" ? 2 : 3;

const PING_STATUS: Record<Projects.ProjectPingStatus, { label: string; tone: "ok" | "warn" | "neutral" }> = {
  pending: { label: "ждём", tone: "neutral" },
  confirmed: { label: "будет", tone: "ok" },
  declined: { label: "не будет", tone: "warn" },
};

const REMINDER_PRESETS = [
  { label: "1д", minutes: 24 * 60 },
  { label: "3д", minutes: 3 * 24 * 60 },
  { label: "7д", minutes: 7 * 24 * 60 },
  { label: "свой", minutes: 0 },
];
const TIMING_REMINDER_OPTIONS = [
  { label: "В момент события", minutes: 0 },
  { label: "За 5 минут", minutes: 5 },
  { label: "За 15 минут", minutes: 15 },
  { label: "За 30 минут", minutes: 30 },
  { label: "За 1 час", minutes: 60 },
  { label: "За 2 часа", minutes: 120 },
  { label: "За 1 день", minutes: 1440 },
];

type ProjectTab = "overview" | "reservations" | "timing" | "team" | "contractors" | "finance" | "site-order";
type ProjectTabIcon = ProjectTab | "plan" | "operations" | "back" | "close" | "edit" | "copy" | "send" | "summary";

const PROJECT_TABS: { id: ProjectTab; label: string; shortLabel: string; count?: "reservations" | "timing" | "team" | "contractors"; tone?: "accent" | "warn" | "info" | "ok" }[] = [
  { id: "reservations", label: "Брони", shortLabel: "Брони", count: "reservations", tone: "info" },
  { id: "timing", label: "События", shortLabel: "События", count: "timing", tone: "warn" },
  { id: "team", label: "Команда", shortLabel: "Команда", count: "team", tone: "ok" },
  { id: "contractors", label: "Подрядчики", shortLabel: "Подряд", count: "contractors", tone: "warn" },
  { id: "finance", label: "Финансы", shortLabel: "Финансы", tone: "accent" },
  { id: "site-order", label: "Заявка с сайта", shortLabel: "Заявка", tone: "info" },
];

interface StoredInvoiceVersion {
  id: string;
  number: string;
  date: string;
  totalEUR: number;
  currency: string;
  lang: string;
  createdAt: string;
}

interface FinanceDraftLine {
  id: string;
  source: Finance.ProjectEstimateLineSource;
  sourceRefId: string | null;
  section: string;
  name: string;
  qty: string;
  priceEUR: string;
  costEUR: string;
  discountType: Finance.DiscountType;
  discountValue: string;
  comment: string;
  hidden: boolean;
  clientExcluded?: boolean;
}

function projectTabFrom(value: string | null): ProjectTab {
  if (value === "overview") return "overview";
  return PROJECT_TABS.some((tab) => tab.id === value) ? (value as ProjectTab) : "reservations";
}

export function ProjectDetailPage({ projectId, embedded = false }: { projectId?: string; embedded?: boolean } = {}) {
  const { id: routeId = "" } = useParams();
  const id = projectId ?? routeId;
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { can } = useSession();
  const { t, locale } = useI18n();
  const canManage = can("projects.manage");
  const canReserve = can("projects.reservation.manage");
  const canTiming = can("projects.timing.manage");
  const canAssign = can("projects.assignment.manage");
  const canViewPeople = can("people.view");
  const canFinance = can("finance.view");
  const canManageFinance = can("finance.manage");
  const canPlans = can("plans.view", "plans.manage");
  const canOpenOperations = can("operations.view");
  const canViewNote = can("projects.note.view");

  const project = useProject(id);
  const clients = useClients();
  const reservations = useReservations(id);
  const timings = useTimings(id);
  const assignments = useAssignments(id);
  const projectRoles = useProjectRoles(id);
  const people = usePeople(canViewPeople);
  const models = useEquipmentModels();
  const equipmentTypes = useEquipmentTypes();
  const equipmentZones = useEquipmentStorageZones();
  const allUnits = useAllUnits();
  const invoice = useProjectInvoice(id, canFinance);
  const serverInvoiceVersions = useInvoiceVersions(id, canFinance);
  const estimateLines = useProjectEstimateLines(id, canFinance);
  const estimateSettings = useProjectEstimateSettings(id, canFinance);
  const replaceEstimateLines = useReplaceProjectEstimateLines(id);
  const setEstimateSettings = useSetProjectEstimateSettings(id);
  const fxRates = useFxRates();
  const pings = useProjectPings(id, canAssign);
  const reminders = useProjectReminders(id, canAssign);
  const reservationAvailabilities = useReservationAvailabilities(reservations.data ?? []);
  const contractorItems = useContractorItems(id);
  const siteOrder = useProjectSiteOrder(project.data);
  const series = useProjectSeries(project.data?.seriesId ?? null);
  const seriesOccurrences = useProjectSeriesOccurrences(project.data?.seriesId ?? null);

  const setStatus = useSetProjectStatus();
  const accounts = useAccounts(canFinance || can("projects.complete.override"));
  const announceStatus = useAnnounceProjectStatus();
  const addReservation = useCreateReservation();
  const updateReservation = useUpdateReservation();
  const deleteReservation = useDeleteReservation();
  const addTiming = useAddTiming();
  const updateTiming = useUpdateTiming();
  const setTimingAssignees = useSetTimingAssignees();
  const setTimingRoles = useSetTimingRoles();
  const deleteTiming = useDeleteTiming();
  const addAssignment = useAddAssignment();
  const removeAssignment = useRemoveAssignment();
  const createProjectRole = useCreateProjectRole();
  const updateProjectRole = useUpdateProjectRole();
  const deleteProjectRole = useDeleteProjectRole();
  const createPing = useCreateProjectPing(id);
  const createReminder = useCreateProjectReminder(id);
  const deleteReminder = useDeleteProjectReminder(id);
  const copyInvoiceMessage = useInvoiceMessageCopy();

  const [resModel, setResModel] = useState("");
  const [resModelQuery, setResModelQuery] = useState("");
  const [debouncedResModelQuery, setDebouncedResModelQuery] = useState("");
  const [resModelOpen, setResModelOpen] = useState(false);
  const [resQty, setResQty] = useState("1");
  const [reservationQtyDrafts, setReservationQtyDrafts] = useState<Record<string, string>>({});
  const [editingReservationId, setEditingReservationId] = useState<string | null>(null);
  const [resIsReserve, setResIsReserve] = useState(false);
  const selectedReservationAvailability = useReservationAvailability(
    resModel,
    project.data?.startsAt ?? "",
    project.data?.endsAt ?? "",
    canReserve && !!project.data && !!resModel
  );
  const [timingTitle, setTimingTitle] = useState("");
  const [timingStart, setTimingStart] = useState("");
  const [timingEnd, setTimingEnd] = useState("");
  const [timingStartTouched, setTimingStartTouched] = useState(false);
  const [timingEndTouched, setTimingEndTouched] = useState(false);
  const [editingTimingId, setEditingTimingId] = useState("");
  const [timingEditTitle, setTimingEditTitle] = useState("");
  const [timingEditStart, setTimingEditStart] = useState("");
  const [timingEditEnd, setTimingEditEnd] = useState("");
  const [roleTitle, setRoleTitle] = useState("");
  const [roleComment, setRoleComment] = useState("");
  const [roleCount, setRoleCount] = useState("1");
  const [roleRate, setRoleRate] = useState("");
  const [roleStartsAt, setRoleStartsAt] = useState<string | null>(null);
  const [roleEndsAt, setRoleEndsAt] = useState<string | null>(null);
  const [roleDrafts, setRoleDrafts] = useState<Record<string, { title: string; comment: string; requiredCount: string; rateEUR: string }>>({});
  const [assignCandidates, setAssignCandidates] = useState<Record<string, string[]>>({});
  const [candidateQueries, setCandidateQueries] = useState<Record<string, string>>({});
  const [pingTitle, setPingTitle] = useState("");
  const [pingMessage, setPingMessage] = useState("");
  const [reminderPreset, setReminderPreset] = useState("1440");
  const [reminderCustomHours, setReminderCustomHours] = useState("12");
  const [reminderMode, setReminderMode] = useState<Projects.ProjectReminderRecipientMode>("project_team");
  const [reminderUserIds, setReminderUserIds] = useState<string[]>([]);
  const [reminderQuery, setReminderQuery] = useState("");
  const [reminderTitle, setReminderTitle] = useState("");
  const [reminderNote, setReminderNote] = useState("");
  const [resolving, setResolving] = useState<Projects.ReservationDTO | null>(null);
  // Set only on the way back from a unit card, where `resolving` carries the unsaved choice.
  const [resolvingAssigned, setResolvingAssigned] = useState<string[]>();
  const [editOpen, setEditOpen] = useState(false);
  const [duplicateOpen, setDuplicateOpen] = useState(false);
  const [completionCheck, setCompletionCheck] = useState<ProjectCompletionCheck | null>(null);
  const [completionLoading, setCompletionLoading] = useState(false);
  const [passListOpen, setPassListOpen] = useState(false);
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const [invoiceVersions, setInvoiceVersions] = useState<StoredInvoiceVersion[]>([]);
  const [estimateDrafts, setEstimateDrafts] = useState<FinanceDraftLine[]>([]);
  const lastEstimate = useRef<FinanceDraftLine[]>([]);
  const expectedEstimate = useRef<Finance.ExpectedEstimateLine[]>([]);
  const [estimateSeeded, setEstimateSeeded] = useState(false);
  const currentEstimateDrafts = useRef(estimateDrafts);
  currentEstimateDrafts.current = estimateDrafts;
  const [totalDiscountType, setTotalDiscountType] = useState<Finance.DiscountType>("percent");
  const [totalDiscountValue, setTotalDiscountValue] = useState("0");
  const [invoiceMessageLang, setInvoiceMessageLang] = useState<InvoiceMessageLang>("SR");
  const estimateSectionSuggestions = useMemo(() => [...new Set([
    ...(estimateLines.data ?? []).map((line) => line.section.trim()),
    ...(invoice.data?.rentalLines ?? []).map((line) => line.section.trim()),
    ...(invoice.data?.laborLines ?? []).map((line) => line.section.trim()),
  ].filter(Boolean))], [estimateLines.data, invoice.data?.rentalLines, invoice.data?.laborLines]);
  const activeTab = projectTabFrom(searchParams.get("tab"));

  useEffect(() => {
    lastEstimate.current = [];
    expectedEstimate.current = [];
    currentEstimateDrafts.current = [];
    setEstimateDrafts([]);
    setEstimateSeeded(false);
  }, [id]);

  useEffect(() => {
    try {
      setInvoiceVersions(JSON.parse(localStorage.getItem(`sever.invoice.versions.${id}`) || "[]"));
    } catch {
      setInvoiceVersions([]);
    }
  }, [id, activeTab]);

  useEffect(() => {
    if (!serverInvoiceVersions.data) return;
    setInvoiceVersions(serverInvoiceVersions.data);
  }, [serverInvoiceVersions.data]);

  useEffect(() => {
    if (invoice.isFetching || estimateLines.isFetching || !invoice.data || !estimateLines.data) return;
    const saved = estimateLines.data;
    const staleIds = staleDurationEstimateIds(saved, invoice.data.rentalLines, invoice.data.days);
    const missingDerived = invoice.data.rentalLines.filter((line) => !saved.some((item) => item.id === line.refId || item.sourceRefId === line.refId)).map((line) => ({
      id: line.refId,
      source: line.source ?? (line.section === "Crew" ? "labor" as const : "equipment" as const),
      sourceRefId: line.refId,
      section: line.section,
      name: line.label,
      qty: line.qty,
      priceEUR: line.amountEUR,
      costEUR: line.costEUR,
      discountType: "percent" as const,
      discountValue: 0,
      comment: line.detail,
      hidden: false,
      clientExcluded: line.clientExcluded ?? false,
    }));
    const reconciledSaved = saved.map((line) => staleIds.has(line.id) ? { ...line, hidden: true } : line);
    const source = saved.length > 0 ? [...reconciledSaved, ...missingDerived] : invoice.data.rentalLines.map((line) => ({
      id: line.refId,
      source: line.source ?? (line.section === "Crew" ? "labor" as const : "equipment" as const),
      sourceRefId: line.refId,
      section: line.section,
      name: line.label,
      qty: line.qty,
      priceEUR: line.amountEUR,
      costEUR: line.costEUR,
      discountType: "percent" as const,
      discountValue: 0,
      comment: line.detail,
      hidden: false,
      clientExcluded: line.clientExcluded ?? false,
    }));
    const next: FinanceDraftLine[] = source.map((line) => ({ id: line.id, source: line.source, sourceRefId: line.sourceRefId, section: line.section, name: line.name, qty: String(line.qty), priceEUR: String(line.priceEUR), costEUR: String(line.costEUR), discountType: line.discountType ?? "percent", discountValue: String(line.discountValue ?? 0), comment: line.comment, hidden: line.hidden ?? false, clientExcluded: line.clientExcluded ?? false }));
    const previous = lastEstimate.current;
    lastEstimate.current = next;
    // This editor stays mounted while switching tabs. Refresh linked values
    // independently so a local edit to one field survives a source refresh.
    if (!estimateSeeded || JSON.stringify(currentEstimateDrafts.current) === JSON.stringify(previous)) {
      expectedEstimate.current = saved.map(({id, updatedAt}) => ({id,updatedAt}));
      setEstimateDrafts(next);
    } else setEstimateDrafts(rows => rows.map(row => {
      const fresh = next.find(item => item.id === row.id && item.source === "contractor");
      const old = previous.find(item => item.id === row.id);
      if (!fresh || !old || row.hidden || row.source === "manual") return row;
      return { ...row, source: fresh.source,
        priceEUR: row.priceEUR === old.priceEUR ? fresh.priceEUR : row.priceEUR,
        costEUR: row.costEUR === old.costEUR ? fresh.costEUR : row.costEUR,
        qty: row.qty === old.qty ? fresh.qty : row.qty };
    }));
    setEstimateSeeded(true);
  }, [estimateLines.data, estimateSeeded, invoice.data, invoice.isFetching, estimateLines.isFetching]);

  useEffect(() => {
    if (!estimateSettings.data) return;
    setTotalDiscountType(estimateSettings.data.totalDiscountType);
    setTotalDiscountValue(String(estimateSettings.data.totalDiscountValue));
  }, [estimateSettings.data]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedResModelQuery(resModelQuery), 500);
    return () => window.clearTimeout(timer);
  }, [resModelQuery]);

  const reopen = location.state as { reopenReservationId?: string; selectedUnitIds?: string[]; assignedUnitIds?: string[] } | null;
  const reopened = useRef("");
  useEffect(() => {
    if (!reopen?.reopenReservationId || reopened.current === location.key || resolving || !reservations.data) return;
    const found = reservations.data.find((r) => r.id === reopen.reopenReservationId);
    if (found) {
      reopened.current = location.key;
      // Without what the choice was based on (an entry of the previous version) it may be outdated: start from the booking.
      const draft = reopen.assignedUnitIds && reopen.selectedUnitIds;
      setResolvingAssigned(draft ? reopen.assignedUnitIds : undefined);
      setResolving(draft ? { ...found, resolvedUnitIds: draft } : found);
      // Used once, also after a reload. Not through navigate(): the router mounts the page anew for every navigation,
      // which would close the sheet that has just been opened.
      window.history.replaceState({ ...window.history.state, usr: null }, "");
    }
  }, [location.key, reopen?.reopenReservationId, reopen?.selectedUnitIds, reopen?.assignedUnitIds, reservations.data, resolving]);

  if (project.isLoading) return <Loading />;
  if (project.error) return <ErrorState error={project.error} onRetry={project.refetch} />;
  if (!project.data) return null;
  const p = project.data;

  const clientName = (cid: string) => (clients.data ?? []).find((c) => c.id === cid)?.name ?? "—";
  const modelName = (mid: string) => {
    const model = (models.data ?? []).find((item) => item.id === mid);
    return model?.name ?? mid;
  };
  const userName = (uid: string) => {
    const user = (people.data ?? []).find((u) => u.id === uid);
    return personName(user, "");
  };
  const setActiveTab = (tab: ProjectTab) => {
    const next = new URLSearchParams(searchParams);
    if (tab === "reservations") next.delete("tab");
    else next.set("tab", tab);
    setSearchParams(next);
  };
  const reservationCount = (reservations.data ?? []).length;
  const reservedUnitCount = (reservations.data ?? []).reduce((sum, r) => {
    const model = (models.data ?? []).find((m) => m.id === r.modelId);
    return model?.trackingMode === "quantity" || model?.trackingMode === "cable" ? sum : sum + r.qty;
  }, 0);
  const timingCount = (timings.data ?? []).length;
  const teamCount = (projectRoles.data ?? []).length > 0
    ? (projectRoles.data ?? []).reduce((sum, role) => sum + role.requiredCount, 0)
    : (assignments.data ?? []).filter((a) => a.status === "added" || a.status === "accepted").length;
  const contractorCost = invoice.data?.contractorCostEUR ?? 0;
  const projectPayableCost = (invoice.data?.contractorCostEUR ?? 0) + (invoice.data?.laborEUR ?? 0);
  const contractorCount = new Set((contractorItems.data ?? []).map((item) => item.contractorId)).size;
  const tabCount = (kind?: "reservations" | "timing" | "team" | "contractors") => {
    if (kind === "reservations") return reservationCount;
    if (kind === "timing") return timingCount;
    if (kind === "team") return teamCount;
    if (kind === "contractors") return contractorCount;
    return 0;
  };
  const visibleTabs = PROJECT_TABS.filter((tab) => {
    if (tab.id === "team") return canViewPeople;
    if (tab.id === "contractors") return canReserve || contractorCost > 0;
    if (tab.id === "finance") return canFinance && !!invoice.data;
    if (tab.id === "site-order") return !!siteOrder.data;
    return true;
  });
  const currentTab = activeTab === "overview" || visibleTabs.some((tab) => tab.id === activeTab) ? activeTab : "reservations";
  const activeAssignments = (assignments.data ?? []).filter((a) => a.status === "added" || a.status === "accepted");
  const projectPeople = [...new Map(activeAssignments
    .map((a) => (people.data ?? []).find((u) => u.id === a.userId))
    .filter(Boolean)
    .map((person) => [person!.id, person!] as const)).values()];
  const reminderOffsetMinutes = reminderPreset === "0"
    ? Math.max(1, Math.round((Number(reminderCustomHours) || 1) * 60))
    : Number(reminderPreset);
  const createReminderFromForm = () => {
    createReminder.mutate({
      offsetMinutes: reminderOffsetMinutes,
      recipientMode: reminderMode,
      userIds: reminderMode === "selected" ? reminderUserIds : [],
      title: reminderTitle.trim(),
      note: reminderNote.trim() || null,
    }, {
      onSuccess: () => {
        setReminderUserIds([]);
        setReminderTitle("");
        setReminderNote("");
      },
    });
  };
  const setTimingReminderOffsets = async (timing: Projects.TimingDTO, offsets: number[]) => {
    const existing = (reminders.data ?? []).filter((reminder) => reminder.timingId === timing.id && !reminder.sentAt);
    await Promise.all(existing.map((reminder) => deleteReminder.mutateAsync(reminder.id)));
    await Promise.all([...new Set(offsets)].map((offsetMinutes) => createReminder.mutateAsync({
      timingId: timing.id,
      offsetMinutes,
      recipientMode: "selected",
      userIds: timing.assigneeIds,
      title: timing.title,
      note: `${dateTime(timing.startsAt)} – ${dateTime(timing.endsAt)}`,
    })));
  };

  const projectTabs = (
    <div className="project-tabbar" role="tablist" aria-label="Разделы проекта">
      {visibleTabs.map((tab) => {
        const isActive = currentTab === tab.id;
        const count = tabCount(tab.count);
        return (
          <button
            key={tab.id}
            className={`project-tabbar__item ${isActive ? "project-tabbar__item--active" : ""}`}
            onClick={() => setActiveTab(tab.id)}
            aria-label={tab.label}
            aria-selected={isActive}
            role="tab"
            type="button"
            style={{ ["--tab-c" as string]: tab.tone ? `var(--${tab.tone === "accent" ? "accent" : tab.tone})` : "var(--accent)" }}
          >
            <span className="project-tabbar__icon">
              <ProjectGlyph type={tab.id} />
              {count > 0 && <span className="project-tabbar__badge">{count > 9 ? "9+" : count}</span>}
            </span>
            <span className="project-tabbar__label">{tab.shortLabel}</span>
          </button>
        );
      })}
    </div>
  );

  return (
    <div className={`stack project-mobile-page ${embedded ? "project-desktop-embedded" : ""}`}>
      {!embedded && <button className="icon-text-action" onClick={() => navigate(-1)} aria-label="Назад">
        <ProjectGlyph type="back" />
        <span>Назад</span>
      </button>}

      <Card>
        <div className="row row--between">
          <div>
            <p className="card__title" style={{ fontSize: "var(--fs-lg)" }}>{p.name}</p>
            <p className="card__subtitle">{clientName(p.clientId)}</p>
          </div>
          <StatusBadge tone={projectStatusTone[p.status]}>{projectStatusLabel[p.status]}</StatusBadge>
        </div>
        <p className="card__subtitle" style={{ marginTop: "var(--space-2)" }}>{dateRange(p.startsAt, p.endsAt)}</p>
        {p.seriesId && <div className="row" style={{ marginTop: "var(--space-2)", flexWrap: "wrap" }}>
          <Chip label={`Регулярный · ${series.data?.name ?? "серия"}`} tone="info" />
          {(() => {
            const occurrences = seriesOccurrences.data ?? [];
            const index = occurrences.findIndex((item) => item.id === p.id);
            const previous = index > 0 ? occurrences[index - 1] : null;
            const next = index >= 0 ? occurrences[index + 1] : null;
            return <>
              {previous && <Button variant="ghost" onClick={() => navigate(`/projects/${previous.id}`)}>← Предыдущий</Button>}
              {next && <Button variant="ghost" onClick={() => navigate(`/projects/${next.id}`)}>Следующий →</Button>}
            </>;
          })()}
        </div>}
        <ProjectStageProgress stage={p.operationStage} complete={!!p.warehouseTurnoverCompletedAt} serviceMode={p.serviceMode} />
        {p.serviceMode === "dry_rental_pickup" && <p className="card__subtitle" style={{ marginTop: 4 }}>Сухая аренда · самовывоз · без доставки, монтажа и демонтажа</p>}
        {p.serviceMode === "dry_rental_delivery" && <p className="card__subtitle" style={{ marginTop: 4 }}>Сухая аренда с доставкой · без монтажа и демонтажа</p>}
        {(p.dressCodeLabel || p.dressCodeUniform) && <p className="card__subtitle" style={{ marginTop: 4 }}>👔 {[p.dressCodeLabel, p.dressCodeUniform ? "форма SEVER" : null].filter(Boolean).join(" · ")}</p>}
        {canViewNote && p.note && <p className="project-note" style={{ marginTop: "var(--space-3)" }}>📝 {p.note}</p>}
        {canManage && <div className="project-status-chips" aria-label="Статус проекта">{PROJECT_STATUSES.map((status) => <button key={status} className={p.status === status ? "is-active" : ""} data-project-status={status} title={status === "awaiting_payouts" ? "Автоматический статус после закрытия оборота и оплаты клиента" : undefined} onClick={() => {
          if (status !== "completed") { setStatus.mutate({ id: p.id, status }); return; }
          setCompletionLoading(true);
          void api.get<ProjectCompletionCheck>(`/api/projects/${p.id}/completion-check`).then(check => {
            if (check.canComplete) void api.post(`/api/projects/${p.id}/complete-manually`, {}).then(() => void project.refetch());
            else setCompletionCheck(check);
          }).catch(error => toast("error", error instanceof Error ? error.message : "Не удалось проверить завершение")).finally(() => setCompletionLoading(false));
        }} disabled={completionLoading || status === "awaiting_payouts"}>{projectStatusLabel[status]}</button>)}</div>}
        <div className="project-hero-actions">
          {canManage && <button onClick={() => setEditOpen(true)}><ProjectGlyph type="edit" /><span>Изменить</span></button>}
          {canManage && <button onClick={() => setDuplicateOpen(true)}><ProjectGlyph type="copy" /><span>Дублировать</span></button>}
          {canManage && <button disabled={announceStatus.isPending} onClick={() => announceStatus.mutate(p.id)}><ProjectGlyph type="send" /><span>Сообщить</span></button>}
          <button onClick={() => setActiveTab("overview")}><ProjectGlyph type="summary" /><span>Сводка</span></button>
        </div>
      </Card>

      {projectTabs}

      {currentTab === "overview" && (
        <div className="stack">
          <Card>
            <p className="card__title">Сводка проекта</p>
            <div className="project-stat-grid">
              <FinanceTile icon="reservations" label="Брони" value={String(reservedUnitCount)} onClick={() => setActiveTab("reservations")} />
              <FinanceTile icon="timing" label="События" value={String(timingCount)} onClick={() => setActiveTab("timing")} />
              {canViewPeople && <FinanceTile icon="team" label="Команда" value={String(teamCount)} onClick={() => setActiveTab("team")} />}
              <FinanceTile icon="contractors" label="Подряд" value={String(contractorCount)} tone={contractorCost > 0 ? "var(--warn)" : "var(--text)"} onClick={() => setActiveTab("contractors")} />
            </div>
          </Card>
          {canPlans && (
            <ProjectActionButton icon="plan" label="План сцены" meta="схема" onClick={() => navigate(`/projects/${p.id}/plan`)} />
          )}
          {canOpenOperations && (
            <ProjectActionButton icon="operations" label="Operations" meta="проект" onClick={() => navigate(`/operations/projects/${p.id}`)} />
          )}
        </div>
      )}

      {/* Reservations */}
      {currentTab === "reservations" && (
        <>
      <SectionTitle>Брони (по часам)</SectionTitle>
      {(reservations.data ?? []).length === 0 ? (
        <EmptyState title="Броней нет" />
      ) : (
        <div className="stack">
          {(reservations.data ?? []).map((r) => {
            const reservationModel = (models.data ?? []).find(model => model.id === r.modelId);
            const unit = (uid: string) => (allUnits.data ?? []).find((u) => u.id === uid);
            const visibleResolvedUnitIds = r.resolvedUnitIds.filter((uid) => {
              const assignedUnit = unit(uid);
              return !assignedUnit || isUnitVisibleForProject(assignedUnit, p);
            });
            const unitTag = (uid: string) => unit(uid)?.assetTag ?? uid.slice(0, 6);
            const issuedUnits = issuedUnitsForReservation(r, allUnits.data ?? []);
            const issuedCount = issuedUnits.length;
            const shownIds = [...new Set([...visibleResolvedUnitIds, ...issuedUnits.map((u) => u.id)])];
            const availability = reservationAvailabilities.data?.[r.id];
            const editing = editingReservationId === r.id;
            return (
              <Card key={r.id}>
                <div className="row row--between">
                  <p className="card__title">{modelName(r.modelId)} × {r.qty}</p>
                  {canReserve && <Button variant="secondary" aria-expanded={editing} onClick={() => setEditingReservationId(editing ? null : r.id)}>{editing ? "Готово" : "Изменить"}</Button>}
                </div>
                {r.isReserve && <Chip label="Запас · не в счёт" tone="warn" />}
                {editing && (!r.startsAt || !r.endsAt) && (
                  <p className="card__subtitle" style={{ marginTop: 8, color: "var(--warn)" }}>
                    Дата проекта не указана — наличие необходимо будет подтвердить отдельно.
                  </p>
                )}
                <ReservationEquipmentState project={p} reservation={r} model={reservationModel} availability={availability} units={allUnits.data}
                  assigned={shownIds.length} issued={issuedCount} canAssign={canReserve} onAssign={() => setResolving(r)} editing={editing} />
                {visibleResolvedUnitIds.length > 0 && (
                  <div className="row" style={{ flexWrap: "wrap", gap: 6, marginTop: 8 }}>
                    {visibleResolvedUnitIds.map((uid) => (
                      <Chip key={uid} label={unitTag(uid)} tone="neutral" />
                    ))}
                  </div>
                )}
                {editing && canReserve && (
                  <div className="row" style={{ marginTop: 10, flexWrap: "wrap" }}>
                    <Field label="Количество">
                      <Input
                        type="number"
                        min={Math.max(1, shownIds.length)}
                        step="1"
                        value={reservationQtyDrafts[r.id] ?? String(r.qty)}
                        onChange={(event) => setReservationQtyDrafts((current) => ({ ...current, [r.id]: event.target.value }))}
                      />
                    </Field>
                    <Button
                      variant="secondary"
                      disabled={updateReservation.isPending || !Number.isInteger(Number(reservationQtyDrafts[r.id] ?? r.qty)) || Number(reservationQtyDrafts[r.id] ?? r.qty) < Math.max(1, shownIds.length) || Number(reservationQtyDrafts[r.id] ?? r.qty) === r.qty}
                      onClick={() => updateReservation.mutate({ id: r.id, qty: Number(reservationQtyDrafts[r.id] ?? r.qty) }, { onSuccess: () => { setReservationQtyDrafts((current) => { const next = { ...current }; delete next[r.id]; return next; }); setEstimateSeeded(false); } })}
                    >
                      Сохранить количество
                    </Button>
                    <button
                      className="icon-btn icon-btn--danger"
                      aria-label="Удалить бронь"
                      title="Удалить"
                      disabled={deleteReservation.isPending}
                      onClick={() => {
                        if (confirm("Удалить эту бронь?")) {
                          deleteReservation.mutate(r.id, {
                            onSuccess: () => setEstimateDrafts((lines) => withoutSourceEstimateLine(lines, r.id)),
                          });
                        }
                      }}
                    >
                      <ProjectGlyph type="close" />
                    </button>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
      {canReserve && (models.data ?? []).length > 0 && (
        <Card>
          <div className="stack" style={{ gap: 10 }}>
            {(!p.startsAt || !p.endsAt) && (
              <p className="card__subtitle" style={{ color: "var(--warn)" }}>
                Дата проекта не указана — бронь создать можно, но наличие необходимо будет подтвердить отдельно. Распределение пока недоступно.
              </p>
            )}
            <div className="row">
            <div style={{ flex: 2 }}>
              <ModelAutocomplete
                models={models.data ?? []}
                searchData={{ models: models.data ?? [], types: equipmentTypes.data ?? [], units: allUnits.data ?? [], zones: equipmentZones.data ?? [] }}
                value={resModel}
                query={resModelQuery}
                debouncedQuery={debouncedResModelQuery}
                open={resModelOpen}
                onOpen={setResModelOpen}
                onQuery={(value) => {
                  setResModelQuery(value);
                  setResModel("");
                  setResModelOpen(true);
                }}
                onSelect={(model) => {
                  setResModel(model.id);
                  setResModelQuery(model.name);
                  setResQty("1");
                  setResModelOpen(false);
                }}
              />
            </div>
            <div style={{ width: 80 }}>
              <Input type="number" value={resQty} onChange={(e) => setResQty(e.target.value)} />
            </div>
            </div>
            <div className="row row--between">
            <label style={{ cursor: "pointer" }}>
              <span className="row" style={{ gap: 6, whiteSpace: "nowrap" }}>
                <input className="toggle-switch" type="checkbox" checked={resIsReserve} onChange={(e) => setResIsReserve(e.target.checked)} />
                В резерв · не добавлять в счёт
              </span>
            </label>
            <Button
              disabled={!resModel || addReservation.isPending}
              onClick={() => {
                addReservation.mutate({
                  projectId: p.id,
                  modelId: resModel,
                  qty: Number(resQty),
                  isReserve: resIsReserve,
                }, { onSuccess: () => { setResModel(""); setResModelQuery(""); setResQty("1"); setResIsReserve(false); setResModelOpen(false); } });
              }}
            >
              + Бронь
            </Button>
            </div>
          </div>
          {selectedReservationAvailability.data && (
            <ReservationAvailabilityLine availability={selectedReservationAvailability.data} requested={Number(resQty) || 0} />
          )}
        </Card>
      )}
        </>
      )}

      {/* Timings — parallel timeline (everyone sees the blocks they may see; the
          whole picture needs the «весь тайминг» permission, enforced by the API) */}
      {currentTab === "timing" && (
        <>
      <SectionTitle>Тайминги</SectionTitle>
      {(timings.data ?? []).length === 0 ? (
        <EmptyState title={canTiming ? "Таймингов нет" : "Вас пока нет ни в одном событии"} />
      ) : (
        <Card>
          <TimingTimeline timings={timings.data ?? []} userName={userName} />
        </Card>
      )}

      {/* Per-block people editing (for those who manage timings) */}
      {canTiming &&
        (timings.data ?? []).map((t) => {
          const onProject = (assignments.data ?? [])
            .filter((a) => a.status === "added" || a.status === "accepted")
            .map((a) => a.userId);
          const candidates = onProject.filter((uid) => !t.assigneeIds.includes(uid));
          const roleCandidates = (projectRoles.data ?? []).filter((role) => !t.roleIds.includes(role.id));
          const roleRecipientIds = (assignments.data ?? [])
            .filter((assignment) => t.roleIds.includes(assignment.roleId ?? "") && (assignment.status === "added" || assignment.status === "accepted"))
            .map((assignment) => assignment.userId);
          const timingRecipientCount = new Set([...t.assigneeIds, ...roleRecipientIds]).size;
          const timingReminders = (reminders.data ?? []).filter((reminder) => reminder.timingId === t.id && !reminder.sentAt);
          const timingOffsets = timingReminders.map((reminder) => reminder.offsetMinutes);
          return (
            <Card key={t.id}>
              {editingTimingId === t.id ? (
                <div className="stack" style={{ gap: 8 }}>
                  <Input value={timingEditTitle} onChange={(e) => setTimingEditTitle(e.target.value)} placeholder="Название события" />
                  <div className="row">
                    <ConfiguredDateTimeInput value={timingEditStart} onChange={setTimingEditStart} />
                    <ConfiguredDateTimeInput value={timingEditEnd} onChange={setTimingEditEnd} />
                  </div>
                  <div className="row">
                    <Button block disabled={!timingEditTitle.trim() || timingEditEnd <= timingEditStart || updateTiming.isPending} onClick={() => updateTiming.mutate({ id: t.id, input: { title: timingEditTitle.trim(), startsAt: isoFromLocal(timingEditStart), endsAt: isoFromLocal(timingEditEnd) } }, { onSuccess: () => setEditingTimingId("") })}>Сохранить</Button>
                    <Button block variant="ghost" onClick={() => setEditingTimingId("")}>Отмена</Button>
                  </div>
                </div>
              ) : <>
              <div className="row row--between">
                <div style={{ minWidth: 0 }}>
                  <p className="card__title">{t.title}</p>
                  <p className="card__subtitle">{dateTime(t.startsAt)} – {dateTime(t.endsAt)}</p>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <Button variant="ghost" onClick={() => { setEditingTimingId(t.id); setTimingEditTitle(t.title); setTimingEditStart(toLocalInput(t.startsAt)); setTimingEditEnd(toLocalInput(t.endsAt)); }}>Изменить</Button>
                  <button className="icon-btn icon-btn--danger" aria-label="Удалить тайминг" title="Удалить" onClick={() => deleteTiming.mutate(t.id)}><ProjectGlyph type="close" /></button>
                </div>
              </div>
              <div className="row" style={{ flexWrap: "wrap", gap: 6, marginTop: 8 }}>
                {t.assigneeIds.length === 0 && t.roleIds.length === 0 && <span className="card__subtitle">Никого и ни одной роли не назначено</span>}
                {t.roleIds.map((roleId) => {
                  const role = (projectRoles.data ?? []).find((item) => item.id === roleId);
                  return (
                    <button
                      key={roleId}
                      className="chip chip--info"
                      style={{ cursor: "pointer", border: "1px solid var(--bdr)" }}
                      title="Убрать роль из события"
                      onClick={() => setTimingRoles.mutate({ timingId: t.id, roleIds: t.roleIds.filter((id) => id !== roleId) })}
                    >
                      Роль: {role?.title ?? roleId} ✕
                    </button>
                  );
                })}
                {t.assigneeIds.map((uid) => (
                  <button
                    key={uid}
                    className="chip"
                    style={{ cursor: "pointer", border: "1px solid var(--bdr)" }}
                    title="Убрать из события"
                    onClick={() => setTimingAssignees.mutate({ timingId: t.id, userIds: t.assigneeIds.filter((x) => x !== uid) })}
                  >
                    {userName(uid)} ✕
                  </button>
                ))}
              </div>
              {candidates.length > 0 && (
                <div className="row" style={{ marginTop: 8 }}>
                  <div style={{ flex: 1 }}>
                    <Select
                      value=""
                      onChange={(e) => e.target.value && setTimingAssignees.mutate({ timingId: t.id, userIds: [...t.assigneeIds, e.target.value] })}
                      options={[{ value: "", label: "+ добавить человека в событие" }, ...candidates.map((uid) => ({ value: uid, label: userName(uid) }))]}
                    />
                  </div>
                </div>
              )}
              {roleCandidates.length > 0 && (
                <div className="row" style={{ marginTop: 8 }}>
                  <div style={{ flex: 1 }}>
                    <Select
                      value=""
                      onChange={(e) => e.target.value && setTimingRoles.mutate({ timingId: t.id, roleIds: [...t.roleIds, e.target.value] })}
                      options={[{ value: "", label: "+ добавить роль в событие" }, ...roleCandidates.map((role) => ({ value: role.id, label: role.title }))]}
                    />
                  </div>
                </div>
              )}
              <div className="row row--between" style={{ marginTop: 8, alignItems: "flex-start" }}>
                <label className="row" style={{ gap: 8 }}>
                  <input className="toggle-switch" type="checkbox" checked={timingOffsets.length > 0} disabled={timingRecipientCount === 0 || createReminder.isPending || deleteReminder.isPending} onChange={(e) => void setTimingReminderOffsets(t, e.target.checked ? [60] : [])} />
                  <span>Пинг в ТГ</span>
                </label>
                {timingOffsets.length > 0 && (
                  <TimingReminderPicker
                    options={TIMING_REMINDER_OPTIONS}
                    value={timingOffsets}
                    disabled={createReminder.isPending || deleteReminder.isPending}
                    onSave={(offsets) => setTimingReminderOffsets(t, offsets)}
                  />
                )}
              </div>
              </>}
            </Card>
          );
        })}
      {canTiming && (() => {
        const tStart = timingStartTouched ? timingStart : toLocalInput(p.startsAt);
        const tEnd = timingEndTouched ? timingEnd : toLocalInput(p.endsAt);
        const validRange = !!tStart && tEnd > tStart;
        return (
          <Card>
            <Field label="Название (доставка / монтаж / демонтаж…)">
              <Input value={timingTitle} onChange={(e) => setTimingTitle(e.target.value)} placeholder="Монтаж" />
            </Field>
            <div className="row">
              <Field label="Начало">
                <ConfiguredDateTimeInput value={tStart} onChange={(value) => { setTimingStartTouched(true); setTimingStart(value); }} />
              </Field>
              <Field label="Конец">
                <ConfiguredDateTimeInput value={tEnd} onChange={(value) => { setTimingEndTouched(true); setTimingEnd(value); }} />
              </Field>
            </div>
            {!validRange && <p className="card__subtitle" style={{ color: "var(--alert)" }}>Конец должен быть позже начала</p>}
            <Button
              block
              disabled={!timingTitle || !validRange || addTiming.isPending}
              onClick={() =>
                addTiming.mutate(
                  { projectId: p.id, title: timingTitle, startsAt: isoFromLocal(tStart), endsAt: isoFromLocal(tEnd) },
                  { onSuccess: () => { setTimingTitle(""); setTimingStart(""); setTimingEnd(""); setTimingStartTouched(false); setTimingEndTouched(false); } }
                )
              }
            >
              Добавить тайминг
            </Button>
          </Card>
        );
      })()}
        </>
      )}

      {/* Assignments — hidden unless you can see the people directory, so field
          crew without people.view never get a section full of raw ids. */}
      {currentTab === "team" && canViewPeople && (
        <>
      <div className="row row--between"><SectionTitle>Команда</SectionTitle><Button variant="secondary" onClick={() => setPassListOpen(true)}>{locale === "ru" ? "Пропуска" : locale === "sr" ? "Propusnice" : "Passes"}</Button></div>
      {(projectRoles.data ?? []).length === 0 && (assignments.data ?? []).length === 0 ? (
        <EmptyState title="Ролей пока нет" />
      ) : (
        <div className="stack">
          {(projectRoles.data ?? []).map((role) => {
            const roleAssignments = (assignments.data ?? []).filter((a) => a.roleId === role.id);
            const filled = roleAssignments.filter((a) => a.status === "added" || a.status === "accepted").length;
            const pending = roleAssignments.filter((a) => a.status === "invited").length;
            const declined = roleAssignments.filter((a) => a.status === "declined").length;
            const cancelled = roleAssignments.filter((a) => a.status === "cancelled").length;
            const openSeats = Math.max(0, role.requiredCount - filled);
            const closed = filled >= role.requiredCount;
            const draft = roleDrafts[role.id] ?? {
              title: role.title,
              comment: role.comment ?? "",
              requiredCount: String(role.requiredCount),
              rateEUR: role.rateEUR == null ? "" : String(role.rateEUR),
            };
            const confirmedIds = new Set(
              (assignments.data ?? [])
                .filter((a) => a.status === "added" || a.status === "accepted")
                .map((a) => a.userId)
            );
            const roleActiveIds = new Set(roleAssignments.filter((a) => a.status !== "declined" && a.status !== "cancelled").map((a) => a.userId));
            const available = closed ? [] : (people.data ?? []).filter((u) => !roleActiveIds.has(u.id));
            const selected = (assignCandidates[role.id] ?? []).filter((uid) => available.some((u) => u.id === uid));
            const directAddAllowed = selected.length > 0 && selected.length <= openSeats;
            const toggleCandidate = (uid: string) =>
              setAssignCandidates((prev) => {
                const current = prev[role.id] ?? [];
                return {
                  ...prev,
                  [role.id]: current.includes(uid) ? current.filter((x) => x !== uid) : [...current, uid],
                };
              });
            const submit = async (invite: boolean) => {
              if (selected.length === 0) return;
              for (const userId of selected) {
                await addAssignment.mutateAsync({ projectId: p.id, roleId: role.id, userId, invite });
              }
              setAssignCandidates((prev) => ({ ...prev, [role.id]: [] }));
            };
            const saveRole = () => {
              const requiredCount = Math.max(1, Number(draft.requiredCount) || 1);
              const rateEUR = draft.rateEUR.trim() ? Number(draft.rateEUR) : null;
              updateProjectRole.mutate({ id: role.id, input: { title: draft.title.trim(), comment: draft.comment.trim() || null, requiredCount, rateEUR } });
            };
            return (
              <Card key={role.id}>
                <div className="row row--between">
                  <div style={{ minWidth: 0 }}>
                    <p className="card__title">{role.title}</p>
                    {role.comment && <p className="card__subtitle" style={{ marginTop: 4, whiteSpace: "pre-wrap" }}>{role.comment}</p>}
                    <div className="row" style={{ gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                      <Chip label={`${filled}/${role.requiredCount}`} tone={closed ? "ok" : "warn"} />
                      {pending > 0 && <Chip label={`ждут ${pending}`} tone="info" />}
                      {openSeats > 0 && <Chip label={`мест ${openSeats}`} tone="neutral" />}
                      {closed && <Chip label="закрыто" tone="ok" />}
                      {role.rateEUR != null && <Chip label={`${role.requiredCount * role.rateEUR} €`} tone="neutral" />}
                      {role.timingSource === "events" && <Chip label="время по событиям" tone="info" />}
                    </div>
                  </div>
                  <div className="row" style={{ gap: 8 }}>
                    {canAssign && (
                      <>
                        <button type="button" className={`chip ${role.dressCodeEnabled ? "chip--warn chip--solid" : "chip--neutral"}`} aria-pressed={role.dressCodeEnabled} disabled={updateProjectRole.isPending} onClick={() => updateProjectRole.mutate({ id: role.id, input: { dressCodeEnabled: !role.dressCodeEnabled } })}>👔 {role.dressCodeEnabled ? "Дресс-код роли" : "Без дресс-кода"}</button>
                        <RoleEngagementPicker
                          startsAt={role.startsAt}
                          endsAt={role.endsAt}
                          fallbackStartsAt={role.effectiveStartsAt}
                          fallbackEndsAt={role.effectiveEndsAt}
                          disabled={updateProjectRole.isPending}
                          onSave={(startsAt, endsAt) => updateProjectRole.mutateAsync({ id: role.id, input: { startsAt, endsAt } })}
                        />
                        <button
                          className="icon-btn icon-btn--danger"
                          aria-label="Удалить роль"
                          title="Удалить роль"
                          disabled={deleteProjectRole.isPending}
                          onClick={() => confirm("Удалить роль вместе с кандидатами?") && deleteProjectRole.mutate(role.id)}
                        >
                          <ProjectGlyph type="close" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
                {roleAssignments.length > 0 && (
                  <div className="stack" style={{ gap: 6, marginTop: 10 }}>
                    {[...roleAssignments].sort((a, b) => assignmentRank(a.status) - assignmentRank(b.status)).map((a) => {
                      const st = ASSIGN_STATUS[a.status];
                      return (
                        <div key={a.id} className="row row--between" style={{ gap: 8, borderRadius: 10, padding: "4px 6px", background: confirmedIds.has(a.userId) && (assignments.data ?? []).filter(x => x.userId === a.userId && (x.status === "added" || x.status === "accepted")).length > 1 ? "color-mix(in srgb, var(--warn) 9%, transparent)" : undefined }}>
                          <div className="row" style={{ gap: 6, minWidth: 0 }}>
                            <Chip label={userName(a.userId)} tone={a.status === "declined" || a.status === "cancelled" ? "neutral" : "ok"} />
                            <Chip label={st.label} tone={st.tone} />
                            {a.cancellationReason && <span className="card__subtitle">{inviteCancellationReasonLabel[a.cancellationReason]}</span>}
                          </div>
                          {canAssign && (
                            <div className="row"><button
                              className="icon-btn"
                              aria-label="Снять кандидата"
                              title="Снять"
                              disabled={removeAssignment.isPending}
                              onClick={() => removeAssignment.mutate(a.id)}
                            >
                              <ProjectGlyph type="close" />
                            </button></div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
                {canAssign && (
                  <div className="stack" style={{ gap: 8, marginTop: 10 }}>
                    <div className="row">
                      <Field label="Роль">
                        <Input
                          value={draft.title}
                          onChange={(e) => setRoleDrafts((prev) => ({ ...prev, [role.id]: { ...draft, title: e.target.value } }))}
                        />
                      </Field>
                      <Field label="Нужно">
                        <Input
                          type="number"
                          min="1"
                          value={draft.requiredCount}
                          onChange={(e) => setRoleDrafts((prev) => ({ ...prev, [role.id]: { ...draft, requiredCount: e.target.value } }))}
                        />
                      </Field>
                      <Field label="€">
                        <Input
                          type="number"
                          min="0"
                          value={draft.rateEUR}
                          onChange={(e) => setRoleDrafts((prev) => ({ ...prev, [role.id]: { ...draft, rateEUR: e.target.value } }))}
                        />
                      </Field>
                      <Button variant="secondary" disabled={updateProjectRole.isPending || !draft.title.trim()} onClick={saveRole}>
                        ✓
                      </Button>
                    </div>
                    <Field label="Комментарий к позиции">
                      <Textarea
                        value={draft.comment}
                        maxLength={2000}
                        onChange={(e) => setRoleDrafts((prev) => ({ ...prev, [role.id]: { ...draft, comment: e.target.value } }))}
                        placeholder="Только для приложения и Telegram-приглашения"
                      />
                    </Field>
                    {available.length > 0 && (
                      <>
                        <CandidatePicker
                          people={available}
                          selectedIds={selected}
                          query={candidateQueries[role.id] ?? ""}
                          onQuery={(value) => setCandidateQueries((prev) => ({ ...prev, [role.id]: value }))}
                          onToggle={toggleCandidate}
                          combinedIds={confirmedIds}
                        />
                        <div className="row">
                          <Button
                            variant="secondary"
                            block
                            disabled={!directAddAllowed || addAssignment.isPending}
                            title={selected.length > openSeats ? `Свободно мест: ${openSeats}` : "Добавить без Telegram"}
                            onClick={() => void submit(false)}
                          >
                            ✓
                          </Button>
                          <Button block disabled={selected.length === 0 || addAssignment.isPending} onClick={() => void submit(true)}>
                            TG
                          </Button>
                        </div>
                      </>
                    )}
                    {(declined > 0 || cancelled > 0) && (
                      <p className="card__subtitle">
                        {declined > 0 ? `отклонено ${declined}` : ""}{declined > 0 && cancelled > 0 ? " · " : ""}{cancelled > 0 ? `отменено ${cancelled}` : ""}
                      </p>
                    )}
                  </div>
                )}
              </Card>
            );
          })}
          {(projectRoles.data ?? []).length === 0 && (assignments.data ?? []).map((a) => {
            const st = ASSIGN_STATUS[a.status];
            return (
              <Card key={a.id}>
                <div className="row row--between">
                  <p className="card__title">{a.roleNote || "Роль"}</p>
                  <Chip label={st.label} tone={st.tone} />
                            {a.cancellationReason && <span className="card__subtitle">{inviteCancellationReasonLabel[a.cancellationReason]}</span>}
                </div>
                <p className="card__subtitle" style={{ marginTop: 2 }}>
                  {userName(a.userId)}{a.rateEUR != null ? ` · ${a.rateEUR} €` : ""}
                </p>
              </Card>
            );
          })}
        </div>
      )}
      {canAssign && (() => {
        const count = Math.max(1, Number(roleCount) || 1);
        const rateNum = roleRate.trim() ? Number(roleRate) : null;
        return (
          <Card>
            <div className="stack" style={{ gap: 8 }}>
              <div className="row">
                <Field label="Роль">
                  <Input value={roleTitle} onChange={(e) => setRoleTitle(e.target.value)} placeholder="Шеф монтажа" />
                </Field>
                <Field label="Нужно">
                  <Input type="number" min="1" value={roleCount} onChange={(e) => setRoleCount(e.target.value)} />
                </Field>
                <Field label="€">
                  <Input type="number" min="0" value={roleRate} onChange={(e) => setRoleRate(e.target.value)} placeholder="150" />
                </Field>
                <RoleEngagementPicker
                  startsAt={roleStartsAt}
                  endsAt={roleEndsAt}
                  fallbackStartsAt={p.startsAt}
                  fallbackEndsAt={p.endsAt}
                  onSave={(startsAt, endsAt) => { setRoleStartsAt(startsAt); setRoleEndsAt(endsAt); }}
                />
                <Button
                  disabled={!roleTitle.trim() || createProjectRole.isPending}
                  onClick={() =>
                    createProjectRole.mutate(
                      { projectId: p.id, input: { title: roleTitle.trim(), comment: roleComment.trim() || null, requiredCount: count, rateEUR: rateNum, startsAt: roleStartsAt, endsAt: roleEndsAt } },
                      { onSuccess: () => { setRoleTitle(""); setRoleComment(""); setRoleCount("1"); setRoleRate(""); setRoleStartsAt(null); setRoleEndsAt(null); } }
                    )
                  }
                >
                  +
                </Button>
              </div>
              <Field label="Комментарий">
                <Textarea value={roleComment} maxLength={2000} onChange={(e) => setRoleComment(e.target.value)} placeholder="Только для приложения и Telegram" />
              </Field>
            </div>
          </Card>
        );
      })()}
      {canAssign && (
        <TeamPingPanel
          people={projectPeople}
          pings={pings.data ?? []}
          reminders={reminders.data ?? []}
          pingTitle={pingTitle}
          onPingTitle={setPingTitle}
          pingMessage={pingMessage}
          onPingMessage={setPingMessage}
          onPing={(userId) => createPing.mutate({ userId, title: pingTitle.trim(), message: pingMessage.trim() || null })}
          pingPending={createPing.isPending}
          reminderPreset={reminderPreset}
          onReminderPreset={setReminderPreset}
          reminderCustomHours={reminderCustomHours}
          onReminderCustomHours={setReminderCustomHours}
          reminderMode={reminderMode}
          onReminderMode={setReminderMode}
          reminderUserIds={reminderUserIds}
          onReminderUserIds={setReminderUserIds}
          reminderQuery={reminderQuery}
          onReminderQuery={setReminderQuery}
          reminderTitle={reminderTitle}
          onReminderTitle={setReminderTitle}
          reminderNote={reminderNote}
          onReminderNote={setReminderNote}
          onCreateReminder={createReminderFromForm}
          createReminderPending={createReminder.isPending}
          onDeleteReminder={(reminderId) => deleteReminder.mutate(reminderId)}
          deleteReminderPending={deleteReminder.isPending}
        />
      )}
      <PassListSheet open={passListOpen} onClose={() => setPassListOpen(false)} projectId={p.id} crew={projectPeople} locale={locale} contractorIds={[...new Set((contractorItems.data ?? []).map(item => item.contractorId))]} />
        </>
      )}

      {currentTab === "site-order" && siteOrder.data && <SiteOrderPanel order={siteOrder.data} />}

      {/* Contractor (subrent) equipment */}
      {currentTab === "contractors" && (canReserve || (invoice.data && (invoice.data.contractorCostEUR > 0))) && (
        <>
          <SectionTitle>{t("contractors.title")}</SectionTitle>
          <ContractorEquipment projectId={id} projectStartsAt={p.startsAt} projectEndsAt={p.endsAt} projectRentalDays={p.rentalDays} canManage={canReserve} />
        </>
      )}

      {currentTab === "finance" && canFinance && invoice.data && (() => {
        const inv = invoice.data;
        const rsdRateToEUR = (fxRates.data ?? []).find((rate) => rate.currency === "RSD")?.rateToEUR ?? 0;
        const visibleEstimateDrafts = estimateDrafts.filter((line) => !line.hidden && !line.clientExcluded);
        const draftSubtotalEUR = visibleEstimateDrafts.reduce((sum, line) => sum + amountAfterDiscountEUR(Number(line.priceEUR) || 0, line.discountType, Number(line.discountValue) || 0, rsdRateToEUR), 0);
        const totalDraftDiscountEUR = discountAmountEUR(draftSubtotalEUR, totalDiscountType, Number(totalDiscountValue) || 0, rsdRateToEUR);
        const draftTotalEUR = Math.max(0, draftSubtotalEUR - totalDraftDiscountEUR);
        const invalidDraft = estimateDrafts.some((line) => !line.name.trim() || !(Number(line.qty) > 0) || Number(line.priceEUR) < 0 || Number(line.costEUR) < 0 || (line.discountType === "percent" && Number(line.discountValue) > 100)) || (totalDiscountType === "percent" && Number(totalDiscountValue) > 100);
        const dirtyDraft = JSON.stringify(estimateDrafts) !== JSON.stringify(lastEstimate.current) || totalDiscountType !== estimateSettings.data?.totalDiscountType || Number(totalDiscountValue) !== estimateSettings.data?.totalDiscountValue;
        const saveEstimateDraft = (after?: () => void) => replaceEstimateLines.mutate({
          lines: estimateDrafts.map((line) => ({
            ...(line.id.startsWith("manual-") ? {} : { id: line.id }), source: line.source, sourceRefId: line.sourceRefId, section: line.section.trim(), name: line.name.trim(), qty: Number(line.qty), priceEUR: Number(line.priceEUR) || 0, costEUR: Number(line.costEUR) || 0, discountType: line.discountType, discountValue: Math.max(0, Number(line.discountValue) || 0), comment: line.comment, hidden: line.hidden, clientExcluded: line.clientExcluded ?? false,
          })),
          settings: { totalDiscountType, totalDiscountValue: Math.max(0, Number(totalDiscountValue) || 0) },
          expectedLines: expectedEstimate.current,
        }, { onSuccess: saved => {
          const next: FinanceDraftLine[] = saved.map(line => ({id:line.id,source:line.source,sourceRefId:line.sourceRefId,section:line.section,name:line.name,qty:String(line.qty),priceEUR:String(line.priceEUR),costEUR:String(line.costEUR),discountType:line.discountType,discountValue:String(line.discountValue),comment:line.comment,hidden:line.hidden,clientExcluded:line.clientExcluded??false}));
          expectedEstimate.current=saved.map(({id,updatedAt})=>({id,updatedAt}));lastEstimate.current=next;setEstimateDrafts(next);after?.();
        }});
        const setLinePriceAfterDiscount = (index: number, value: string) => {
          const finalPriceEUR = Number(value);
          if (!Number.isFinite(finalPriceEUR) || finalPriceEUR < 0) return;
          setEstimateDrafts((rows) => rows.map((row, rowIndex) => {
            if (rowIndex !== index) return row;
            const discountValue = Math.max(0, Number(row.discountValue) || 0);
            if (row.discountType === "percent") {
              const factor = 1 - Math.min(100, discountValue) / 100;
              // A 100% discount cannot produce a positive final price. Turn it
              // into an editable undiscounted price instead of silently changing it.
              return factor > 0
                ? { ...row, priceEUR: String(finalPriceEUR / factor) }
                : { ...row, priceEUR: String(finalPriceEUR), discountValue: "0" };
            }
            const fixedDiscountEUR = row.discountType === "fixed_rsd"
              ? discountValue * rsdRateToEUR
              : discountValue;
            return { ...row, priceEUR: String(finalPriceEUR + fixedDiscountEUR) };
          }));
        };
        const Line = ({ l }: { l: { refId: string; label: string; detail: string; amountEUR: number } }) => (
          <div className="row row--between" style={{ padding: "4px 0", gap: 12 }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ color: "var(--text)" }}>{l.label}</div>
              <div className="card__subtitle">{l.detail}</div>
            </div>
            <span style={{ color: "var(--text)", whiteSpace: "nowrap" }}>{eur(l.amountEUR)}</span>
          </div>
        );
        return (
          <>
            <div className="row row--between" style={{ marginBottom: "var(--space-3)" }}>
              <SectionTitle>Экономика проекта · €</SectionTitle>
              {canManageFinance && <Button variant="secondary" onClick={() => setDeliveryOpen(true)}>+ Доставка</Button>}
            </div>
            {canManageFinance && <DeliveryCalculator open={deliveryOpen} onClose={() => setDeliveryOpen(false)} venueId={p.venueId} people={projectPeople} rsdRateToEUR={rsdRateToEUR} onApply={(quote, vehicle, amountEUR) => setEstimateDrafts((rows) => {
              const calculation = quote ? ` · ${quote.distanceKm} км · топливо ${eur(quote.fuelCostEUR)} · амортизация ${eur(quote.depreciationCostEUR)}${quote.roundTrip ? " · туда и обратно" : ""}` : "";
              const next = { id: `manual-delivery-${Date.now()}-${vehicle.id}`, source: "manual" as const, sourceRefId: null, section: "Доставка", name: "Доставка", qty: "1", priceEUR: String(amountEUR), costEUR: String(amountEUR), discountType: "percent" as const, discountValue: "0", comment: `${vehicle.model} ${vehicle.plateNumber}${calculation}`, hidden: false };
              return [...rows, next];
            })} />}
            <Card>
              <div className="row row--between">
                <div>
                  <p className="card__title">Себестоимость и цена клиенту</p>
                  <p className="card__subtitle">Это единственный источник строк для счёта.</p>
                </div>
                {canManageFinance && <Button variant="secondary" onClick={() => setEstimateDrafts((lines) => [...lines, { id: `manual-${Date.now()}`, source: "manual", sourceRefId: null, section: "Прочее", name: "", qty: "1", priceEUR: "0", costEUR: "0", discountType: "percent", discountValue: "0", comment: "", hidden: false }])}>+ Позиция</Button>}
              </div>
              <div className="stack" style={{ marginTop: 10 }}>
                {estimateDrafts.map((line, index) => !line.hidden && !line.clientExcluded && (
                  <div className="invoice-line" key={line.id}>
                    <div className="row" style={{ gap: 6 }}>
                      <Input disabled={!canManageFinance} value={line.name} onChange={(e) => setEstimateDrafts((rows) => rows.map((row, i) => i === index ? { ...row, name: e.target.value } : row))} placeholder="Наименование" />
                      {canManageFinance && <button className="icon-btn icon-btn--danger" onClick={() => setEstimateDrafts((rows) => rows.flatMap((row, i) => i !== index ? [row] : row.source === "manual" && Number(row.costEUR) === 0 && !estimateLines.data?.find(saved => saved.id === row.id)?.manualCost ? [] : [{ ...row, clientExcluded: true }]))} aria-label="Удалить позицию">×</button>}
                    </div>
                    <div className="invoice-line-grid">
                      <Input disabled={!canManageFinance} value={line.section} list="project-estimate-sections" autoComplete="on" onChange={(e) => setEstimateDrafts((rows) => rows.map((row, i) => i === index ? { ...row, section: e.target.value } : row))} placeholder="Категория" />
                      <Input disabled={!canManageFinance} type="number" value={line.qty} onChange={(e) => setEstimateDrafts((rows) => rows.map((row, i) => i === index ? { ...row, qty: e.target.value } : row))} placeholder="К" />
                      <Input disabled={!canManageFinance} type="number" step="0.01" value={line.priceEUR} onChange={(e) => setEstimateDrafts((rows) => rows.map((row, i) => i === index ? { ...row, priceEUR: e.target.value } : row))} placeholder="Ц · клиенту" />
                      <Input disabled={!canManageFinance} type="number" step="0.01" value={line.costEUR} onChange={(e) => setEstimateDrafts((rows) => rows.map((row, i) => i === index ? { ...row, costEUR: e.target.value } : row))} placeholder="СС" />
                    </div>
                    <DiscountControl
                      type={line.discountType}
                      value={line.discountValue}
                      resultEUR={amountAfterDiscountEUR(Number(line.priceEUR) || 0, line.discountType, Number(line.discountValue) || 0, rsdRateToEUR)}
                      disabled={!canManageFinance}
                      onType={(discountType) => setEstimateDrafts((rows) => rows.map((row, i) => i === index ? { ...row, discountType } : row))}
                      onValue={(discountValue) => setEstimateDrafts((rows) => rows.map((row, i) => i === index ? { ...row, discountValue } : row))}
                    />
                    <Field label="После скидки, €">
                      <Input
                        disabled={!canManageFinance}
                        type="number"
                        min="0"
                        step="0.01"
                        value={String(amountAfterDiscountEUR(Number(line.priceEUR) || 0, line.discountType, Number(line.discountValue) || 0, rsdRateToEUR))}
                        onChange={(event) => setLinePriceAfterDiscount(index, event.target.value)}
                      />
                    </Field>
                    <Input disabled={!canManageFinance} value={line.comment} onChange={(e) => setEstimateDrafts((rows) => rows.map((row, i) => i === index ? { ...row, comment: e.target.value } : row))} placeholder="Комментарий" />
                    {estimateLines.data?.find(saved=>saved.id===line.id)?.manualCost && <ManualCostControl line={estimateLines.data.find(saved=>saved.id===line.id)!} disabled={JSON.stringify(estimateDrafts)!==JSON.stringify(lastEstimate.current)} />}
                  </div>
                ))}
              </div>
              {estimateDrafts.some(line => !line.hidden && line.clientExcluded) && <details><summary>Исключено из счёта ({estimateDrafts.filter(line => !line.hidden && line.clientExcluded).length})</summary>{estimateDrafts.filter(line => !line.hidden && line.clientExcluded).map(line => <div key={line.id}><div className="row row--between"><span>{line.name} · СС {eur(Number(line.costEUR) || 0)}</span>{canManageFinance && <Button variant="ghost" onClick={() => setEstimateDrafts(rows => rows.map(row => row.id === line.id ? { ...row, clientExcluded: false } : row))}>Вернуть в счёт</Button>}</div>{estimateLines.data?.find(saved=>saved.id===line.id)?.manualCost && <ManualCostControl line={estimateLines.data.find(saved=>saved.id===line.id)!} disabled={dirtyDraft}/>}</div>)}</details>}
              <datalist id="project-estimate-sections">{estimateSectionSuggestions.map((section) => <option key={section} value={section} />)}</datalist>
              <div className="project-estimate-total">
                <div>
                  <p className="card__title">Скидка на общую сумму</p>
                  <p className="card__subtitle">До общей скидки {eur(draftSubtotalEUR)} · скидка {eur(totalDraftDiscountEUR)}</p>
                </div>
                <DiscountControl type={totalDiscountType} value={totalDiscountValue} resultEUR={draftTotalEUR} disabled={!canManageFinance} onType={setTotalDiscountType} onValue={setTotalDiscountValue} />
                <div className="row row--between"><span className="card__title">Итого клиенту</span><span className="card__title">{eur(draftTotalEUR)}</span></div>
              </div>
              {!rsdRateToEUR && (totalDiscountType === "fixed_rsd" || estimateDrafts.some((line) => line.discountType === "fixed_rsd")) && <p className="card__subtitle discount-rate-warning">Чтобы применить скидку в динарах, задайте курс RSD в настройках.</p>}
              {replaceEstimateLines.isError && <p role="alert" className="card__subtitle">{replaceEstimateLines.error?.message ?? "Не удалось сохранить смету"}. Счёт не обновлён.</p>}
              {canManageFinance && <Button block disabled={replaceEstimateLines.isPending || setEstimateSettings.isPending || invalidDraft || !estimateSeeded} onClick={() => saveEstimateDraft()}>Сохранить €</Button>}
            </Card>
            <Card>
              <p className="card__title">Деньги по проекту</p>
              <div className="project-stat-grid">
                <FinanceTile
                  icon="finance"
                  label={inv.dueEUR >= 0 ? t("finance.clientDebt") : "Переплата"}
                  value={eur(Math.abs(inv.dueEUR))}
                  tone={inv.dueEUR > 0 ? "var(--danger)" : "var(--ok)"}
                />
                <FinanceTile
                  icon="contractors"
                  label={t("finance.payables")}
                  value={eur(inv.contractorCostEUR + inv.laborEUR)}
                  tone={inv.contractorCostEUR + inv.laborEUR > 0 ? "var(--warn)" : "var(--ok)"}
                />
                <FinanceTile icon="finance" label={t("finance.revenue")} value={eur(inv.invoiceEUR)} />
                <FinanceTile icon="overview" label={t("finance.net")} value={eur(inv.profitEUR)} tone={inv.profitEUR >= 0 ? "var(--ok)" : "var(--alert)"} />
              </div>
              <p className="card__subtitle" style={{ marginTop: 8 }}>
                {t("finance.clientDebt")} — по смете и оплатам.
              </p>
            </Card>
            <Card>
              <div className="invoice-message-titlebar">
                <p className="card__title">Счёт за прокат · {inv.days} сут</p>
                <div className="invoice-message-controls" aria-label="Язык сообщения">
                  {(["SR", "EN", "RU"] as const).map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      className={`invoice-message-lang ${invoiceMessageLang === lang ? "invoice-message-lang--active" : ""}`}
                      aria-pressed={invoiceMessageLang === lang}
                      onClick={() => setInvoiceMessageLang(lang)}
                    >
                      {lang}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="icon-btn invoice-message-copy"
                    aria-label="Скопировать текст"
                    title="Скопировать текст"
                    onClick={() => void copyInvoiceMessage(p.name, inv, invoiceMessageLang)}
                  >
                    ⧉
                  </button>
                </div>
              </div>
              {inv.rentalLines.filter(clientInvoiceLineVisible).length === 0 ? (
                <p className="card__subtitle" style={{ marginTop: 4 }}>Броней оборудования нет</p>
              ) : (
                <div style={{ marginTop: 6 }}>{inv.rentalLines.filter(clientInvoiceLineVisible).map((l) => <Line key={l.refId} l={l} />)}</div>
              )}
              {inv.discountEUR > 0 && <>
                <div className="row row--between" style={{ padding: "4px 0", marginTop: 6 }}><span className="card__subtitle">До общей скидки</span><span>{eur(inv.subtotalEUR)}</span></div>
                <div className="row row--between" style={{ padding: "4px 0" }}><span className="card__subtitle">Общая скидка</span><span>−{eur(inv.discountEUR)}</span></div>
              </>}
              <div className="row row--between" style={{ marginTop: 8, borderTop: "1px solid var(--bdr)", paddingTop: 8 }}>
                <span className="card__title">К оплате клиентом</span>
                <span className="card__title">{eur(inv.invoiceEUR)}</span>
              </div>
            </Card>

            <Card>
              <p className="card__title">Расходы по проекту</p>
              <div style={{ marginTop: 6 }}>{inv.laborLines.map((l) => <Line key={l.refId} l={l} />)}</div>
              <div className="row row--between" style={{ padding: "4px 0" }}>
                <span className="card__subtitle">Команда, итого</span>
                <span style={{ color: "var(--text)" }}>{eur(inv.laborEUR)}</span>
              </div>
              {inv.contractorCostEUR > 0 && (
                <div className="row row--between" style={{ padding: "4px 0" }}>
                <span className="card__subtitle">{t("finance.subrentCost")}</span>
                  <span style={{ color: "var(--text)" }}>{eur(inv.contractorCostEUR)}</span>
                </div>
              )}
              {inv.recordedExpenseEUR > 0 && (
                <div className="row row--between" style={{ padding: "4px 0" }}>
                  <span className="card__subtitle">Прочие расходы (ремонт/закупки)</span>
                  <span style={{ color: "var(--text)" }}>{eur(inv.recordedExpenseEUR)}</span>
                </div>
              )}
              <div className="row row--between" style={{ marginTop: 8, borderTop: "1px solid var(--bdr)", paddingTop: 8 }}>
                <span className="card__title">Итого расходы</span>
                <span className="card__title">{eur(inv.costEUR)}</span>
              </div>
            </Card>

            <Button block variant="secondary" disabled={replaceEstimateLines.isPending || (canManageFinance && (!estimateSeeded || !estimateSettings.data || (dirtyDraft && invalidDraft)))} onClick={() => {
              const openInvoice = () => navigate(`/projects/${p.id}/invoice`);
              if (canManageFinance && dirtyDraft) saveEstimateDraft(openInvoice); else openInvoice();
            }}>
              Сформировать счёт
            </Button>
            {invoiceVersions.length > 0 && (
              <Card>
                <p className="card__title">Версии сметы</p>
                <div style={{ marginTop: 6 }}>
                  {invoiceVersions.slice(0, 5).map((version) => (
                    <div key={version.id} className="row row--between" style={{ padding: "5px 0", gap: 10 }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ color: "var(--text)" }}>{version.number || "Смета"} · {version.lang}</div>
                        <div className="card__subtitle">{configuredDate(version.date)} · {dateTime(version.createdAt)}</div>
                      </div>
                      <span style={{ color: "var(--text)", whiteSpace: "nowrap" }}>{eur(version.totalEUR)}</span>
                    </div>
                  ))}
                </div>
              </Card>
            )}
          </>
        );
      })()}

      <ResolveReservationSheet
        reservation={resolving}
        model={resolving ? (models.data ?? []).find((model) => model.id === resolving.modelId) ?? null : null}
        assignedUnitIds={resolvingAssigned}
        onClose={() => { setResolving(null); setResolvingAssigned(undefined); }}
      />
      <EditProjectSheet open={editOpen} project={p} clients={clients.data ?? []} onClose={() => setEditOpen(false)} />
      <DuplicateProjectSheet open={duplicateOpen} project={p} onClose={() => setDuplicateOpen(false)} />
      <ProjectCompletionSheet open={!!completionCheck} projectId={p.id} check={completionCheck} accounts={accounts.data ?? []} canAutoResolve={can("projects.complete.override")} onClose={() => setCompletionCheck(null)} onCompleted={() => { setCompletionCheck(null); void project.refetch(); }} onWriteoff={async () => { setCompletionCheck(await api.get<ProjectCompletionCheck>(`/api/projects/${p.id}/completion-check`)); void project.refetch(); }} />
    </div>
  );
}

type ProjectCompletionCheck = {
  canComplete: boolean;
  canAutoResolve: boolean;
  issues: { code: string; title: string; detail: string; autoResolvable: boolean }[];
};

function ProjectCompletionSheet({ open, projectId, check, accounts, canAutoResolve, onClose, onCompleted, onWriteoff }: {
  open: boolean;
  projectId: string;
  check: ProjectCompletionCheck | null;
  accounts: Finance.AccountDTO[];
  canAutoResolve: boolean;
  onClose: () => void;
  onCompleted: () => void;
  onWriteoff: () => Promise<void>;
}) {
  const { can } = useSession();
  const [accountId, setAccountId] = useState("");
  const [busy, setBusy] = useState(false);
  const issues = check?.issues ?? [];
  const requiresAccount = issues.some(issue => ["client_debt", "crew_payment", "contractor_payment"].includes(issue.code));
  const canResolve = canAutoResolve && issues.every(issue => issue.autoResolvable) && (!requiresAccount || !!accountId);
  const complete = async () => {
    setBusy(true);
    try {
      await api.post(`/api/projects/${projectId}/complete-manually`, accountId ? { accountId } : {});
      toast("success", "Проект завершён, обязательства проведены");
      onCompleted();
    } catch (error) {
      toast("error", error instanceof Error ? error.message : "Не удалось завершить проект");
    } finally { setBusy(false); }
  };
  const writeoff = async () => {
    if (!window.confirm("Списать остаток долга клиента без поступления на счёт?")) return;
    setBusy(true);
    try { await api.post(`/api/projects/${projectId}/debt-writeoff`, {}); toast("success", "Долг списан"); await onWriteoff(); }
    catch (error) { toast("error", error instanceof Error ? error.message : "Не удалось списать долг"); }
    finally { setBusy(false); }
  };
  return <Sheet open={open} title="Проверка перед завершением" onClose={onClose}>
    <div className="stack" style={{ padding: "0 var(--space-4) var(--space-4)" }}>
      {issues.length === 0 ? <p>Открытых обязательств нет. Проект можно завершить.</p> : <>
        <p className="card__subtitle">Проект не будет завершён, пока эти факты не будут урегулированы.</p>
        {issues.map((issue, index) => <Card key={`${issue.code}-${index}`} className="card--flat"><strong>{issue.title}</strong><p className="card__subtitle" style={{ marginTop: 4 }}>{issue.detail}</p>{!issue.autoResolvable && <p className="card__subtitle" style={{ color: "var(--alert)", marginTop: 4 }}>Нужно закрыть вручную.</p>}</Card>)}
        {issues.some(issue => issue.code === "client_debt") && can("operations.finance.writeoff") && <Button variant="secondary" disabled={busy} onClick={writeoff}>Списать долг</Button>}
      </>}
      {canAutoResolve && requiresAccount && <Field label="EUR-счёт для подтверждаемых оплат"><Select value={accountId} onChange={event => setAccountId(event.target.value)} options={[{ value: "", label: "Выберите счёт" }, ...accounts.filter(account => account.currency === "EUR").map(account => ({ value: account.id, label: account.name }))]} /></Field>}
      {issues.length === 0 && canAutoResolve && <Button disabled={busy} onClick={complete}>Завершить проект</Button>}
      {issues.length > 0 && canAutoResolve && <Button disabled={busy || !canResolve} onClick={complete}>Подтвердить факты и завершить</Button>}
      <Button variant="secondary" onClick={onClose}>Отмена</Button>
    </div>
  </Sheet>;
}

function DiscountControl({ type, value, resultEUR, disabled, onType, onValue }: {
  type: Finance.DiscountType;
  value: string;
  resultEUR: number;
  disabled: boolean;
  onType: (type: Finance.DiscountType) => void;
  onValue: (value: string) => void;
}) {
  return (
    <div className="discount-control">
      <div className="discount-switch" role="group" aria-label="Тип скидки">
        <button type="button" className={type === "percent" ? "is-active" : ""} aria-pressed={type === "percent"} disabled={disabled} onClick={() => onType("percent")}>%</button>
        <button type="button" className={type === "fixed_rsd" ? "is-active" : ""} aria-pressed={type === "fixed_rsd"} disabled={disabled} onClick={() => onType("fixed_rsd")}>DIN</button>
        <button type="button" className={type === "fixed_eur" ? "is-active" : ""} aria-pressed={type === "fixed_eur"} disabled={disabled} onClick={() => onType("fixed_eur")}>EUR</button>
      </div>
      <Input disabled={disabled} type="number" min="0" max={type === "percent" ? "100" : undefined} step="0.01" value={value} onChange={(event) => onValue(event.target.value)} aria-label={type === "percent" ? "Скидка в процентах" : type === "fixed_rsd" ? "Скидка в динарах" : "Скидка в евро"} />
      {Number(value) > 0 && <span className="discount-result">После скидки {eur(resultEUR)}</span>}
    </div>
  );
}

export function DeliveryCalculator({ open, onClose, venueId, people, rsdRateToEUR, onApply }: { open: boolean; onClose: () => void; venueId: string | null; people: People.UserDTO[]; rsdRateToEUR: number; onApply: (quote: Transport.RouteQuoteDTO | null, vehicle: Transport.VehicleDTO, amountEUR: number) => void }) {
  const venues = useVenues(), warehouses = useWarehouses(), vehicles = useVehicles(), config = useTransportConfig(), quote = useRouteQuote();
  const venue = (venues.data ?? []).find((item) => item.id === venueId);
  const [warehouseId, setWarehouseId] = useState("");
  const [vehicleId, setVehicleId] = useState("");
  const [fuelPrice, setFuelPrice] = useState("");
  const [distance, setDistance] = useState("");
  const [roundTrip, setRoundTrip] = useState(true);
  const [manualAmount, setManualAmount] = useState("");
  const [outputCost, setOutputCost] = useState("");
  const [manualMode, setManualMode] = useState(false);
  const selectedWarehouse = (warehouses.data ?? []).find((item) => item.id === (warehouseId || warehouses.data?.find((item) => item.isDefault)?.id));
  const selectedVehicle = (vehicles.data ?? []).find((item) => item.id === (vehicleId || vehicles.data?.[0]?.id));
  const compatibleDrivers = selectedVehicle ? people.filter((person) => person.drivingLicenseCategories.includes(selectedVehicle.requiredLicenseCategory)) : [];
  const calculate = () => {
    if (!selectedWarehouse?.address || !venue?.address || !selectedVehicle) return;
    quote.mutate(
      { originAddress: selectedWarehouse.address, destinationAddress: venue.address, vehicleId: selectedVehicle.id, fuelPriceEURPerL: fuelPrice.trim() ? Number(fuelPrice) : undefined, rsdRateToEUR: rsdRateToEUR || undefined, roundTrip, distanceKmOverride: distance ? Number(distance) : null },
      { onSuccess: (result) => setOutputCost(String(result.totalCostEUR)) },
    );
  };
  const addManualDelivery = () => {
    if (!selectedVehicle) return;
    onApply(null, selectedVehicle, Number(manualAmount));
    onClose();
  };
  const addCalculatedDelivery = () => {
    if (!quote.data || !selectedVehicle) return;
    onApply(quote.data, selectedVehicle, Number(outputCost));
    setOutputCost("");
    quote.reset();
    onClose();
  };
  return <Sheet open={open} onClose={onClose} title="Доставка"><div className="stack" style={{ padding: "0 var(--space-4) var(--space-4)" }}><div className="row row--between"><div><p className="card__subtitle">Маршрут, километраж и топливо по автомобилю</p></div>{config.data && <Chip label={config.data.googleMapsConfigured ? "Google Maps" : "ручной км"} tone={config.data.googleMapsConfigured ? "ok" : "warn"} />}</div>
    <div className="discount-switch" role="group" aria-label="Способ расчёта доставки" style={{ marginTop: 10 }}><button type="button" className={!manualMode ? "is-active" : ""} onClick={() => setManualMode(false)}>По маршруту</button><button type="button" className={manualMode ? "is-active" : ""} onClick={() => setManualMode(true)}>Сумма вручную</button></div>
    {manualMode ? <><div className="row"><Field label="Автомобиль"><Select value={vehicleId || selectedVehicle?.id || ""} onChange={e => setVehicleId(e.target.value)} options={(vehicles.data ?? []).map(item => ({ value: item.id, label: `${item.plateNumber} · ${item.model}` }))} /></Field><Field label="Сумма доставки, €"><Input type="number" min="0" step="0.01" value={manualAmount} onChange={e => setManualAmount(e.target.value)} placeholder="50" /></Field></div><Button block disabled={!selectedVehicle || !(Number(manualAmount) > 0)} onClick={addManualDelivery}>Добавить в €</Button></> : <>
    <div className="row" style={{ marginTop: 10 }}><Field label="Откуда"><Select value={warehouseId || selectedWarehouse?.id || ""} onChange={e => setWarehouseId(e.target.value)} options={(warehouses.data ?? []).map(item => ({ value: item.id, label: item.name }))} /></Field><Field label="Куда"><Input disabled value={venue?.address ?? "Укажите адрес площадки"} /></Field></div>
    <div className="row"><Field label="Автомобиль"><Select value={vehicleId || selectedVehicle?.id || ""} onChange={e => setVehicleId(e.target.value)} options={(vehicles.data ?? []).map(item => ({ value: item.id, label: `${item.plateNumber} · ${item.model} · права ${item.requiredLicenseCategory}` }))} /></Field><Field label="Топливо, €/л (необязательно)"><Input type="number" min="0" step="0.001" value={fuelPrice} onChange={e => setFuelPrice(e.target.value)} placeholder="Автоматически по официальной цене" /></Field>{!config.data?.googleMapsConfigured && <Field label="Км в одну сторону"><Input type="number" step="0.1" value={distance} onChange={e => setDistance(e.target.value)} placeholder="25" /></Field>}</div>
    {selectedVehicle && <p className="card__subtitle" style={{ marginBottom: 8 }}>Совместимые водители в команде: {compatibleDrivers.length ? compatibleDrivers.map(person => personName(person)).join(", ") : `нет людей с категорией ${selectedVehicle.requiredLicenseCategory}`}</p>}
    <label className="row row--between" style={{ marginBottom: 10 }}>Туда и обратно <input className="toggle-switch" type="checkbox" checked={roundTrip} onChange={e => setRoundTrip(e.target.checked)} /></label>
    <Button block disabled={!selectedWarehouse?.address || !venue?.address || !selectedVehicle || (!config.data?.googleMapsConfigured && !(Number(distance) > 0)) || quote.isPending} onClick={calculate}>Рассчитать доставку</Button>
    {quote.data && <div className="stack" style={{ marginTop: 10 }}><span>{quote.data.distanceKm} км · {quote.data.fuelLitres} л × {quote.data.fuelPriceEURPerL} €/л ({quote.data.fuelPriceSource === "serbia_ministry" ? `официальная цена${quote.data.fuelPriceRSDPerL ? ` ${quote.data.fuelPriceRSDPerL} RSD/л` : ""}` : quote.data.fuelPriceSource === "manual" ? "вручную" : "без топлива"}) · топливо {eur(quote.data.fuelCostEUR)} + амортизация {eur(quote.data.depreciationCostEUR)} = расчёт {eur(quote.data.totalCostEUR)}</span><div className="row row--between"><Field label="Итоговая себестоимость, €"><Input type="number" min="0" step="0.01" value={outputCost} onChange={e => setOutputCost(e.target.value)} /></Field><Button variant="secondary" disabled={!selectedVehicle || !(Number(outputCost) >= 0)} onClick={addCalculatedDelivery}>Добавить строку «Доставка»</Button></div></div>}</>}
  </div></Sheet>;
}

function TeamPingPanel({
  people,
  pings,
  reminders,
  pingTitle,
  onPingTitle,
  pingMessage,
  onPingMessage,
  onPing,
  pingPending,
  reminderPreset,
  onReminderPreset,
  reminderCustomHours,
  onReminderCustomHours,
  reminderMode,
  onReminderMode,
  reminderUserIds,
  onReminderUserIds,
  reminderQuery,
  onReminderQuery,
  reminderTitle,
  onReminderTitle,
  reminderNote,
  onReminderNote,
  onCreateReminder,
  createReminderPending,
  onDeleteReminder,
  deleteReminderPending,
}: {
  people: People.UserDTO[];
  pings: Projects.ProjectPingDTO[];
  reminders: Projects.ProjectReminderDTO[];
  pingTitle: string;
  onPingTitle: (value: string) => void;
  pingMessage: string;
  onPingMessage: (value: string) => void;
  onPing: (userId: string) => void;
  pingPending: boolean;
  reminderPreset: string;
  onReminderPreset: (value: string) => void;
  reminderCustomHours: string;
  onReminderCustomHours: (value: string) => void;
  reminderMode: Projects.ProjectReminderRecipientMode;
  onReminderMode: (value: Projects.ProjectReminderRecipientMode) => void;
  reminderUserIds: string[];
  onReminderUserIds: (value: string[]) => void;
  reminderQuery: string;
  onReminderQuery: (value: string) => void;
  reminderTitle: string;
  onReminderTitle: (value: string) => void;
  reminderNote: string;
  onReminderNote: (value: string) => void;
  onCreateReminder: () => void;
  createReminderPending: boolean;
  onDeleteReminder: (reminderId: string) => void;
  deleteReminderPending: boolean;
}) {
  const selectedModeHasPeople = reminderMode !== "selected" || reminderUserIds.length > 0;
  const canCreateReminder = people.length > 0 && selectedModeHasPeople && !!reminderTitle.trim() && !createReminderPending;
  const toggleReminderUser = (userId: string) => {
    onReminderUserIds(reminderUserIds.includes(userId) ? reminderUserIds.filter((id) => id !== userId) : [...reminderUserIds, userId]);
  };
  const nameById = (userId: string) => personName(people.find((person) => person.id === userId), "Человек");

  return (
    <Card>
      <div className="row row--between" style={{ alignItems: "center" }}>
        <p className="card__title">Пинги и напоминания</p>
        <Chip label={String(people.length)} tone="info" />
      </div>

      <div className="stack" style={{ gap: 10, marginTop: 10 }}>
        <p className="card__subtitle">Отправить пинг сейчас</p>
        <Field label="Название">
          <Input value={pingTitle} onChange={(e) => onPingTitle(e.target.value)} placeholder="Например, подтверждение участия" />
        </Field>
        <Field label="Описание">
          <Input value={pingMessage} onChange={(e) => onPingMessage(e.target.value)} placeholder="Сообщение для получателя" />
        </Field>
        <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
          {people.map((person) => (
            <button
              key={person.id}
              className="chip chip--neutral"
              style={{ border: "none", cursor: pingPending || !pingTitle.trim() ? "not-allowed" : "pointer" }}
              disabled={pingPending || !pingTitle.trim()}
              onClick={() => onPing(person.id)}
              type="button"
              title="Отправить пинг"
            >
              {personName(person)} · TG
            </button>
          ))}
          {people.length === 0 && <span className="card__subtitle">В команде пока никого</span>}
        </div>
      </div>

      <div className="stack" style={{ gap: 10, marginTop: 14 }}>
        <p className="card__subtitle">Запланировать напоминание</p>
        <Field label="Название">
          <Input value={reminderTitle} onChange={(e) => onReminderTitle(e.target.value)} placeholder="Например, подтверждение участия" />
        </Field>
        <Field label="Описание">
          <Input value={reminderNote} onChange={(e) => onReminderNote(e.target.value)} placeholder="Сообщение для получателя" />
        </Field>
        <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
          {REMINDER_PRESETS.map((preset) => (
            <button
              key={preset.minutes}
              type="button"
              className={`chip ${reminderPreset === String(preset.minutes) ? "chip--accent chip--solid" : "chip--neutral"}`}
              style={{ border: "none", cursor: "pointer" }}
              onClick={() => onReminderPreset(String(preset.minutes))}
            >
              {preset.label}
            </button>
          ))}
        </div>
        {reminderPreset === "0" && (
          <Field label="Часы до старта">
            <Input type="number" min="1" value={reminderCustomHours} onChange={(e) => onReminderCustomHours(e.target.value)} placeholder="12" />
          </Field>
        )}
        <div className="row">
          <Field label="Кому">
            <Select
              value={reminderMode}
              onChange={(e) => onReminderMode(e.target.value as Projects.ProjectReminderRecipientMode)}
              options={[
                { value: "project_team", label: "Вся команда" },
                { value: "selected", label: "Выбрать" },
              ]}
            />
          </Field>
          <Button variant="secondary" disabled={!canCreateReminder} onClick={onCreateReminder}>
            +
          </Button>
        </div>
        {reminderMode === "selected" && (
          <CandidatePicker
            people={people}
            selectedIds={reminderUserIds}
            query={reminderQuery}
            onQuery={onReminderQuery}
            onToggle={toggleReminderUser}
          />
        )}
      </div>

      {reminders.length > 0 && (
        <div className="stack" style={{ gap: 6, marginTop: 14 }}>
          {reminders.map((reminder) => (
            <div key={reminder.id} className="row row--between" style={{ gap: 8 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ color: "var(--text)", fontWeight: 800 }}>{reminder.title}</div>
                <div className="card__subtitle">
                  {reminderOffsetLabel(reminder.offsetMinutes)} до старта · {reminder.recipientMode === "project_team" ? "вся команда" : `${reminder.userIds.length} выбрано`}
                  {reminder.sentAt ? ` · отправлено ${dateTime(reminder.sentAt)}` : ""}
                </div>
              </div>
              {!reminder.sentAt && (
                <Button variant="ghost" disabled={deleteReminderPending} onClick={() => onDeleteReminder(reminder.id)}>
                  ×
                </Button>
              )}
            </div>
          ))}
        </div>
      )}

      {pings.length > 0 && (
        <div className="stack" style={{ gap: 6, marginTop: 14 }}>
          {pings.slice(0, 6).map((ping) => {
            const status = PING_STATUS[ping.status];
            return (
              <div key={ping.id} className="row row--between" style={{ gap: 8 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ color: "var(--text)", fontWeight: 800 }}>{ping.title}</div>
                  <div className="card__subtitle">{nameById(ping.userId)} · {dateTime(ping.createdAt)}</div>
                </div>
                <Chip label={status.label} tone={status.tone} />
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

function reminderOffsetLabel(minutes: number): string {
  if (minutes >= 24 * 60 && minutes % (24 * 60) === 0) return `${minutes / (24 * 60)}д`;
  if (minutes >= 60 && minutes % 60 === 0) return `${minutes / 60}ч`;
  return `${minutes}м`;
}

function CandidatePicker({
  people,
  selectedIds,
  query,
  onQuery,
  onToggle,
  combinedIds,
}: {
  people: People.UserDTO[];
  selectedIds: string[];
  query: string;
  onQuery: (value: string) => void;
  onToggle: (userId: string) => void;
  combinedIds?: Set<string>;
}) {
  const selected = selectedIds.map((id) => people.find((p) => p.id === id)).filter(Boolean) as People.UserDTO[];
  const q = query.trim().toLowerCase();
  const results = people
    .filter((p) => !selectedIds.includes(p.id))
    .filter((p) => {
      if (!q) return true;
      return personMatches(p, q);
    })
    .slice(0, 8);

  return (
    <div className="stack" style={{ gap: 8 }}>
      {selected.length > 0 && (
        <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
          {selected.map((u) => (
            <button
              key={u.id}
              className={`chip ${combinedIds?.has(u.id) ? "chip--warn" : "chip--accent"} chip--solid`}
              style={{ border: "none", cursor: "pointer" }}
              onClick={() => onToggle(u.id)}
              type="button"
              title="Убрать из выбора"
            >
              {personName(u)} ×
            </button>
          ))}
        </div>
      )}
      <Input value={query} onChange={(e) => onQuery(e.target.value)} placeholder="Найти человека" />
      <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
        {results.map((u) => (
          <button
            key={u.id}
            className={`chip ${combinedIds?.has(u.id) ? "chip--warn" : "chip--neutral"}`}
            style={{ border: "none", cursor: "pointer" }}
            onClick={() => onToggle(u.id)}
            type="button"
          >
            {personName(u)}{combinedIds?.has(u.id) ? " · совмещение" : ""}
          </button>
        ))}
        {results.length === 0 && <span className="card__subtitle">Никого не найдено</span>}
      </div>
    </div>
  );
}

function ReservationAvailabilityLine({
  availability,
  requested = 0,
  compact = false,
}: {
  availability: Projects.ReservationAvailabilityDTO;
  requested?: number;
  compact?: boolean;
}) {
  const plannedFree = availability.plannedAvailable ?? availability.free;
  const guaranteedFree = availability.guaranteedFree ?? availability.free;
  const shortageAfterRequest = Math.max(0, requested - guaranteedFree);
  const freeAfterRequest = Math.max(0, guaranteedFree - requested);
  const shortage = requested > 0 ? shortageAfterRequest : availability.shortage;
  const free = requested > 0 ? freeAfterRequest : guaranteedFree;
  return (
    <div className="row" style={{ flexWrap: "wrap", gap: 6, marginTop: compact ? 6 : 10 }}>
      <Chip label={`свободно ${free}`} tone={shortage ? "warn" : "ok"} />
      <Chip label={`сейчас ${availability.availableNow ?? "—"}`} tone="neutral" />
      <Chip label={`на период ${plannedFree}`} tone="neutral" />
      {requested > 0 && <Chip label={`после запроса ${freeAfterRequest}`} tone={shortage ? "warn" : "neutral"} />}
      <Chip label={`всего ${availability.total}`} tone="neutral" />
      {shortage > 0 && <Chip label={`не хватает ${shortage}`} tone="warn" />}
      {availability.reason && <span className="card__subtitle" role="status">{availability.reason}</span>}
    </div>
  );
}

function ModelAutocomplete({
  models,
  searchData,
  value,
  query,
  debouncedQuery,
  open,
  onOpen,
  onQuery,
  onSelect,
}: {
  models: Equipment.EquipmentModelDTO[];
  searchData: EquipmentSearchData;
  value: string;
  query: string;
  debouncedQuery: string;
  open: boolean;
  onOpen: (open: boolean) => void;
  onQuery: (value: string) => void;
  onSelect: (model: Equipment.EquipmentModelDTO) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<"top" | "bottom">("bottom");
  const [activeIndex, setActiveIndex] = useState(0);
  const selected = models.find((model) => model.id === value) ?? null;
  const results = useMemo(
    () => models.filter((model) => debouncedQuery.trim() && equipmentModelMatches(model, debouncedQuery, searchData)).slice(0, 8),
    [debouncedQuery, models, searchData]
  );
  const searching = query.trim() !== debouncedQuery.trim();
  const showList = open && query.trim().length > 0;
  useEffect(() => {
    if (!showList) return;
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    const below = window.innerHeight - rect.bottom;
    const above = rect.top;
    setPlacement(below < 260 && above > below ? "top" : "bottom");
  }, [showList, query, debouncedQuery]);
  useEffect(() => setActiveIndex(0), [debouncedQuery]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      onOpen(true);
      if (!results.length) return;
      setActiveIndex((current) => event.key === "ArrowDown"
        ? (current + 1) % results.length
        : (current - 1 + results.length) % results.length);
    } else if (event.key === "Enter" && showList && results[activeIndex]) {
      event.preventDefault();
      onSelect(results[activeIndex]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onOpen(false);
    }
  };

  return (
    <div ref={rootRef} style={{ position: "relative" }}>
      <Input
        value={query}
        onFocus={() => onOpen(true)}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={onKeyDown}
        role="combobox"
        aria-expanded={showList}
        aria-controls="equipment-model-results"
        aria-activedescendant={showList && results[activeIndex] ? `equipment-model-${results[activeIndex].id}` : undefined}
        placeholder="Модель, производитель, тип, номер, зона, разъём"
      />
      {selected && (
        <div className="row" style={{ gap: 6, marginTop: 6 }}>
          <Chip label={selected.name} tone="ok" />
        </div>
      )}
      {showList && (
        <div
          id="equipment-model-results"
          role="listbox"
          className="stack"
          style={{
            position: "absolute",
            zIndex: 120,
            top: placement === "bottom" ? "calc(100% + 6px)" : undefined,
            bottom: placement === "top" ? "calc(100% + 6px)" : undefined,
            left: 0,
            right: 0,
            gap: 4,
            maxHeight: Math.min(280, Math.max(180, placement === "top" ? rootRef.current?.getBoundingClientRect().top ?? 240 : window.innerHeight - (rootRef.current?.getBoundingClientRect().bottom ?? 0) - 18)),
            overflow: "auto",
            padding: 6,
            border: "1px solid var(--bdr-hi)",
            borderRadius: 10,
            background: "var(--bg)",
            boxShadow: "0 18px 44px rgba(0,0,0,.48)",
          }}
        >
          {searching ? (
            <span className="card__subtitle" style={{ padding: 8 }}>Ищу…</span>
          ) : results.length === 0 ? (
            <span className="card__subtitle" style={{ padding: 8 }}>Модель не найдена</span>
          ) : (
            results.map((model, index) => (
              <button
                id={`equipment-model-${model.id}`}
                role="option"
                aria-selected={index === activeIndex}
                key={model.id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onSelect(model)}
                style={{
                  border: "none",
                  borderRadius: 8,
                  background: index === activeIndex || model.id === value ? "var(--accent)" : "transparent",
                  color: index === activeIndex || model.id === value ? "#fff" : "var(--text)",
                  padding: "10px 12px",
                  textAlign: "left",
                  cursor: "pointer",
                }}
              >
                <span style={{ display: "block", fontWeight: 800 }}>{model.name}</span>
                <span className="card__subtitle">{model.trackingMode === "cable" ? "cable" : model.trackingMode === "quantity" ? "quantity" : "serial"} · {eur(model.dailyPriceEUR)}/сут</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

function FinanceTile({ icon, label, value, tone = "var(--text)", onClick }: { icon: ProjectTabIcon; label: string; value: string; tone?: string; onClick?: () => void }) {
  const content = (
    <>
      <span className="project-stat-tile__icon"><ProjectGlyph type={icon} /></span>
      <div style={{ minWidth: 0 }}>
        <div className="card__subtitle">{label}</div>
        <div className="card__title" style={{ color: tone, marginTop: 2 }}>{value}</div>
      </div>
    </>
  );
  if (onClick) {
    return (
      <button className="project-stat-tile project-stat-tile--button" onClick={onClick} type="button">
        {content}
      </button>
    );
  }
  return (
    <div className="project-stat-tile">
      {content}
    </div>
  );
}

function ProjectActionButton({ icon, label, meta, onClick }: { icon: ProjectTabIcon; label: string; meta?: string; onClick: () => void }) {
  return (
    <button className="project-action" onClick={onClick} type="button">
      <span className="project-action__icon"><ProjectGlyph type={icon} /></span>
      <span className="project-action__text">
        <span className="project-action__label">{label}</span>
        {meta && <span className="project-action__meta">{meta}</span>}
      </span>
    </button>
  );
}

function ProjectGlyph({ type }: { type: ProjectTabIcon }) {
  const p = {
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  switch (type) {
    case "overview":
      return <svg viewBox="0 0 24 24"><rect x="4.5" y="5" width="6" height="6" rx="1.4" {...p} /><rect x="13.5" y="5" width="6" height="6" rx="1.4" {...p} /><rect x="4.5" y="14" width="6" height="5" rx="1.4" {...p} /><rect x="13.5" y="14" width="6" height="5" rx="1.4" {...p} /></svg>;
    case "back":
      return <svg viewBox="0 0 24 24"><path d="M5 12h14" {...p} /><path d="M12 5l-7 7 7 7" {...p} /></svg>;
    case "reservations":
      return <svg viewBox="0 0 24 24"><rect x="4.5" y="6.5" width="15" height="12" rx="2.4" {...p} /><path d="M8 4.5v4M16 4.5v4M4.5 10.5h15" {...p} /></svg>;
    case "timing":
      return <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" {...p} /><path d="M12 7.5v5l3.2 2" {...p} /></svg>;
    case "team":
      return <svg viewBox="0 0 24 24"><circle cx="9" cy="8.5" r="3" {...p} /><path d="M4 19c.5-3.1 2.5-5 5-5s4.5 1.9 5 5" {...p} /><path d="M15.4 11.4a2.5 2.5 0 10-.1-4.8M15.8 14.2c2.2.4 3.7 2 4.2 4.8" {...p} /></svg>;
    case "contractors":
      return <svg viewBox="0 0 24 24"><rect x="4.5" y="7" width="15" height="11" rx="2" {...p} /><path d="M8.5 7V5.8A1.8 1.8 0 0110.3 4h3.4a1.8 1.8 0 011.8 1.8V7M8 12h8M8 15h5" {...p} /></svg>;
    case "finance":
      return <svg viewBox="0 0 24 24"><text x="12" y="17.5" textAnchor="middle" fill="currentColor" fontSize="21" fontWeight="700">€</text></svg>;
    case "plan":
      return <svg viewBox="0 0 24 24"><path d="M4.5 18.5h15M6 16l4-8 3 5 2-3 3 6" {...p} /><circle cx="10" cy="8" r="1.3" fill="currentColor" stroke="none" /></svg>;
    case "operations":
      return <svg viewBox="0 0 24 24"><path d="M5 7.5h14v11H5z" {...p} /><path d="M8.5 7.5V5.8A1.8 1.8 0 0110.3 4h3.4a1.8 1.8 0 011.8 1.8v1.7M5 12h14M9.5 12v2h5v-2" {...p} /></svg>;
    case "close":
      return <svg viewBox="0 0 24 24"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" {...p} /></svg>;
    case "edit":
      return <svg viewBox="0 0 24 24"><path d="M5 19l3.5-.8L18 8.7a2.1 2.1 0 00-3-3l-9.5 9.5L5 19z" {...p} /></svg>;
    case "copy":
      return <svg viewBox="0 0 24 24"><rect x="8" y="8" width="11" height="11" rx="2" {...p} /><path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2" {...p} /></svg>;
    case "send":
      return <svg viewBox="0 0 24 24"><path d="M4 11.5L20 4l-6.5 16-2.6-6.9L4 11.5zM10.9 13.1L20 4" {...p} /></svg>;
    case "site-order":
    case "summary":
      return <svg viewBox="0 0 24 24"><path d="M7 3.5h7l4 4V20H7zM14 3.5V8h4M10 12h5M10 15.5h5" {...p} /></svg>;
    default:
      return null;
  }
}
