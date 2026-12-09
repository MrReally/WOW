import { useQuery } from "@tanstack/react-query";
import type { ActivityItemDTO, ApexDashboardDTO, Finance, TodayDTO, TodayQuickActionDTO, TodayRef } from "@sever/contracts";
import { api } from "../../lib/api.ts";
import { isoFromLocal } from "../../lib/datetime.ts";
import { uiNow } from "../../lib/fixtureMode.ts";
import type { PfPeriod } from "./profitPeriod.ts";

const belgradeDay = (at: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Belgrade" }).format(new Date(at));

export function useReadOnlyToday() {
  return useQuery({ queryKey: ["bo2", "today"], queryFn: () => api.get<ApexDashboardDTO>("/api/backoffice/today"), refetchInterval: 30_000 });
}
/** B1: direction chips, next project, readiness chips, events for 10 days. */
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
      const endMs = uiNow() + 86_400_000 - offset * days * 86_400_000;
      const end = isoFromLocal(`${belgradeDay(endMs)}T00:00`);
      const start = isoFromLocal(`${belgradeDay(endMs - days * 86_400_000)}T00:00`);
      return api.get<Finance.ProfitSeriesDTO>(`/api/finance/profit-series?from=${encodeURIComponent(start)}&to=${encodeURIComponent(end)}&bucket=${days > 120 ? "month" : days > 31 ? "week" : "day"}`);
    },
  });
}
/** B2 for the Today "Profit" card: an exact period chosen on the card. */
export function useProfitPeriod(period: PfPeriod, enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["bo2", "profit-period", period.from, period.to, period.granularity],
    queryFn: () => api.get<Finance.ProfitSeriesDTO>(`/api/finance/profit-series?from=${encodeURIComponent(period.from)}&to=${encodeURIComponent(period.to)}&bucket=${period.granularity}`),
    refetchInterval: 60_000,
  });
}

const TAB_ALIASES: Record<string, string> = { docs: "documents" };
/** Where a Today reference leads (the path is under /backoffice-v2). */
export function todayRefLink(ref: TodayRef, canOperate: boolean): string {
  const base = "/backoffice-v2";
  const tab = ref.tab ? (TAB_ALIASES[ref.tab] ?? ref.tab) : undefined;
  switch (ref.kind) {
    case "problem": return `${base}/projects?tab=problems`;
    case "debt": return `${base}/finance?tab=debts`;
    case "finance": return `${base}/finance${tab ? `?tab=${tab}` : ""}`;
    case "venues": return `${base}/venues${tab ? `?tab=${tab === "list" ? "places" : tab}` : ""}`;
    case "people": return `${base}/people${tab ? `?tab=${tab}` : ""}`;
    case "projects": return `${base}/projects?tab=${tab ?? "list"}`;
    case "warehouse": return ref.id ? (canOperate ? `${base}/operations/projects/${ref.id}` : `${base}/projects/${ref.id}`) : `${base}/warehouse${tab ? `?tab=${tab}` : ""}`;
    default: return ref.id ? `${base}/projects/${ref.id}${tab ? `?tab=${tab}` : ""}` : `${base}/projects`;
  }
}
