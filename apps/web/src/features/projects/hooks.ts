import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Projects, People, Equipment, Finance, Venues } from "@sever/contracts";
import { api, ApiError } from "../../lib/api.ts";
import { useClientsQuery } from "./clientsQuery.ts";

export function useProjectInvoice(projectId: string, enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["projects", "invoice", projectId],
    queryFn: () => api.get<Finance.ProjectInvoiceDTO>(`/api/projects/${projectId}/invoice`),
  });
}

// Read-only view of the equipment catalog via its public API, used to pick a
// model when adding a reservation. We call the contract endpoint, not the
// warehouse feature's internals.
export function useEquipmentModels() {
  return useQuery({
    queryKey: ["equipment", "models"],
    queryFn: () => api.get<Equipment.EquipmentModelDTO[]>("/api/equipment/models"),
  });
}

export function useEquipmentTypes() {
  return useQuery({ queryKey: ["equipment", "types"], queryFn: () => api.get<Equipment.EquipmentTypeDTO[]>("/api/equipment/types") });
}

export function useEquipmentStorageZones() {
  return useQuery({ queryKey: ["equipment", "storage-zones", "all"], queryFn: () => api.get<Equipment.StorageZoneDTO[]>("/api/equipment/storage-zones") });
}

export function useEquipmentModelAvailability(
  models: Equipment.EquipmentModelDTO[],
  startsAt: string,
  endsAt: string,
) {
  const modelKey = models.map((model) => model.id).join("|");
  const dated = !!startsAt && !!endsAt;
  return useQuery({
    enabled: models.length > 0,
    queryKey: ["projects", "reservation-picker-availability", modelKey, startsAt, endsAt],
    queryFn: async () => {
      const rows = await Promise.all(models.map(async (model) => {
        if (dated) {
          const result = await api.post<Projects.AvailabilitySelectionResultDTO>("/api/reservations/availability/query", {
            from: startsAt,
            to: endsAt,
            lines: [{ mode: "any", qty: 1, mixAllowed: false, models: [{ modelId: model.id, qty: 1 }] }],
          } satisfies Projects.AvailabilitySelectionInput);
          const detail = result.lines[0]?.models[0];
          return [model.id, {
            free: detail?.promisable ?? 0,
            total: detail?.breakdown.catalog ?? 0,
            plannedFree: detail?.breakdown.plannedAvailable ?? null,
            availableNow: detail?.breakdown.availableNow ?? null,
            reason: detail?.breakdown.reason ?? null,
          }] as const;
        }
        const stock = await api.get<Equipment.ModelStockDTO>(`/api/equipment/models/${model.id}/stock`);
        return [model.id, { free: stock.inStock, total: stock.total, plannedFree: null, availableNow: stock.inStock, reason: null }] as const;
      }));
      return Object.fromEntries(rows) as Record<string, { free: number; total: number; plannedFree: number | null; availableNow: number | null; reason: string | null }>;
    },
  });
}

export function useProjects(enabled = true) {
  return useQuery({ enabled, queryKey: ["projects", "list"], queryFn: () => api.get<Projects.ProjectDTO[]>("/api/projects") });
}

export function useProjectVenues() {
  return useQuery({ queryKey: ["venues"], queryFn: () => api.get<Venues.VenueDTO[]>("/api/venues") });
}

export function useProject(id: string) {
  return useQuery({ queryKey: ["projects", "one", id], queryFn: () => api.get<Projects.ProjectDTO>(`/api/projects/${id}`) });
}

export function useClients() {
  return useClientsQuery();
}

export function usePeople(enabled = true) {
  return useQuery({ enabled, queryKey: ["people"], queryFn: () => api.get<People.UserDTO[]>("/api/people") });
}

export function useReservations(projectId: string) {
  return useQuery({
    queryKey: ["projects", "reservations", projectId],
    queryFn: () => api.get<Projects.ReservationDTO[]>(`/api/projects/${projectId}/reservations`),
  });
}
export function useKitReservations(projectId: string) {
  return useQuery({queryKey:["projects","kit-reservations",projectId],queryFn:()=>api.get<Projects.KitReservationDTO[]>(`/api/projects/${projectId}/kit-reservations`)});
}

