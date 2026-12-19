import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Equipment, Operations, Projects, People } from "@sever/contracts";
import { api } from "../../lib/api.ts";

// People directory for resolving actor names in the journal — only fetched when
// the viewer can see people (techs can't, so it stays disabled for them).
export function usePeopleNames(enabled: boolean) {
  return useQuery({ enabled, queryKey: ["people"], queryFn: () => api.get<People.UserDTO[]>("/api/people") });
}

// Data + commands for the warehouse domain. Components stay presentational.

export function useTypes() {
  return useQuery({ queryKey: ["equipment", "types"], queryFn: () => api.get<Equipment.EquipmentTypeDTO[]>("/api/equipment/types") });
}

export function useCategories(includeArchived=false) {
  return useQuery({queryKey:["equipment","categories",includeArchived],queryFn:()=>api.get<Equipment.EquipmentCategoryDTO[]>(`/api/equipment/categories${includeArchived?"?includeArchived=true":""}`)});
}
export function useCreateCategory(){const qc=useQueryClient();return useMutation({mutationFn:(input:{name:string;sortOrder?:number})=>api.post<Equipment.EquipmentCategoryDTO>("/api/equipment/categories",input),onSuccess:()=>invalidateEquipment(qc),meta:{successMessage:"Категория добавлена"}});}
export function useUpdateCategory(){const qc=useQueryClient();return useMutation({mutationFn:({id,input}:{id:string;input:Partial<Pick<Equipment.EquipmentCategoryDTO,"name"|"active"|"sortOrder">>})=>api.patch<Equipment.EquipmentCategoryDTO>(`/api/equipment/categories/${id}`,input),onSuccess:()=>invalidateEquipment(qc),meta:{successMessage:"Категория обновлена"}});}

export function useCableSettings(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["equipment", "cable-settings"],
    queryFn: () => api.get<Equipment.CableSettingsDTO>("/api/equipment/cable-settings"),
  });
}

export function useSetCableSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Equipment.CableSettingsDTO) => api.put<Equipment.CableSettingsDTO>("/api/equipment/cable-settings", input),
    meta: { successMessage: "Настройки кабелей сохранены" },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["equipment", "cable-settings"] }),
  });
}

export function useCableConnectors(includeArchived=false) {
  return useQuery({ queryKey:["equipment","cable-connectors",includeArchived], queryFn:()=>api.get<Equipment.CableConnectorDTO[]>(`/api/equipment/cable-connectors${includeArchived?"?includeArchived=true":""}`) });
}
export function useCreateCableConnector() {
  const qc=useQueryClient();
  return useMutation({mutationFn:(input:{name:string;designation:string;imageDataUrl?:string|null})=>api.post<Equipment.CableConnectorDTO>("/api/equipment/cable-connectors",input),onSuccess:()=>invalidateEquipment(qc),meta:{successMessage:"Разъём добавлен"}});
}
export function useUpdateCableConnector() {
  const qc=useQueryClient();
  return useMutation({mutationFn:({id,input}:{id:string;input:Partial<Pick<Equipment.CableConnectorDTO,"name"|"designation"|"imageDataUrl"|"active">>})=>api.patch<Equipment.CableConnectorDTO>(`/api/equipment/cable-connectors/${id}`,input),onSuccess:()=>invalidateEquipment(qc),meta:{successMessage:"Разъём обновлён"}});
}

export function useModels(includeArchived=false) {
  return useQuery({ queryKey: ["equipment", "models", includeArchived], queryFn: () => api.get<Equipment.EquipmentModelDTO[]>(`/api/equipment/models${includeArchived ? "?includeArchived=true" : ""}`) });
}
export function useEquipmentKits(includeArchived=false) { return useQuery({queryKey:["equipment","kits",includeArchived],queryFn:()=>api.get<Equipment.EquipmentKitDTO[]>(`/api/equipment/kits${includeArchived?"?includeArchived=true":""}`)}); }
export function useCreateEquipmentKit(){const qc=useQueryClient();return useMutation({mutationFn:(input:Equipment.CreateEquipmentKitInput)=>api.post<Equipment.EquipmentKitDTO>("/api/equipment/kits",input),onSuccess:()=>invalidateEquipment(qc),meta:{successMessage:"Комплект создан"}});}
export function useUpdateEquipmentKit(){const qc=useQueryClient();return useMutation({mutationFn:({id,input}:{id:string;input:Equipment.UpdateEquipmentKitInput})=>api.patch<Equipment.EquipmentKitDTO>(`/api/equipment/kits/${id}`,input),onSuccess:()=>invalidateEquipment(qc),meta:{successMessage:"Комплект сохранён"}});}

