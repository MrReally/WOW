import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Operations } from "@sever/contracts";
import { api } from "../../lib/api.ts";

export function useWarehouseDocuments() {
  return useQuery({ queryKey: ["bo2", "documents"], queryFn: () => api.get<Operations.OperationDocumentDTO[]>("/api/operations/documents") });
}
export function useDeleteDraftDocument() {
  const cache = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api.post<Operations.OperationDocumentDTO>(`/api/operations/documents/${id}/reverse`, {}), onSuccess: () => { void cache.invalidateQueries({ queryKey: ["bo2", "documents"] }); } });
}
export function useRestoreDocument() {
  const cache = useQueryClient();
  return useMutation({ mutationFn: (id: string) => api.post<Operations.OperationDocumentDTO>(`/api/operations/documents/${id}/restore`, {}), onSuccess: () => { void cache.invalidateQueries({ queryKey: ["bo2", "documents"] }); } });
}
