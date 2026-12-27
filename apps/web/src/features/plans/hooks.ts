import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Plans, Equipment, Venues } from "@sever/contracts";
import { platform } from "../../app/platform/telegram.ts";
import { api } from "../../lib/api.ts";

export function useCurrentPlan(projectId: string) {
  return useQuery({
    refetchInterval: 20000,
    queryKey: ["plans", "current", projectId],
    queryFn: () => api.get<Plans.PlanDTO | null>(`/api/projects/${projectId}/plan`),
  });
}
export function usePlanById(planId: string | null) {
  return useQuery({
    enabled: !!planId,
    queryKey: ["plans", "one", planId],
    queryFn: () => api.get<Plans.PlanDTO>(`/api/plans/${planId}`),
  });
}
export function usePlanOrphans(planId: string | null) {
  return useQuery({ enabled: !!planId, queryKey: ["plans", "orphans", planId], queryFn: async () => { const rows = await api.get<Plans.PlanOrphanDTO[]>(`/api/plans/${planId}/orphans`); if (!Array.isArray(rows)) throw new Error("Не удалось получить список осиротевших линий"); return rows; } });
}
export function useCleanupPlanOrphans(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ planId, elementIds }: { planId: string; elementIds: string[] }) => api.post<{ removed: number }>(`/api/plans/${planId}/orphans/cleanup`, { elementIds }),
    onSuccess: (_, input) => { qc.invalidateQueries({ queryKey: ["plans", "current", projectId] }); qc.invalidateQueries({ queryKey: ["plans", "orphans", input.planId] }); },
  });
}
export function usePlanVersions(projectId: string) {
  return useQuery({
    queryKey: ["plans", "versions", projectId],
    queryFn: () => api.get<Plans.PlanSummaryDTO[]>(`/api/projects/${projectId}/plans`),
  });
}
export function useProjectModels() {
  return useQuery({ queryKey: ["equipment", "models"], queryFn: () => api.get<Equipment.EquipmentModelDTO[]>("/api/equipment/models") });
}
export function useProjectUnits(projectId: string) {
  return useQuery({
    queryKey: ["equipment", "units", { projectId }],
    queryFn: () => api.get<Equipment.EquipmentUnitDTO[]>(`/api/equipment/units?projectId=${projectId}`),
  });
}
export function useVenues(includeArchived = false) {
  return useQuery({ queryKey: ["venues", { includeArchived }], queryFn: () => api.get<Venues.VenueDTO[]>(`/api/venues${includeArchived ? "?includeArchived=true" : ""}`) });
}

function invalidate(qc: ReturnType<typeof useQueryClient>, projectId: string) {
  qc.invalidateQueries({ queryKey: ["plans", "current", projectId] });
  qc.invalidateQueries({ queryKey: ["plans", "versions", projectId] });
}

export function useMountFixture(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { elementId: string; mounted: boolean }) =>
      api.post<Plans.PlanElementDTO>("/api/projects/" + projectId + "/plan/mounted", input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["plans", "current", projectId] }),
  });
}

export function usePlanFiles() {
  const catalog = useMutation({ mutationFn: (projectId:string) => api.get<Plans.PlanCatalog>("/api/plans/catalog?projectId="+encodeURIComponent(projectId)) });
  const preview = useMutation({ mutationFn: (file: Plans.PlanFile) => api.post<Plans.ImportCheck>("/api/plans/preview",file) });
  const delivery = useMutation({
    retry: false,
    mutationFn: (document: Plans.DocumentRequest) =>
      api.post<{filename:string;availabilityWindow?:Plans.PlanCatalog["availabilityWindow"]}>("/api/plans/document", {document,initData:platform.initData}),
  });
  return {catalog,preview,delivery,telegram:platform.kind === "telegram"};

}

export function useCreatePlan(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; venueId?: string | null } | { file: Plans.PlanFile; planId?:string; zoneId?:string }) => api.post<Plans.PlanDTO>("file" in input ? "/api/plans/import" : "/api/plans", { projectId, ...input }),
    meta: { successMessage: "План создан" },
    onSuccess: () => invalidate(qc, projectId),
  });
}
export function useNewVersion(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (planId: string) => api.post<Plans.PlanDTO>(`/api/plans/${planId}/new-version`),
    meta: { successMessage: "Новая версия" },
    onSuccess: () => invalidate(qc, projectId),
  });
}
export function useSetCurrentPlan(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (planId: string) => api.post(`/api/plans/${planId}/set-current`, {}),
    meta: { successMessage: "Версия сделана текущей" },
    onSuccess: () => invalidate(qc, projectId),
  });
}
export function useAddElement(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Plans.AddElementInput) => api.post<Plans.PlanElementDTO>("/api/plan-elements", input),
    onSuccess: () => invalidate(qc, projectId),
  });
}
export function useUpdateElement(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Plans.UpdateElementInput }) => api.patch(`/api/plan-elements/${id}`, input),
    onSuccess: () => invalidate(qc, projectId),
  });
}
export function useDeleteElement(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/plan-elements/${id}`),
    onSuccess: () => invalidate(qc, projectId),
  });
}
export function useMoveElements(projectId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ planId, items }: { planId: string; items: { id: string; x: number; y: number; rotation?: number }[] }) =>
      api.post(`/api/plans/${planId}/move`, { items }),
    onSuccess: () => invalidate(qc, projectId),
  });
}
export function useCreateVenue() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Venues.CreateVenueInput) => api.post<Venues.VenueDTO>("/api/venues", input),
    meta: { successMessage: "Площадка добавлена" },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["venues"] }),
  });
}

export function useUpdateVenue() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: ({ id, input }: { id: string; input: Venues.UpdateVenueInput }) => api.patch<Venues.VenueDTO>(`/api/venues/${id}`, input), onSuccess: () => qc.invalidateQueries({ queryKey: ["venues"] }) });
}

export function useArchiveVenue() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: ({ id, archived }: { id: string; archived: boolean }) => api.post<Venues.VenueDTO>(`/api/venues/${id}/${archived ? "archive" : "restore"}`, {}), onSuccess: () => qc.invalidateQueries({ queryKey: ["venues"] }) });
}

export function useDeleteVenue() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api.delete(`/api/venues/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ["venues"] }) });
}

export function useVenueHistory(id:string) {
  return useQuery({queryKey:["venuePlans",id],queryFn:()=>api.get<Plans.VenueVersion[]>("/api/venues/"+id+"/plans")});
}
export function useProjectVenue(projectId:string) {
  return useQuery({queryKey:["venuePlans","project",projectId],
    queryFn:()=>api.get<{venueId:string|null;current:Plans.VenueVersion|null}>("/api/projects/"+projectId+"/venue-plan")});
}
export function useVenueWrite(id:string) {
  const client = useQueryClient();
  const path = "/api/venues/"+id+"/plans";
  return useMutation({
    mutationFn: (value:Plans.PlanFile|Plans.PlanFile[]|number|{useVersion:number}) => typeof value==="object" && "useVersion" in value ? api.post<unknown>(path+"/"+value.useVersion+"/default",{}) : typeof value==="number" ? api.delete<unknown>(path+"/"+value) : api.post<unknown>(path,value),
    onSuccess:()=>client.invalidateQueries({queryKey:["venuePlans"]}),
  });
}

export function useVenuePreview() {
  return useMutation({mutationFn:(file:Plans.PlanFile)=>api.post<Plans.PlanFile>("/api/plans/venue-preview",file)});
}
