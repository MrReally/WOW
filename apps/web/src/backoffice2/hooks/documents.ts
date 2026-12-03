import { useQuery } from "@tanstack/react-query";
import type { Operations } from "@sever/contracts";
import { api } from "../../lib/api.ts";

export function useWarehouseDocuments() {
  return useQuery({ queryKey: ["bo2", "documents"], queryFn: () => api.get<Operations.OperationDocumentDTO[]>("/api/operations/documents") });
}
