import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Projects, Equipment, Venues } from "@sever/contracts";
import { api } from "../../lib/api.ts";

// Field-crew view: the API scopes /api/projects to the caller's assigned
// projects for non-managers, so this is already "my projects".
export function useMyProjects() {
  return useQuery({ queryKey: ["projects", "mine"], queryFn: () => api.get<Projects.ProjectDTO[]>("/api/projects?mine=true") });
}

export function useOperationVenues() {
  return useQuery({ queryKey: ["venues"], queryFn: () => api.get<Venues.VenueDTO[]>("/api/venues") });
}

export function useOperationClients() {
  return useQuery({ queryKey: ["clients"], queryFn: () => api.get<Projects.ClientDTO[]>("/api/clients") });
}

export function useProjectTimings(projectId: string | null) {
  return useQuery({
    enabled: !!projectId,
    queryKey: ["projects", "timings", projectId],
    queryFn: () => api.get<Projects.TimingDTO[]>(`/api/projects/${projectId}/timings`),
  });
}
export function useContractorOrders(projectId:string|null,enabled=true) {
  return useQuery({enabled:!!projectId&&enabled,queryKey:["projects","contractor-orders",projectId],queryFn:()=>api.get<Projects.ContractorOrderDTO[]>(`/api/projects/${projectId}/contractor-orders`)});
}
function contractorOrderMutation(path:(input:{orderId:string;lineId?:string})=>string,method:"put"|"post") {
  return () => { const qc=useQueryClient(); return useMutation({mutationFn:(input:{orderId:string;lineId?:string;active?:boolean})=>method==="put"?api.put<Projects.ContractorOrderDTO>(path(input),{active:input.active}):api.post<Projects.ContractorOrderDTO>(path(input),{}),onSuccess:()=>{qc.invalidateQueries({queryKey:["projects","contractor-orders"]});qc.invalidateQueries({queryKey:["projects"]});}}); };
}
export const useSetContractorOrderLineReceived=contractorOrderMutation(i=>`/api/contractor-orders/${i.orderId}/lines/${i.lineId}/received`,"put");
export const useCompleteContractorOrderReceipt=contractorOrderMutation(i=>`/api/contractor-orders/${i.orderId}/receipt/complete`,"post");
export const useSetContractorOrderLineReturned=contractorOrderMutation(i=>`/api/contractor-orders/${i.orderId}/lines/${i.lineId}/returned`,"put");
export const useCompleteContractorOrderReturn=contractorOrderMutation(i=>`/api/contractor-orders/${i.orderId}/return/complete`,"post");

export function useProjectTasks(projectId: string | null) {
  return useQuery({
    enabled: !!projectId,
    queryKey: ["projects", "tasks", projectId],
    queryFn: () => api.get<Projects.ProjectTaskDTO[]>(`/api/projects/${projectId}/tasks`),
  });
}

export function useProjectChecklist(projectId: string | null) {
  return useQuery({
    enabled: !!projectId,
    queryKey: ["projects", "checklist", projectId],
    queryFn: () => api.get<Projects.ProjectChecklistItemDTO[]>(`/api/projects/${projectId}/checklist`),
  });
}

export function useOperationEvents(projectId: string | null) {
  return useQuery({
    enabled: !!projectId,
    queryKey: ["projects", "operation-events", projectId],
    queryFn: () => api.get<Projects.ProjectOperationEventDTO[]>(`/api/projects/${projectId}/operation-events`),
  });
}

export function useOperationBulkMarkEvents(projectId: string | null) {
  return useQuery({
    enabled: !!projectId,
    queryKey: ["projects", "operation-bulk-mark-events", projectId],
    queryFn: () => api.get<Projects.ProjectOperationBulkMarkEventDTO[]>(`/api/projects/${projectId}/operation-bulk-mark-events`),
  });
}

export function useOperationUnitMarks(projectId: string | null) {
  return useQuery({
    enabled: !!projectId,
    queryKey: ["projects", "operation-unit-marks", projectId],
    queryFn: () => api.get<Projects.OperationUnitMarkDTO[]>(`/api/projects/${projectId}/operation-unit-marks`),
  });
}
export function useSetOperationPackedQuantity(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ reservationId, qty }: { reservationId: string; qty: number }) =>
      api.put<Projects.ReservationDTO>(`/api/projects/${projectId}/operation-quantity-marks/${reservationId}`, { qty }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["projects", "reservations", projectId] }),
    meta: { successMessage: "Количество на сборе обновлено" },
  });
}
export function useTurnoverReview(projectId: string | null, enabled = true) {
  return useQuery({ enabled: !!projectId && enabled, queryKey: ["equipment", "turnover-review", projectId], queryFn: () => api.get<Equipment.ProjectTurnoverReviewLineDTO[]>(`/api/equipment/projects/${projectId}/turnover-review`) });
}

export function useSetOperationStage(projectId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (stage: Projects.ProjectChecklistGroup) =>
      api.patch<Projects.ProjectDTO>(`/api/projects/${projectId}/operation-stage`, { stage }),
    meta: { successMessage: "Этап обновлён" },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["projects", "one", projectId] });
      qc.invalidateQueries({ queryKey: ["projects", "mine"] });
      qc.invalidateQueries({ queryKey: ["projects", "operation-events", projectId] });
    },
  });
}