export function useModelStock(modelId: string, enabled = true) {
  return useQuery({
    enabled: enabled && !!modelId,
    queryKey: ["equipment", "stock", modelId],
    queryFn: () => api.get<Equipment.ModelStockDTO>(`/api/equipment/models/${modelId}/stock`),
  });
}

export function useModelStockAtWarehouse(modelId: string, warehouseId: string, enabled = true) {
  return useQuery({
    enabled: enabled && !!modelId && !!warehouseId,
    queryKey: ["equipment", "stock", modelId, warehouseId],
    queryFn: () => api.get<Equipment.ModelStockDTO>(`/api/equipment/models/${modelId}/stock?warehouseId=${warehouseId}`),
  });
}

export function useWarehouses() {
  return useQuery({
    queryKey: ["equipment", "warehouses"],
    queryFn: () => api.get<Equipment.WarehouseDTO[]>("/api/equipment/warehouses"),
  });
}

const invalidateInventory=(qc:ReturnType<typeof useQueryClient>)=>qc.invalidateQueries({queryKey:["inventory"]});
export function useInventoryProcesses(enabled=true){return useQuery({enabled,queryKey:["inventory","processes"],queryFn:()=>api.get<Operations.InventoryProcessDTO[]>("/api/operations/inventory-processes"),refetchInterval:4000});}
export function useCreateInventoryProcess(){const qc=useQueryClient();return useMutation({mutationFn:(input:Operations.CreateInventoryProcessInput)=>api.post<Operations.InventoryProcessDTO>("/api/operations/inventory-processes",input),onSuccess:()=>invalidateInventory(qc),meta:{successMessage:"Инвентаризация начата"}});}
export function useClaimInventoryZone(){const qc=useQueryClient();return useMutation({mutationFn:({processId,zoneKey}:{processId:string;zoneKey:string})=>api.post<Operations.InventoryProcessDTO>(`/api/operations/inventory-processes/${processId}/claim`,{zoneKey}),onSuccess:()=>invalidateInventory(qc)});}
export function useAssignInventoryZone(){const qc=useQueryClient();return useMutation({mutationFn:({processId,zoneKey,userId,userName}:{processId:string;zoneKey:string;userId:string;userName:string})=>api.post<Operations.InventoryProcessDTO>(`/api/operations/inventory-processes/${processId}/assign`,{zoneKey,userId,userName}),onSuccess:()=>invalidateInventory(qc)});}
export function useSaveInventoryEntry(){const qc=useQueryClient();return useMutation({mutationFn:({processId,input}:{processId:string;input:Operations.SaveInventoryEntryInput})=>api.post<Operations.InventoryEntryDTO>(`/api/operations/inventory-processes/${processId}/entries`,input),onSuccess:()=>invalidateInventory(qc)});}
export function useCompleteInventoryZone(){const qc=useQueryClient();return useMutation({mutationFn:({processId,zoneKey}:{processId:string;zoneKey:string})=>api.post<Operations.InventoryProcessDTO>(`/api/operations/inventory-processes/${processId}/zones/complete`,{zoneKey}),onSuccess:()=>invalidateInventory(qc),meta:{successMessage:"Зона сдана"}});}
export function useReviewInventoryProcess(){const qc=useQueryClient();return useMutation({mutationFn:({id,allowIncomplete=false}:{id:string;allowIncomplete?:boolean})=>api.post<Operations.InventoryProcessDTO>(`/api/operations/inventory-processes/${id}/review`,{allowIncomplete}),onSuccess:()=>invalidateInventory(qc)});}
export function useCompleteInventoryProcess(){const qc=useQueryClient();return useMutation({mutationFn:({id,applyLineKeys}:{id:string;applyLineKeys?:string[]})=>api.post<Operations.InventoryProcessDTO>(`/api/operations/inventory-processes/${id}/complete`,{applyLineKeys}),onSuccess:()=>{invalidateInventory(qc);invalidateEquipment(qc);},meta:{successMessage:"Инвентаризация проведена"}});}
export function useCancelInventoryProcess(){const qc=useQueryClient();return useMutation({mutationFn:(id:string)=>api.post<Operations.InventoryProcessDTO>(`/api/operations/inventory-processes/${id}/cancel`,{}),onSuccess:()=>invalidateInventory(qc)});}
export function useInventorySchedules(enabled=true){return useQuery({enabled,queryKey:["inventory","schedules"],queryFn:()=>api.get<Operations.InventoryScheduleDTO[]>("/api/operations/inventory-schedules")});}
export function useCreateInventorySchedule(){const qc=useQueryClient();return useMutation({mutationFn:(input:Omit<Operations.InventoryScheduleDTO,"id"|"createdBy"|"createdAt"|"nextRunAt">)=>api.post<Operations.InventoryScheduleDTO>("/api/operations/inventory-schedules",input),onSuccess:()=>qc.invalidateQueries({queryKey:["inventory","schedules"]}),meta:{successMessage:"Регулярная инвентаризация настроена"}});}
export function useReverseInventoryProcess(){const qc=useQueryClient();return useMutation({mutationFn:({id,keepRepairUnitIds,keepCreatedUnitIds}:{id:string;keepRepairUnitIds:string[];keepCreatedUnitIds:string[]})=>api.post<Operations.InventoryProcessDTO>(`/api/operations/inventory-processes/${id}/reverse`,{keepRepairUnitIds,keepCreatedUnitIds}),onSuccess:()=>{invalidateInventory(qc);invalidateEquipment(qc);},meta:{successMessage:"Инвентаризация сторнирована"}});}
export function useSetInventoryExpectedVisibility(){const qc=useQueryClient();return useMutation({mutationFn:({id,hideExpected}:{id:string;hideExpected:boolean})=>api.patch<Operations.InventoryProcessDTO>(`/api/operations/inventory-processes/${id}/expected-visibility`,{hideExpected}),onSuccess:()=>invalidateInventory(qc)});}

