import { useQuery } from "@tanstack/react-query";
import type { ApexDashboardDTO } from "@sever/contracts";
import { api } from "../../lib/api.ts";

export function useReadOnlyToday() {
  return useQuery({ queryKey: ["bo2", "today"], queryFn: () => api.get<ApexDashboardDTO>("/api/backoffice/today"), refetchInterval: 30_000 });
}