export function useCompleteWarehouseTurnover(projectId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<Projects.ProjectDTO>(`/api/projects/${projectId}/warehouse-turnover/complete`, {}),
    meta: { successMessage: "Складской оборот завершён" },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["projects"] });
    },
  });
}

export function useRelocateReturnedUnit(projectId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ unitId, warehouseId }: { unitId: string; warehouseId: string }) =>
      api.post(`/api/operations/return/${unitId}/warehouse`, { projectId, warehouseId }),
    meta: { successMessage: "Склад возврата изменён" },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["equipment"] });
      qc.invalidateQueries({ queryKey: ["projects", "operation-unit-marks", projectId] });
    },
  });
}

export function useReverseReturnedUnit(projectId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ unitId }: { unitId: string }) =>
      api.post<Equipment.EquipmentUnitDTO>(`/api/operations/return/${unitId}/reverse`, { projectId }),
    meta: { successMessage: "Возврат отменён" },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["equipment"] });
      qc.invalidateQueries({ queryKey: ["projects", "operation-unit-marks", projectId] });
    },
  });
}

function invalidateOps(qc: ReturnType<typeof useQueryClient>, projectId?: string | null) {
  qc.invalidateQueries({ queryKey: ["projects", "tasks", projectId] });
  qc.invalidateQueries({ queryKey: ["projects", "checklist", projectId] });
  qc.invalidateQueries({ queryKey: ["projects", "operation-unit-marks", projectId] });
  qc.invalidateQueries({ queryKey: ["projects", "mine"] });
}

export function useSetOperationUnitMark(projectId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Omit<Projects.SetOperationUnitMarkInput, "projectId">) =>
      api.put<Projects.OperationUnitMarkDTO>(`/api/projects/${projectId}/operation-unit-marks`, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: ["equipment"] });
      qc.invalidateQueries({ queryKey: ["apex"] });
    },
  });
}

export function useMarkBrokenUnit(projectId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ unitId, stage, problem }: { unitId: string; stage: Projects.ProjectChecklistGroup; problem: string }) => {
      await api.post<Equipment.RepairDTO>(`/api/equipment/units/${unitId}/repair`, { problem });
      return api.put<Projects.OperationUnitMarkDTO>(`/api/projects/${projectId}/operation-unit-marks`, {
        stage,
        unitId,
        status: "broken",
        note: problem,
      });
    },
    meta: { successMessage: "Отправлено в ремонт" },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["equipment"] });
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: ["apex"] });
    },
  });
}

export function useClearOperationUnitMark(projectId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Omit<Projects.ClearOperationUnitMarkInput, "projectId">) =>
      api.delete(`/api/projects/${projectId}/operation-unit-marks`, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["projects"] });
      qc.invalidateQueries({ queryKey: ["equipment"] });
      qc.invalidateQueries({ queryKey: ["apex"] });
    },
  });
}

export function useBulkOperationUnitMark(projectId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Omit<Projects.BulkOperationUnitMarkInput, "projectId" | "actorId">) =>
      api.post<Projects.BulkOperationUnitMarkResult>(`/api/projects/${projectId}/operation-unit-marks/bulk`, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["projects", "operation-unit-marks", projectId] });
      qc.invalidateQueries({ queryKey: ["projects", "operation-bulk-mark-events", projectId] });
    },
  });
}

export function useCreateProjectTask(projectId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Omit<Projects.CreateProjectTaskInput, "projectId">) =>
      api.post<Projects.ProjectTaskDTO>(`/api/projects/${projectId}/tasks`, input),
    meta: { successMessage: "Задача добавлена" },
    onSuccess: () => invalidateOps(qc, projectId),
  });
}

export function useUpdateProjectTask(projectId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Projects.UpdateProjectTaskInput }) =>
      api.patch<Projects.ProjectTaskDTO>(`/api/project-tasks/${id}`, input),
    onSuccess: () => invalidateOps(qc, projectId),
  });
}

export function useDeleteProjectTask(projectId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/project-tasks/${id}`),
    meta: { successMessage: "Задача удалена" },
    onSuccess: () => invalidateOps(qc, projectId),
  });
}

export function useCreateChecklistItem(projectId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Omit<Projects.CreateProjectChecklistItemInput, "projectId">) =>
      api.post<Projects.ProjectChecklistItemDTO>(`/api/projects/${projectId}/checklist`, input),
    meta: { successMessage: "Пункт добавлен" },
    onSuccess: () => invalidateOps(qc, projectId),
  });
}

export function useUpdateChecklistItem(projectId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Projects.UpdateProjectChecklistItemInput }) =>
      api.patch<Projects.ProjectChecklistItemDTO>(`/api/project-checklist/${id}`, input),
    onSuccess: () => invalidateOps(qc, projectId),
  });
}

export function useDeleteChecklistItem(projectId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/project-checklist/${id}`),
    meta: { successMessage: "Пункт удалён" },
    onSuccess: () => invalidateOps(qc, projectId),
  });
}

export function useOpsModels() {
  return useQuery({ queryKey: ["equipment", "models"], queryFn: () => api.get<Equipment.EquipmentModelDTO[]>("/api/equipment/models") });
}