export function useTimings(projectId: string) {
  return useQuery({
    queryKey: ["projects", "timings", projectId],
    queryFn: () => api.get<Projects.TimingDTO[]>(`/api/projects/${projectId}/timings`),
  });
}

export function useAssignments(projectId: string) {
  return useQuery({
    queryKey: ["projects", "assignments", projectId],
    queryFn: () => api.get<Projects.AssignmentDTO[]>(`/api/projects/${projectId}/assignments`),
  });
}

export function useProjectRoles(projectId: string) {
  return useQuery({
    queryKey: ["projects", "roles", projectId],
    queryFn: () => api.get<Projects.ProjectRoleDTO[]>(`/api/projects/${projectId}/roles`),
  });
}

function invalidateProjects(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ["projects"] });
  qc.invalidateQueries({ queryKey: ["apex"] });
}

export function useCreateClient() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Projects.CreateClientInput) => api.post<Projects.ClientDTO>("/api/clients", input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["clients"] }),
  });
}

export function useCreateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Projects.CreateProjectInput) => api.post<Projects.ProjectDTO>("/api/projects", input),
    onSuccess: () => invalidateProjects(qc),
  });
}

export function useCreateProjectSeries() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ projectId, input }: { projectId: string; input: Projects.CreateProjectSeriesInput }) =>
      api.post<Projects.ProjectSeriesDTO>(`/api/projects/${projectId}/series`, input),
    onSuccess: () => invalidateProjects(qc),
  });
}

export function useProjectSeries(seriesId: string | null) {
  return useQuery({
    enabled: !!seriesId,
    queryKey: ["project-series", seriesId],
    queryFn: () => api.get<Projects.ProjectSeriesDTO>(`/api/project-series/${seriesId}`),
  });
}

export function useProjectSeriesOccurrences(seriesId: string | null) {
  return useQuery({
    enabled: !!seriesId,
    queryKey: ["project-series", seriesId, "projects"],
    queryFn: () => api.get<Projects.ProjectDTO[]>(`/api/project-series/${seriesId}/projects`),
  });
}

export function usePreviewProjectSeriesChange() {
  return useMutation({
    mutationFn: ({ seriesId, input }: { seriesId: string; input: Projects.PreviewProjectSeriesChangeInput }) =>
      api.post<Projects.ProjectSeriesChangePreviewDTO>(`/api/project-series/${seriesId}/change-preview`, input),
  });
}

export function useApplyProjectSeriesChange() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ seriesId, input }: { seriesId: string; input: Projects.ApplyProjectSeriesChangeInput }) =>
      api.post<Projects.ProjectDTO[]>(`/api/project-series/${seriesId}/apply-change`, input),
    onSuccess: () => { invalidateProjects(qc); qc.invalidateQueries({ queryKey: ["project-series"] }); },
  });
}

export function useDuplicateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Projects.DuplicateProjectInput }) =>
      api.post<Projects.ProjectDTO>(`/api/projects/${id}/duplicate`, input),
    onSuccess: () => invalidateProjects(qc),
  });
}

export function useUpdateProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Projects.UpdateProjectInput }) =>
      api.patch<Projects.ProjectDTO>(`/api/projects/${id}`, input),
    onSuccess: () => invalidateProjects(qc),
  });
}

export function useSetProjectFinanceTracking() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, financeTracked }: { id: string; financeTracked: boolean }) => api.patch<Projects.ProjectDTO>(`/api/projects/${id}/finance-tracking`, { financeTracked }),
    meta: { successMessage: "Финансовый учёт проекта обновлён" },
    onSuccess: () => invalidateProjects(qc),
  });
}

export function useSetProjectStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: Projects.ProjectStatus }) =>
      api.patch(`/api/projects/${id}/status`, { status }),
    onSuccess: () => invalidateProjects(qc),
  });
}

export function useAnnounceProjectStatus() {
  return useMutation({
    mutationFn: (id: string) => api.post(`/api/projects/${id}/status/personnel-announcement`, {}),
    meta: { successMessage: "Персонал уведомлён" },
  });
}

