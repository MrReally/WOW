import { useQuery } from "@tanstack/react-query";
import type { Projects } from "@sever/contracts";
import { api } from "../../lib/api.ts";

export function useReadOnlyProjects(mine = false) {
  return useQuery({ queryKey: ["bo2", "projects", mine], queryFn: () => api.get<Projects.ProjectDTO[]>(`/api/backoffice/projects${mine ? "?mine=true" : ""}`) });
}