export function useStorageZones(warehouseId?: string) {
  return useQuery({ queryKey:["equipment","storage-zones",warehouseId??"all"], queryFn:()=>api.get<Equipment.StorageZoneDTO[]>(`/api/equipment/storage-zones${warehouseId?`?warehouseId=${warehouseId}`:""}`) });
}

export function useCreateStorageZone() {
  const qc=useQueryClient();
  return useMutation({ mutationFn:(input:{warehouseId:string;parentId?:string|null;name:string;code:string;kind:Equipment.StorageZoneKind;sortOrder?:number})=>api.post<Equipment.StorageZoneDTO>("/api/equipment/storage-zones",input), onSuccess:()=>invalidateEquipment(qc), meta:{successMessage:"Зона хранения создана"} });
}

export function useUpdateStorageZone() {
  const qc=useQueryClient();
  return useMutation({ mutationFn:({id,input}:{id:string;input:Partial<Pick<Equipment.StorageZoneDTO,"parentId"|"name"|"code"|"kind"|"active"|"sortOrder">>})=>api.patch<Equipment.StorageZoneDTO>(`/api/equipment/storage-zones/${id}`,input), onSuccess:()=>invalidateEquipment(qc), meta:{successMessage:"Зона хранения обновлена"} });
}

export type StorageZoneDraftInput = Pick<Equipment.StorageZoneDTO, "id" | "parentId" | "name" | "code" | "kind"> & { isNew?: boolean };