type Reservations = Projects.ReservationDTO[];
/**
 * Puts a booking the server has just confirmed into the loaded list of its project, so it is seen even if the refresh is
 * late. A read that began before the save is dropped first, or it would bring the old list back. A list that is not loaded
 * stays so, and the refresh that follows still decides.
 */
async function showConfirmed(qc: ReturnType<typeof useQueryClient>, projectId: string, change: (rows: Reservations) => Reservations | undefined) {
  const queryKey = ["projects", "reservations", projectId];
  await qc.cancelQueries({ queryKey, exact: true });
  qc.setQueryData<Reservations>(queryKey, (rows) => rows && change(rows));
}
/** The booking as the loaded lists show it. Lists of projects have three key parts, availability and overlaps have more. */
function shownReservation(qc: ReturnType<typeof useQueryClient>, id: string) {
  return qc.getQueriesData<Reservations>({ queryKey: ["projects", "reservations"], predicate: (query) => query.queryKey.length === 3 })
    .flatMap(([, rows]) => rows ?? []).find((row) => row.id === id);
}
/** Replaces only the row the save began with: if it has changed meanwhile, that may be newer than this answer. */
async function replaceConfirmed(qc: ReturnType<typeof useQueryClient>, id: string, saved: Projects.ReservationDTO, before: Projects.ReservationDTO | undefined) {
  if (saved.id !== id || (before && saved.projectId !== before.projectId)) return;
  await showConfirmed(qc, saved.projectId, (rows) => before && rows.includes(before) ? rows.map((row) => row === before ? saved : row) : undefined);
}

export function useCreateReservation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Projects.CreateReservationInput) => api.post<Projects.ReservationDTO>("/api/reservations", input),
    onSuccess: async (saved, input) => {
      if (saved.id && saved.projectId === input.projectId) {
        await showConfirmed(qc, saved.projectId, (rows) => rows.some((row) => row.id === saved.id) ? undefined : [...rows, saved]);
      }
      invalidateProjects(qc);
    },
  });
}
export function useCreateKitReservation() {
  const qc=useQueryClient();
  return useMutation({mutationFn:(input:Projects.CreateKitReservationInput)=>api.post<Projects.KitReservationDTO>(`/api/projects/${input.projectId}/kit-reservations`,input),onSuccess:()=>invalidateProjects(qc),meta:{successMessage:"Комплект добавлен в бронь"}});
}
export function useUpdateKitReservation() { const qc=useQueryClient(); return useMutation({mutationFn:({id,qty}:{id:string;qty:number})=>api.patch<Projects.KitReservationDTO>(`/api/kit-reservations/${id}`,{qty}),onSuccess:()=>invalidateProjects(qc),meta:{successMessage:"Количество комплектов изменено"}}); }
export function useDeleteKitReservation() { const qc=useQueryClient(); return useMutation({mutationFn:(id:string)=>api.delete(`/api/kit-reservations/${id}`),onSuccess:()=>invalidateProjects(qc),meta:{successMessage:"Комплект удалён из брони"}}); }

export function useUpdateReservation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, qty }: { id: string; qty: number }) => api.patch<Projects.ReservationDTO>(`/api/reservations/${id}`, { qty }),
    meta: { successMessage: "Количество брони изменено" },
    onMutate: ({ id }) => shownReservation(qc, id),
    onSuccess: async (saved, { id }, before) => {
      await replaceConfirmed(qc, id, saved, before);
      invalidateProjects(qc);
    },
  });
}

export function useDeleteReservation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/reservations/${id}`),
    meta: { successMessage: "Бронь удалена" },
    onSuccess: () => invalidateProjects(qc),
  });
}

export function useAddTiming() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Projects.AddTimingInput) =>
      api.post("/api/timings", input),
    meta: { successMessage: "Тайминг добавлен" },
    onSuccess: () => invalidateProjects(qc),
  });
}

export function useUpdateTiming() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Projects.UpdateTimingInput }) =>
      api.patch<Projects.TimingDTO>(`/api/timings/${id}`, input),
    meta: { successMessage: "Событие обновлено" },
    onSuccess: () => invalidateProjects(qc),
  });
}

export function useSetTimingAssignees() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ timingId, userIds }: { timingId: string; userIds: string[] }) =>
      api.put(`/api/timings/${timingId}/assignees`, { userIds }),
    onSuccess: () => invalidateProjects(qc),
  });
}

export function useSetTimingRoles() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ timingId, roleIds }: { timingId: string; roleIds: string[] }) =>
      api.put(`/api/timings/${timingId}/roles`, { roleIds }),
    onSuccess: () => invalidateProjects(qc),
  });
}

export function useDeleteTiming() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/timings/${id}`),
    meta: { successMessage: "Тайминг удалён" },
    onSuccess: () => invalidateProjects(qc),
  });
}

