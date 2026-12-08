import { useQuery } from "@tanstack/react-query";
import type { ActivityItemDTO, ApexDashboardDTO, Finance, TodayDTO, TodayQuickActionDTO, TodayRef } from "@sever/contracts";
import { api } from "../../lib/api.ts";
import { isoFromLocal } from "../../lib/datetime.ts";

const belgradeDay = (at: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Belgrade" }).format(new Date(at));

export function useReadOnlyToday() {
  return useQuery({ queryKey: ["bo2", "today"], queryFn: () => api.get<ApexDashboardDTO>("/api/backoffice/today"), refetchInterval: 30_000 });
}
/** B1: direction chips, next project, readiness, events and problems with deadlines. */
export function useTodaySummary() {
  return useQuery({ queryKey: ["bo2", "today-summary"], queryFn: () => api.get<TodayDTO>("/api/today"), refetchInterval: 30_000 });
}
export function useQuickActions() {
  return useQuery({ queryKey: ["bo2", "today-quick"], queryFn: () => api.get<TodayQuickActionDTO[]>("/api/today/quick-actions"), refetchInterval: 60_000 });
}
export function useActivity(limit = 10) {
  return useQuery({ queryKey: ["bo2", "activity", limit], queryFn: () => api.get<ActivityItemDTO[]>(`/api/activity?limit=${limit}`), refetchInterval: 60_000 });
}
/** B2: profit per bucket for the last `days` days (requires finance.view). */
export function useProfitSeries(days: number, enabled: boolean, offset = 0) {
  return useQuery({
    enabled,
    queryKey: ["bo2", "profit-series", days, offset],
    queryFn: () => {
      // Whole Belgrade days, so buckets line up with the server. `offset` pages back by whole windows.
      const endMs = Date.now() + 86_400_000 - offset * days * 86_400_000;
      const end = isoFromLocal(`${belgradeDay(endMs)}T00:00`);
      const start = isoFromLocal(`${belgradeDay(endMs - days * 86_400_000)}T00:00`);
      return api.get<Finance.ProfitSeriesDTO>(`/api/finance/profit-series?from=${encodeURIComponent(start)}&to=${encodeURIComponent(end)}&bucket=${days > 120 ? "month" : days > 31 ? "week" : "day"}`);
    },
  });
}
/** Where a Today reference leads. */
export function todayRefLink(ref: TodayRef, canOperate: boolean): string {
  const base = "/backoffice-v2";
  if (ref.kind === "problem") return `${base}/projects?tab=problems`;
  if (ref.kind === "warehouse") return canOperate ? `${base}/operations/projects/${ref.id}` : `${base}/projects/${ref.id}`;
  return `${base}/projects/${ref.id}${ref.tab ? `?tab=${ref.tab}` : ""}`;
}