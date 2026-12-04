import { useQuery } from "@tanstack/react-query";
import type { Projects } from "@sever/contracts";
import { api } from "../../lib/api.ts";

export function useSelectionAvailability(modelIds: string[], from: string, to: string) {
  return useQuery({
    enabled: modelIds.length > 0 && !!from && !!to,
    queryKey: ["bo2", "selection-availability", modelIds, from, to],
    queryFn: () => api.post<Projects.AvailabilitySelectionResultDTO>("/api/reservations/availability/query", { from, to, lines: [{ mode: "all", models: modelIds.map(modelId => ({ modelId, qty: 1 })) }] } satisfies Projects.AvailabilitySelectionInput),
  });
}