export function useAddAssignment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { projectId: string; roleId?: string | null; userId: string; roleNote?: string | null; rateEUR?: number | null; invite?: boolean; dressCodeEnabled?: boolean }) =>
      api.post("/api/assignments", input),
    meta: { successMessage: "Готово" },
    onSuccess: () => invalidateProjects(qc),
  });
}
export function useUpdateAssignment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Projects.UpdateAssignmentInput }) => api.patch<Projects.AssignmentDTO>(`/api/assignments/${id}`, input),
    onSuccess: () => invalidateProjects(qc),
  });
}

export function useCreateProjectRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ projectId, input }: { projectId: string; input: Omit<Projects.CreateProjectRoleInput, "projectId"> }) =>
      api.post<Projects.ProjectRoleDTO>(`/api/projects/${projectId}/roles`, input),
    meta: { successMessage: "Роль добавлена" },
    onSuccess: () => invalidateProjects(qc),
  });
}

export function useUpdateProjectRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Projects.UpdateProjectRoleInput }) =>
      api.patch<Projects.ProjectRoleDTO>(`/api/project-roles/${id}`, input),
    onSuccess: () => invalidateProjects(qc),
  });
}

export function useDeleteProjectRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/project-roles/${id}`),
    meta: { successMessage: "Роль удалена" },
    onSuccess: () => invalidateProjects(qc),
  });
}

// ── Contractor equipment (subrent) ──
export function useContractorItems(projectId: string) {
  return useQuery({
    queryKey: ["projects", "contractor-items", projectId],
    queryFn: () => api.get<Projects.ContractorItemDTO[]>(`/api/projects/${projectId}/contractor-items`),
  });
}
export function useContractorItemHistory(contractorId: string) {
  return useQuery({
    enabled: !!contractorId,
    queryKey: ["projects", "contractor-items", "history", contractorId],
    queryFn: () => api.get<Projects.ContractorItemDTO[]>(`/api/contractors/${contractorId}/items`),
  });
}
export function useContractors() {
  return useQuery({ queryKey: ["equipment", "contractors"], queryFn: () => api.get<Equipment.ContractorDTO[]>("/api/equipment/contractors") });
}
export function useContractorCatalog() {
  return useQuery({queryKey:["contractors","equipment"],queryFn:()=>api.get<import("@sever/contracts").Contractors.ContractorEquipmentDTO[]>("/api/contractors/equipment")});
}
export function useContractorWarehouses() {
  return useQuery({queryKey:["contractors","warehouses"],queryFn:()=>api.get<import("@sever/contracts").Contractors.ContractorWarehouseDTO[]>("/api/contractors/warehouses")});
}
export function useContractorOrders(projectId:string) {
  return useQuery({queryKey:["projects","contractor-orders",projectId],queryFn:()=>api.get<Projects.ContractorOrderDTO[]>(`/api/projects/${projectId}/contractor-orders`)});
}
export function useCreateContractorOrder() {
  const qc=useQueryClient();
  return useMutation({mutationFn:(input:Projects.CreateContractorOrderInput)=>api.post<Projects.ContractorOrderDTO>("/api/contractor-orders",input),meta:{successMessage:"Заказ подрядчику создан"},onSuccess:()=>{invalidateProjects(qc);qc.invalidateQueries({queryKey:["projects","contractor-orders"]});qc.invalidateQueries({queryKey:["projects","contractor-items"]});qc.invalidateQueries({queryKey:["projects","timings"]});}});
}
export function useUpdateContractorOrder() {
  const qc=useQueryClient();
  return useMutation({mutationFn:({id,input}:{id:string;input:Projects.UpdateContractorOrderInput})=>api.patch<Projects.ContractorOrderDTO>(`/api/contractor-orders/${id}`,input),meta:{successMessage:"Заказ подрядчику сохранён"},onSuccess:()=>{invalidateProjects(qc);qc.invalidateQueries({queryKey:["projects","contractor-orders"]});qc.invalidateQueries({queryKey:["projects","contractor-items"]});qc.invalidateQueries({queryKey:["projects","timings"]});}});
}
export function useSetSiteContractorOrderBooked() {
  const qc=useQueryClient();
  return useMutation({mutationFn:({id,booked}:{id:string;booked:boolean})=>api.put<Projects.ContractorOrderDTO>(`/api/contractor-orders/${id}/site-booked`,{booked}),onSuccess:()=>{invalidateProjects(qc);qc.invalidateQueries({queryKey:["projects","contractor-orders"]});qc.invalidateQueries({queryKey:["projects","contractor-items"]});}});
}
export function useAddContractorItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Projects.AddContractorItemInput) => api.post<Projects.ContractorItemDTO>("/api/contractor-items", input),
    meta: { successMessage: "Позиция подрядчика добавлена" },
    onSuccess: () => {
      invalidateProjects(qc);
      qc.invalidateQueries({ queryKey: ["projects", "contractor-items"] });
      qc.invalidateQueries({ queryKey: ["projects", "contractor-debts"] });
    },
  });
}
export function useUpdateContractorItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Projects.UpdateContractorItemInput }) =>
      api.patch<Projects.ContractorItemDTO>(`/api/contractor-items/${id}`, input),
    meta: { successMessage: "Позиция подрядчика сохранена" },
    onSuccess: () => {
      invalidateProjects(qc);
      qc.invalidateQueries({ queryKey: ["projects", "contractor-items"] });
      qc.invalidateQueries({ queryKey: ["projects", "contractor-debts"] });
    },
  });
}
export function useSetContractorItemsBooked() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { projectId: string; contractorId: string; booked: boolean }) =>
      api.put<Projects.ContractorItemDTO[]>("/api/contractor-items/booked", input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["projects", "contractor-items"] }),
  });
}
export function useReturnContractorItems() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { projectId: string; contractorId: string }) =>
      api.post<Projects.ContractorItemDTO[]>("/api/contractor-items/return-all", input),
    meta: { successMessage: "Оборудование подрядчика возвращено" },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["projects", "contractor-items"] }),
  });
}
export function useSetContractorItemsPaid() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { projectId: string; contractorId: string; paid: boolean }) =>
      api.put<Projects.ContractorItemDTO[]>("/api/contractor-items/paid", input),
    meta: { successMessage: "Статус оплаты обновлён" },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["projects", "contractor-items"] });
      qc.invalidateQueries({ queryKey: ["projects", "contractor-debts"] });
      qc.invalidateQueries({ queryKey: ["finance"] });
    },
  });
}
export function useRemoveContractorItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/contractor-items/${id}`),
    onSuccess: () => {
      invalidateProjects(qc);
      qc.invalidateQueries({ queryKey: ["projects", "contractor-items"] });
      qc.invalidateQueries({ queryKey: ["projects", "contractor-debts"] });
    },
  });
}
export function useReturnContractorItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<Projects.ContractorItemDTO>(`/api/contractor-items/${id}/return`, {}),
    meta: { successMessage: "Подрядное оборудование возвращено" },
    onSuccess: () => {
      invalidateProjects(qc);
      qc.invalidateQueries({ queryKey: ["projects", "contractor-items"] });
    },
  });
}
export function useSetContractorItemReceived() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, received }: { id: string; received: boolean }) =>
      api.put<Projects.ContractorItemDTO>(`/api/contractor-items/${id}/received`, { received }),
    meta: { successMessage: "Приёмка оборудования обновлена" },
    onSuccess: () => {
      invalidateProjects(qc);
      qc.invalidateQueries({ queryKey: ["projects", "contractor-items"] });
    },
  });
}
export function useCreateContractor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; contacts?: string | null }) => api.post<Equipment.ContractorDTO>("/api/equipment/contractors", input),
    meta: { successMessage: "Подрядчик добавлен" },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["equipment", "contractors"] }),
  });
}