export function useSaveStorageZones() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ warehouseId, zones }: { warehouseId: string; zones: StorageZoneDraftInput[] }) => {
      const originalZones = (qc.getQueryData<Equipment.StorageZoneDTO[]>(["equipment", "storage-zones", "all"]) ?? [])
        .filter((zone) => zone.warehouseId === warehouseId && zone.active);
      const retainedIds = new Set(zones.filter((zone) => !zone.isNew).map((zone) => zone.id));
      await Promise.all(originalZones.filter((zone) => !retainedIds.has(zone.id)).map((zone) =>
        api.patch<Equipment.StorageZoneDTO>(`/api/equipment/storage-zones/${zone.id}`, { active: false })
      ));
      await Promise.all(zones.filter((zone) => !zone.isNew).map((zone) =>
        api.patch<Equipment.StorageZoneDTO>(`/api/equipment/storage-zones/${zone.id}`, {
          parentId: zone.parentId,
          name: zone.name.trim(),
          code: zone.code.trim().toUpperCase(),
          kind: zone.kind,
        })
      ));
      const idMap = new Map<string, string>();
      const pending = zones.filter((zone) => zone.isNew);
      while (pending.length > 0) {
        const index = pending.findIndex((zone) => !zone.parentId || !zone.parentId.startsWith("new-") || idMap.has(zone.parentId));
        if (index < 0) throw new Error("Не удалось сохранить иерархию зон");
        const zone = pending.splice(index, 1)[0]!;
        const created = await api.post<Equipment.StorageZoneDTO>("/api/equipment/storage-zones", {
          warehouseId,
          parentId: zone.parentId?.startsWith("new-") ? idMap.get(zone.parentId) ?? null : zone.parentId,
          name: zone.name.trim(),
          code: zone.code.trim().toUpperCase(),
          kind: zone.kind,
        });
        idMap.set(zone.id, created.id);
      }
    },
    onSuccess: () => invalidateEquipment(qc),
    meta: { successMessage: "Зоны хранения сохранены" },
  });
}

export function useUnits(filter?: { modelId?: string; status?: Equipment.UnitStatus; projectId?: string; warehouseId?: string; includeArchived?: boolean }) {
  const qs = new URLSearchParams();
  if (filter?.modelId) qs.set("modelId", filter.modelId);
  if (filter?.status) qs.set("status", filter.status);
  if (filter?.projectId) qs.set("projectId", filter.projectId);
  if (filter?.warehouseId) qs.set("warehouseId", filter.warehouseId);
  if (filter?.includeArchived) qs.set("includeArchived", "true");
  const suffix = qs.toString() ? `?${qs}` : "";
  return useQuery({
    queryKey: ["equipment", "units", filter ?? {}],
    queryFn: () => api.get<Equipment.EquipmentUnitDTO[]>(`/api/equipment/units${suffix}`),
  });
}

export function useUnit(id: string) {
  return useQuery({ queryKey: ["equipment", "unit", id], queryFn: () => api.get<Equipment.EquipmentUnitDTO>(`/api/equipment/units/${id}`) });
}

export function useUnitJournal(id: string) {
  return useQuery({ queryKey: ["equipment", "journal", id], queryFn: () => api.get<Equipment.JournalEntryDTO[]>(`/api/equipment/units/${id}/journal`) });
}

export function useProjectsForOps() {
  return useQuery({ queryKey: ["projects", "all"], queryFn: () => api.get<Projects.ProjectDTO[]>("/api/projects") });
}

export function useProjectReservations(projectId: string) {
  return useQuery({
    enabled: !!projectId,
    queryKey: ["projects", "reservations", projectId],
    queryFn: () => api.get<Projects.ReservationDTO[]>(`/api/projects/${projectId}/reservations`),
  });
}

function invalidateEquipment(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ["equipment"] });
  qc.invalidateQueries({ queryKey: ["bo"] });
  qc.invalidateQueries({ queryKey: ["projects"] });
  qc.invalidateQueries({ queryKey: ["apex"] });
}

export function useCreateType() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; trackingMode: Equipment.TrackingMode; reservationAssignmentMode?: Equipment.ReservationAssignmentMode | null }) =>
      api.post("/api/equipment/types", input),
    onSuccess: () => invalidateEquipment(qc),
  });
}

export function useUpdateType() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: { name?: string; reservationAssignmentMode?: Equipment.ReservationAssignmentMode | null } }) =>
      api.patch<Equipment.EquipmentTypeDTO>(`/api/equipment/types/${id}`, input),
    meta: { successMessage: "Тип обновлён" },
    onSuccess: () => invalidateEquipment(qc),
  });
}

export function useCreateWarehouse() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; address?: string | null; placeId?: string | null }) => api.post<Equipment.WarehouseDTO>("/api/equipment/warehouses", input),
    meta: { successMessage: "Склад добавлен" },
    onSuccess: () => invalidateEquipment(qc),
  });
}

export function useUpdateWarehouse() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: { name?: string; address?: string | null; placeId?: string | null; isDefault?: boolean } }) =>
      api.patch<Equipment.WarehouseDTO>(`/api/equipment/warehouses/${id}`, input),
    meta: { successMessage: "Склад обновлён" },
    onSuccess: () => invalidateEquipment(qc),
  });
}

