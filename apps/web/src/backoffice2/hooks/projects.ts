import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { Projects } from "@sever/contracts";
import { api } from "../../lib/api.ts";

export function useReadOnlyProjects(mine = false) {
  return useQuery({ queryKey: ["bo2", "projects", mine], queryFn: () => api.get<Projects.ProjectDTO[]>(`/api/backoffice/projects${mine ? "?mine=true" : ""}`) });
}

export const projectSorts = ["dateDesc", "dateAsc", "nameAsc", "nameDesc"] as const;
export type ProjectSort = typeof projectSorts[number];

export function useProjectPageSearch(q: string, venueIds: string[], statuses: Projects.ProjectStatus[], sort: ProjectSort, enabled = true) {
  return useInfiniteQuery({ enabled, queryKey: ["bo2", "project-page", q, venueIds, statuses, sort], initialPageParam: "", queryFn: ({ pageParam }) => {
    const params = new URLSearchParams({ limit: "30", sort });
    if (q.trim()) params.set("q", q.trim());
    if (q.trim() && venueIds.length) params.set("venueIds", venueIds.join(","));
    if (statuses.length) params.set("statuses", statuses.join(","));
    if (pageParam) params.set("cursor", pageParam);
    return api.get<{ items: Projects.ProjectDTO[]; nextCursor: string | null; total: number }>(`/api/backoffice/projects/page?${params}`);
  }, getNextPageParam: page => page.nextCursor ?? undefined });
}
export function useProjectReadOnly(id?: string) {
  return useQuery({ enabled: !!id, queryKey: ["bo2", "project", id], queryFn: () => api.get<Projects.ProjectDTO>(`/api/backoffice/projects/${id}`) });
}
