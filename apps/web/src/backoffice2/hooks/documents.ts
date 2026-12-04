import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Operations } from "@sever/contracts";
import { api } from "../../lib/api.ts";

export function useWarehouseDocuments(includeDeleted = false, enabled = true) {
  return useQuery({ enabled, queryKey: ["bo2", "documents", includeDeleted], queryFn: () => api.get<{ items: Operations.OperationDocumentDTO[]; deletedCount: number }>(`/api/backoffice/warehouse/documents?includeDeleted=${includeDeleted}`) });
}
export function useWarehouseDocument(id?: string) {
  return useQuery({ enabled: !!id, queryKey: ["bo2", "document", id], queryFn: () => api.get<Operations.OperationDocumentDTO>(`/api/operations/documents/${id}`) });
}
export function useDeleteDraftDocument() {
  const cache = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api.post<Operations.OperationDocumentDTO>(`/api/operations/documents/${id}/delete-draft`, {}), onSuccess: () => { void cache.invalidateQueries({ queryKey: ["bo2", "documents"] }); void cache.invalidateQueries({ queryKey: ["bo2", "document"] }); } });
}
export function useRestoreDocument() {
  const cache = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api.post<Operations.OperationDocumentDTO>(`/api/operations/documents/${id}/restore`, {}), onSuccess: () => { void cache.invalidateQueries({ queryKey: ["bo2", "documents"] }); void cache.invalidateQueries({ queryKey: ["bo2", "document"] }); } });
}

