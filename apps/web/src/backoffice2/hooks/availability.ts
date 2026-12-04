import { useQuery } from "@tanstack/react-query";
import type { Projects } from "@sever/contracts";
import { api } from "../../lib/api.ts";

export type SelectionQueryLine = { id: number; selected: string[]; mode: "any" | "all"; quantity: number; mix: boolean; quantities: Record<string, number> };
export function validSelection(line: SelectionQueryLine) {
  return line.selected.length > 0 && (line.mode === "any" ? Number.isInteger(line.quantity) && line.quantity > 0 : line.selected.every(id => Number.isInteger(line.quantities[id] ?? 1) && (line.quantities[id] ?? 1) > 0));
}
export function useSelectionAvailability(lines: SelectionQueryLine[], from: string, to: string, enabled = true) {
  const included = lines.filter(validSelection);
  const payloadLines = included.map(line => ({ mode: line.mode, qty: line.mode === "any" ? line.quantity : 1, mixAllowed: line.mix, models: line.selected.map(modelId => ({ modelId, qty: line.quantities[modelId] ?? 1 })) }));
  return useQuery({
    enabled: enabled && included.length > 0 && !!from && !!to,
    queryKey: ["bo2", "selection-availability", included.map(line => line.id), payloadLines, from, to],
    queryFn: async () => {
      const result = await api.post<Projects.AvailabilitySelectionResultDTO>("/api/reservations/availability/query", { from, to, lines: payloadLines } satisfies Projects.AvailabilitySelectionInput);
      return new Map(included.map((line, index) => [line.id, result.lines[index]!]));
    },
  });
}
