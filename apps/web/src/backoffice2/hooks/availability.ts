import { useQuery } from "@tanstack/react-query";
import type { Projects } from "@sever/contracts";
import { api } from "../../lib/api.ts";

export function useSelectionAvailability(modelIds: string[], from: string, to: string, mode: "any" | "all", quantity: number, mixAllowed: boolean, quantities: Record<string, number>) {
  const valid = mode === "any" ? Number.isInteger(quantity) && quantity > 0 : modelIds.every(id => Number.isInteger(quantities[id] ?? 1) && (quantities[id] ?? 1) > 0);
  return useQuery({
    enabled: modelIds.length > 0 && !!from && !!to && valid,
    queryKey: ["bo2", "selection-availability", modelIds, from, to, mode, quantity, mixAllowed, quantities],
    queryFn: () => api.post<Projects.AvailabilitySelectionResultDTO>("/api/reservations/availability/query", { from, to, lines: [{ mode, qty: mode === "any" ? quantity : 1, mixAllowed, models: modelIds.map(modelId => ({ modelId, qty: quantities[modelId] ?? 1 })) }] } satisfies Projects.AvailabilitySelectionInput),
  });
}