export function useRemoveAssignment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/assignments/${id}`),
    meta: { successMessage: "Запись о назначении удалена" },
    onSuccess: () => invalidateProjects(qc),
  });
}

export function useProjectPings(projectId: string, enabled = true) {
  return useQuery({
    enabled: enabled && !!projectId,
    queryKey: ["projects", "pings", projectId],
    queryFn: () => api.get<Projects.ProjectPingDTO[]>(`/api/projects/${projectId}/pings`),
  });
}

export function useCreateProjectPing(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { userId: string; title?: string | null; message?: string | null }) => api.post<Projects.ProjectPingDTO>(`/api/projects/${projectId}/pings`, input),
    meta: { successMessage: "Пинг отправлен" },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["projects", "pings", projectId] }),
  });
}

export function useProjectReminders(projectId: string, enabled = true) {
  return useQuery({
    enabled: enabled && !!projectId,
    queryKey: ["projects", "reminders", projectId],
    queryFn: () => api.get<Projects.ProjectReminderDTO[]>(`/api/projects/${projectId}/reminders`),
  });
}

export function useCreateProjectReminder(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Omit<Projects.CreateProjectReminderInput, "projectId">) => api.post<Projects.ProjectReminderDTO>(`/api/projects/${projectId}/reminders`, input),
    meta: { successMessage: "Напоминание добавлено" },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["projects", "reminders", projectId] }),
  });
}

export function useDeleteProjectReminder(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/project-reminders/${id}`),
    meta: { successMessage: "Напоминание удалено" },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["projects", "reminders", projectId] }),
  });
}

