import { useQuery } from "@tanstack/react-query";
import type { Projects, Venues } from "@sever/contracts";
import { api } from "../../lib/api.ts";
import { useClientsQuery } from "../projects/clientsQuery.ts";

export function useGlobalSearchData(enabled: boolean) {
  const projects = useQuery({
    enabled,
    queryKey: ["projects", "list"],
    queryFn: () => api.get<Projects.ProjectDTO[]>("/api/projects"),
  });
  const clients = useClientsQuery({ enabled });
  const venues = useQuery({
    enabled,
    queryKey: ["venues"],
    queryFn: () => api.get<Venues.VenueDTO[]>("/api/venues"),
  });

  return { projects, clients, venues };
}
