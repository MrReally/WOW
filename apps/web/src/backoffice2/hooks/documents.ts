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


const refresh = (cache: ReturnType<typeof useQueryClient>) => {
  for (const key of ["bo2", "equipment", "projects", "operations"]) void cache.invalidateQueries({ queryKey: [key] });
};
export interface DocumentSave { id: string; payload: Operations.OperationPayload; documentAt?: string; expectedVersion?: number }
export function useDocumentHistory(id?: string) {
  return useQuery({ enabled: !!id, queryKey: ["bo2", "document", id, "history"], queryFn: () => api.get<Operations.OperationRevisionDTO[]>(`/api/operations/documents/${id}/history`) });
}
export function useUpdateDocument() {
  const cache = useQueryClient();
  return useMutation({ mutationFn: ({ id, payload, documentAt }: DocumentSave) => api.patch<Operations.OperationDocumentDTO>(`/api/operations/documents/${id}`, { ...payload, ...(documentAt ? { documentAt } : {}) }), onSuccess: () => refresh(cache) });
}
export function usePostDocument() {
  const cache = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api.post<Operations.OperationDocumentDTO>(`/api/operations/documents/${id}/post`, {}), onSuccess: () => refresh(cache) });
}
export function useReviseDocument() {
  const cache = useQueryClient();
  return useMutation({ mutationFn: ({ id, payload, documentAt, expectedVersion }: DocumentSave) => api.post<Operations.OperationDocumentDTO>(`/api/operations/documents/${id}/revisions`, { ...payload, ...(documentAt ? { documentAt } : {}), expectedVersion }), onSuccess: () => refresh(cache) });
}
export function useReverseDocument() {
  const cache = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api.post<Operations.OperationDocumentDTO>(`/api/operations/documents/${id}/reverse`, {}), onSuccess: () => refresh(cache) });
}