// In-stock serial units of a model — used to resolve a model-level reservation
// into concrete units at warehouse prep.
export function useInStockUnits(modelId: string) {
  return useQuery({
    enabled: !!modelId,
    queryKey: ["equipment", "units", { modelId }],
    queryFn: () => api.get<Equipment.EquipmentUnitDTO[]>(`/api/equipment/units?modelId=${modelId}`),
  });
}

export function useOverlappingReservations(reservation: Projects.ReservationDTO | null) {
  return useQuery({
    enabled: !!reservation?.startsAt && !!reservation?.endsAt,
    queryKey: ["projects", "reservations", "overlap", reservation?.modelId, reservation?.startsAt, reservation?.endsAt],
    queryFn: () =>
      api.get<Projects.ReservationDTO[]>(
        `/api/reservations/overlap?modelId=${reservation!.modelId}&startsAt=${encodeURIComponent(reservation!.startsAt!)}&endsAt=${encodeURIComponent(reservation!.endsAt!)}`
      ),
  });
}

export function useReservationAvailability(modelId: string, startsAt: string, endsAt: string, enabled = true, refetchInterval?: number) {
  return useQuery({
    refetchInterval,
    enabled: enabled && !!modelId && !!startsAt && !!endsAt,
    queryKey: ["projects", "reservations", "availability", modelId, startsAt, endsAt],
    queryFn: () =>
      api.get<Projects.ReservationAvailabilityDTO>(
        `/api/reservations/availability?modelId=${modelId}&startsAt=${encodeURIComponent(startsAt)}&endsAt=${encodeURIComponent(endsAt)}`
      ),
  });
}

export function useReservationAvailabilities(reservations: Projects.ReservationDTO[]) {
  const datedReservations = reservations.filter((r) => r.startsAt && r.endsAt);
  const key = datedReservations.map((r) => `${r.id}:${r.modelId}:${r.startsAt}:${r.endsAt}`).join("|");
  return useQuery({
    enabled: datedReservations.length > 0,
    queryKey: ["projects", "reservations", "availability-list", key],
    queryFn: async () => {
      const rows = await Promise.all(
        datedReservations.map(async (r) => [
          r.id,
          await api.get<Projects.ReservationAvailabilityDTO>(
            `/api/reservations/availability?modelId=${r.modelId}&startsAt=${encodeURIComponent(r.startsAt!)}&endsAt=${encodeURIComponent(r.endsAt!)}`
          ),
        ] as const)
      );
      return Object.fromEntries(rows) as Record<string, Projects.ReservationAvailabilityDTO>;
    },
  });
}