export function useCreateModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Equipment.CreateModelInput) => api.post<Equipment.EquipmentModelDTO>("/api/equipment/models", input),
    onSuccess: () => invalidateEquipment(qc),
  });
}

export function useUpdateModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Equipment.UpdateModelInput }) =>
      api.patch<Equipment.EquipmentModelDTO>(`/api/equipment/models/${id}`, input),
    meta: { successMessage: "Модель обновлена" },
    onSuccess: () => invalidateEquipment(qc),
  });
}

export function useSetModelTrackingMode() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, trackingMode }: { id: string; trackingMode: Equipment.TrackingMode }) =>
      api.patch<Equipment.EquipmentModelDTO>(`/api/equipment/models/${id}/tracking-mode`, { trackingMode }),
    meta: { successMessage: "Режим учёта изменён" },
    onSuccess: () => invalidateEquipment(qc),
  });
}

export function useDeleteModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/equipment/models/${id}`),
    meta: { successMessage: "Модель удалена" },
    onSuccess: () => invalidateEquipment(qc),
  });
}

export function useCreateUnit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { modelId: string; assetTag: string; serial?: string | null; warehouseId?: string | null; zoneId?:string|null }) =>
      api.post<Equipment.EquipmentUnitDTO>("/api/equipment/units", input),
    onSuccess: () => invalidateEquipment(qc),
  });
}

export function useTransferUnit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, warehouseId, zoneId, note }: { id: string; warehouseId: string; zoneId?:string|null; note?: string | null }) =>
      api.post<Equipment.EquipmentUnitDTO>(`/api/equipment/units/${id}/transfer`, { warehouseId, zoneId, note }),
    meta: { successMessage: "Перемещено" },
    onSuccess: () => invalidateEquipment(qc),
  });
}

export function useUpdateUnit() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: { modelId?: string; assetTag?: string; serial?: string | null; notes?: string | null; zoneId?:string|null; archived?: boolean } }) =>
      api.patch<Equipment.EquipmentUnitDTO>(`/api/equipment/units/${id}`, input),
    meta: { successMessage: "Сохранено" },
    onSuccess: () => invalidateEquipment(qc),
  });
}

export function useChangeStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status, note }: { id: string; status: Equipment.UnitStatus; note?: string }) =>
      api.patch(`/api/equipment/units/${id}/status`, { status, note }),
    onSuccess: () => invalidateEquipment(qc),
  });
}

export function useIssueUnits() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { projectId: string; unitIds: string[]; note?: string }) =>
      api.post("/api/operations/issue", input),
    onSuccess: () => invalidateEquipment(qc),
  });
}

export function useReturnUnits() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { projectId: string; returnedUnitIds: string[]; expectedUnitIds: string[]; warehouseId?: string | null; venueId?: string | null; note?: string }) =>
      api.post<Operations.OperationDocumentDTO>("/api/operations/return", input),
    onSuccess: () => invalidateEquipment(qc),
  });
}
export function useInstallUnit() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: ({ id, venueId }: { id: string; venueId: string }) => api.post(`/api/equipment/units/${id}/install`, { venueId }), onSuccess: () => invalidateEquipment(qc) });
}
export function useUninstallUnit() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: ({ id, warehouseId }: { id: string; warehouseId: string }) => api.post(`/api/equipment/units/${id}/uninstall`, { warehouseId }), onSuccess: () => invalidateEquipment(qc) });
}

export function useImportCsv() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (csv: string) => api.post<Equipment.ImportResult>("/api/equipment/import", { csv }),
    onSuccess: () => invalidateEquipment(qc),
  });
}

export function useSetModelStock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ modelId, total, warehouseId, zoneId }: { modelId: string; total: number; warehouseId?: string | null; zoneId?:string|null }) =>
      api.put<Equipment.ModelStockDTO>(`/api/equipment/models/${modelId}/stock${warehouseId ? `?warehouseId=${warehouseId}` : ""}`, { total, zoneId }),
    onSuccess: () => invalidateEquipment(qc),
  });
}

export function useIssueQty() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { projectId: string; modelId: string; warehouseId?: string | null; qty: number; note?: string }) =>
      api.post("/api/operations/issue", { projectId: input.projectId, unitIds: [], quantityLines: [{ modelId: input.modelId, warehouseId: input.warehouseId, qty: input.qty }], note: input.note }),
    onSuccess: () => invalidateEquipment(qc),
  });
}

export function useReturnQty() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { projectId: string; modelId: string; warehouseId?: string | null; qty: number; note?: string }) =>
      api.post("/api/operations/return", { projectId: input.projectId, returnedUnitIds: [], expectedUnitIds: [], quantityLines: [{ modelId: input.modelId, warehouseId: input.warehouseId, qty: input.qty }], note: input.note }),
    onSuccess: () => invalidateEquipment(qc),
  });
}

export function useTransferQty() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { modelId: string; fromWarehouseId: string; toWarehouseId: string; qty: number; note?: string }) =>
      api.post<Equipment.ModelStockDTO>("/api/equipment/transfer-qty", input),
    meta: { successMessage: "Остаток перемещён" },
    onSuccess: () => invalidateEquipment(qc),
  });
}

export function useRepairQty() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { modelId: string; warehouseId?: string | null; qty: number; note?: string | null; costEUR?: number | null }) =>
      api.post<Equipment.ModelStockDTO>("/api/equipment/repair-qty", input),
    onSuccess: () => invalidateEquipment(qc),
  });
}

export function useServiceQty() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { modelId: string; warehouseId?: string | null; qty: number; note?: string | null; costEUR?: number | null }) =>
      api.post<Equipment.ModelStockDTO>("/api/equipment/service-qty", input),
    onSuccess: () => invalidateEquipment(qc),
  });
}

// ── Repairs & contractors ──
export function useContractors() {
  return useQuery({ queryKey: ["equipment", "contractors"], queryFn: () => api.get<Equipment.ContractorDTO[]>("/api/equipment/contractors") });
}
export function useOpenRepairs() {
  return useQuery({ queryKey: ["equipment", "repairs", "open"], queryFn: () => api.get<Equipment.RepairDTO[]>("/api/equipment/repairs/open") });
}
export function useOpenHandovers() {
  return useQuery({ queryKey: ["equipment", "handovers", "open"], queryFn: () => api.get<Equipment.HandoverDTO[]>("/api/equipment/handovers/open") });
}
export function useUnitRepairs(unitId: string) {
  return useQuery({ queryKey: ["equipment", "repairs", unitId], queryFn: () => api.get<Equipment.RepairDTO[]>(`/api/equipment/units/${unitId}/repairs`) });
}
export function useUnitHandovers(unitId: string) {
  return useQuery({ queryKey: ["equipment", "handovers", unitId], queryFn: () => api.get<Equipment.HandoverDTO[]>(`/api/equipment/units/${unitId}/handovers`) });
}
export function useCreateContractor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; contacts?: string | null }) => api.post("/api/equipment/contractors", input),
    meta: { successMessage: "Подрядчик добавлен" },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["equipment", "contractors"] }),
  });
}
export function useOpenRepair() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ unitId, input }: { unitId: string; input: { problem: string; vendor?: string | null; estCostEUR?: number | null } }) =>
      api.post(`/api/equipment/units/${unitId}/repair`, input),
    meta: { successMessage: "Отправлено в ремонт" },
    onSuccess: () => invalidateEquipment(qc),
  });
}
export function useCloseRepair() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: { costEUR?: number | null; resolution?: string | null; outcome: "repaired" | "written_off" } }) =>
      api.post(`/api/equipment/repairs/${id}/close`, input),
    meta: { successMessage: "Ремонт закрыт" },
    onSuccess: () => invalidateEquipment(qc),
  });
}
export function useSendToContractor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ unitId, input }: { unitId: string; input: { contractorId: string; reason?: string | null; expectedReturn?: string | null; costEUR?: number | null } }) =>
      api.post(`/api/equipment/units/${unitId}/to-contractor`, input),
    meta: { successMessage: "Передано подрядчику" },
    onSuccess: () => invalidateEquipment(qc),
  });
}
export function useReturnFromContractor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note?: string | null }) => api.post(`/api/equipment/handovers/${id}/return`, { note }),
    meta: { successMessage: "Возвращено от подрядчика" },
    onSuccess: () => invalidateEquipment(qc),
  });
}
