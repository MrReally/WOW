import { useQuery } from "@tanstack/react-query";
import type { Projects } from "@sever/contracts";
import { isDenied, retryUnlessDenied, useSessionScope } from "../../app/privateQuery.ts";
import { api } from "../../lib/api.ts";

/**
 * The only reader of /api/clients. With siteOrders.view the list has the real
 * names and contacts of site customers, so it is cached per user and permission
 * set and dropped once no screen needs it. gcTime is the same for everyone on
 * purpose: on a user switch TanStack applies the new options to the old entry,
 * and a longer time there would keep the previous user's list in memory.
 */
export function useClientsQuery({ prefix = ["clients"], enabled = true }: { prefix?: readonly string[]; enabled?: boolean } = {}) {
  const scope = useSessionScope();
  const clients = useQuery({
    enabled,
    queryKey: [...prefix, ...scope],
    queryFn: () => api.get<Projects.ClientDTO[]>("/api/clients"),
    retry: retryUnlessDenied,
    gcTime: 0,
  });
  return { ...clients, data: isDenied(clients.error) ? undefined : clients.data };
}