// All units, for mapping resolved unit ids → asset tags in the reservation view.
export function useAllUnits() {
  return useQuery({
    queryKey: ["equipment", "units", {}],
    queryFn: () => api.get<Equipment.EquipmentUnitDTO[]>("/api/equipment/units"),
  });
}

export function useResolveReservation() {
  const qc = useQueryClient();
  return useMutation({
    /** `expectedUnitIds`: what was assigned when the choice began. The server refuses if it has changed since. */
    mutationFn: ({ id, unitIds, expectedUnitIds }: { id: string; unitIds: string[]; expectedUnitIds: string[] }) =>
      api.post<Projects.ReservationDTO>(`/api/reservations/${id}/resolve`, { unitIds, expectedUnitIds }),
    onMutate: ({ id }) => shownReservation(qc, id),
    onError: () => qc.invalidateQueries({ queryKey: ["projects", "reservations"] }),
    onSuccess: async (saved, { id }, before) => {
      await replaceConfirmed(qc, id, saved, before);
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: ["equipment"] });
    },
  });
}

export function useIssueResolvedUnits() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { projectId: string; unitIds: string[]; reservationId?: string }) => api.post("/api/operations/issue", input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: ["equipment"] });
      qc.invalidateQueries({ queryKey: ["apex"] });
    },
  });
}

export function useProjectEquipmentJournal(projectId: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["equipment", "journal", { projectId }],
    queryFn: () => api.get<Equipment.JournalEntryDTO[]>(`/api/equipment/journal?projectId=${projectId}&limit=2000`),
  });
}

// Keep one key for the actual intention across transport retries and page reloads.
// Clear after a confirmed success/definite rejection; a new deliberate partial
// movement with the same fields then receives a fresh key.
const quantityRequests=new Map<string,string>();
function quantityRequestKey(action:"issue"|"return",input:{projectId:string;modelId:string;warehouseId?:string|null;venueId?:string|null;qty:number}) {
  return "sever.quantity.pending.v1:"+JSON.stringify([action,input.projectId,input.modelId,input.warehouseId??null,input.venueId??null,input.qty]);
}
function quantityRequestId(key:string) {
  let id=quantityRequests.get(key);
  try {id=sessionStorage.getItem(key)??id;} catch {/* browser storage may be disabled */}
  if(!id){id=crypto.randomUUID();quantityRequests.set(key,id);try{sessionStorage.setItem(key,id)}catch{/* keep in memory */}}
  return id;
}
function clearQuantityRequest(key:string) {
  quantityRequests.delete(key);try{sessionStorage.removeItem(key)}catch{/* no storage */}
}
export function useIssueProjectQuantity() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { projectId: string; modelId: string; warehouseId?: string | null; qty: number }) => {
      const key=quantityRequestKey("issue",input);
      return api.post("/api/operations/issue", { projectId: input.projectId, unitIds: [], quantityLines: [{ modelId: input.modelId, warehouseId: input.warehouseId, qty: input.qty }], requestId:quantityRequestId(key) }).catch(error=>{if(error instanceof ApiError&&[400,403,404].includes(error.status))clearQuantityRequest(key);throw error;});
    },
    onSuccess: (_result,input) => {
      clearQuantityRequest(quantityRequestKey("issue",input));
      invalidateProjects(qc);
      qc.invalidateQueries({ queryKey: ["equipment"] });
    },
  });
}

export function useReturnProjectQuantity() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { projectId: string; modelId: string; warehouseId?: string | null; venueId?: string | null; qty: number }) => {
      const key=quantityRequestKey("return",input);
      return api.post("/api/operations/return", { projectId: input.projectId, returnedUnitIds: [], expectedUnitIds: [], venueId: input.venueId, quantityLines: [{ modelId: input.modelId, warehouseId: input.warehouseId, qty: input.qty }], requestId:quantityRequestId(key) }).catch(error=>{if(error instanceof ApiError&&[400,403,404].includes(error.status))clearQuantityRequest(key);throw error;});
    },
    onSuccess: (_result,input) => {
      clearQuantityRequest(quantityRequestKey("return",input));
      invalidateProjects(qc);
      qc.invalidateQueries({ queryKey: ["equipment"] });
    },
  });
}
