import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SiteOrderDetailDTO, SiteOrderListState, SiteOrderPageDTO, SiteOrderSummaryDTO, SiteConversionPreviewDTO, SiteConversionConfirmInput } from "@sever/contracts/site-integration";
import { isDenied, retryUnlessDenied, useSessionScope } from "../../app/privateQuery.ts";
import { useSession } from "../../app/session.ts";
import { api, ApiError } from "../../lib/api.ts";

const ROOT = "site-orders";
/** Workers move a waiting order on without the user, so an open one is re-read. */
const WAITING_REFRESH_MS = 10_000;

/**
 * Orders hold customer contacts and sums, so unlike other screens they are
 * dropped as soon as they leave the screen and re-read whenever they return.
 */
const PRIVATE = { gcTime: 0, staleTime: 0, refetchOnWindowFocus: true, retry: retryUnlessDenied } as const;

/** TanStack keeps the last data after a failed refetch; here a failure means there is nothing to show. */
const current = <T>(query: { data: T | undefined; isError: boolean }) => (query.isError ? undefined : query.data);
const refreshWaiting = (query: { state: { data?: SiteOrderDetailDTO | null; status: string } }) =>
  query.state.status === "success" && query.state.data?.state === "waiting" ? WAITING_REFRESH_MS : false;

/** Cached answers belong to one user with one exact set of permissions: finance.view alone changes the content. */
function useAccess() {
  const { user, can } = useSession();
  const scope = useSessionScope();
  const view = !!user && can("siteOrders.view");
  return {
    scope: [ROOT, ...scope] as const,
    queue: view && can("projects.manage", "projects.reservation.manage"),
    project: view && can("projects.view"),
  };
}

/** Whether this user has the queue and it exists on this server. Every entry point asks here. */
export function useSiteOrderQueue() {
  const access = useAccess();
  const summary = useQuery({
    ...PRIVATE,
    enabled: access.queue,
    queryKey: [...access.scope, "summary"],
    queryFn: () => api.get<SiteOrderSummaryDTO>("/api/site-orders/summary"),
  });
  const data = access.queue ? current(summary) : undefined;
  return {
    enabled: data?.enabled === true,
    isLoading: summary.isLoading,
    error: summary.error,
    refetch: summary.refetch,
    needsAttention: data?.enabled ? data.needsAttention : 0,
  };
}

export function useSiteOrders(state: SiteOrderListState | null) {
  const access = useAccess();
  const orders = useInfiniteQuery({
    ...PRIVATE,
    enabled: access.queue,
    queryKey: [...access.scope, "list", state],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: "50" });
      if (state) params.set("state", state);
      if (pageParam) params.set("cursor", pageParam);
      return api.get<SiteOrderPageDTO>(`/api/site-orders?${params}`);
    },
    getNextPageParam: page => page.nextCursor,
  });
  return { ...orders, data: access.queue ? current(orders) : undefined };
}

export function useSiteOrder(id: string) {
  const access = useAccess();
  const order = useQuery({
    ...PRIVATE,
    enabled: access.queue,
    queryKey: [...access.scope, "one", id],
    queryFn: () => api.get<SiteOrderDetailDTO>(`/api/site-orders/${encodeURIComponent(id)}`),
    refetchInterval: refreshWaiting,
  });
  return { ...order, data: access.queue ? current(order) : undefined };
}

/** No data when the order is out of the user's scope or the queue does not exist here: then there is no tab. */
export function useProjectSiteOrder(project: { id: string; sourceImportId?: string | null } | undefined) {
  const access = useAccess();
  const enabled = access.project && !!project?.sourceImportId;
  const order = useQuery({
    ...PRIVATE,
    enabled,
    queryKey: [...access.scope, "project", project?.id],
    // An answer, not a failure: every project page asks, and most viewers have no such order.
    queryFn: () => api.get<SiteOrderDetailDTO>(`/api/projects/${project!.id}/site-order`).catch((error: unknown) => {
      if (isDenied(error)) return null;
      throw error;
    }),
    refetchInterval: refreshWaiting,
  });
  return { data: enabled ? current(order) ?? null : null, isLoading: order.isLoading };
}

/**
 * Both actions carry the version the user was looking at. If the order moved on
 * it is reloaded, and the user decides again: nothing is ever sent twice.
 */
export function useSiteOrderActions(id: string) {
  const client = useQueryClient();
  const send = async (action: "retry" | "dismiss", body: { version: string; reason?: string }): Promise<void> => {
    try {
      // The answer is not kept: the scoped queries re-read the order.
      await api.post(`/api/site-orders/${encodeURIComponent(id)}/${action}`, body);
    } catch (error) {
      throw error instanceof ApiError && error.status === 409 ? new SiteOrderChangedError() : error;
    }
  };
  const options = { gcTime: 0, onSettled: () => client.invalidateQueries({ queryKey: [ROOT] }) };
  const retry = useMutation({ ...options, mutationFn: (version: string) => send("retry", { version }), meta: { successMessage: "Заявка отправлена на повторную проверку" } });
  const dismiss = useMutation({ ...options, mutationFn: (input: { version: string; reason: string }) => send("dismiss", input), meta: { successMessage: "Заявка отклонена" } });
  return { retry, dismiss };
}

export class SiteOrderChangedError extends Error {
  constructor() { super("Заявка уже изменилась. Данные обновлены — проверьте их и решите заново."); }
}

/** Mount only while a manager reviews an explicit conversion. Preview never writes. */
export function useSiteOrderConversion(id: string) {
  const access = useAccess();
  const { can } = useSession();
  const allowed = access.queue && can("siteOrders.manage") && can("projects.view") && can("finance.view") && can("finance.manage");
  const client = useQueryClient();
  const preview = useQuery({ ...PRIVATE, enabled: allowed, queryKey: [...access.scope, "conversion", id], queryFn: () => api.get<SiteConversionPreviewDTO>(`/api/site-orders/${encodeURIComponent(id)}/conversion`) });
  const confirm = useMutation({
    gcTime: 0,
    mutationFn: async (input: SiteConversionConfirmInput): Promise<void> => { await api.post(`/api/site-orders/${encodeURIComponent(id)}/convert`, input); },
    onSettled: async () => { await Promise.all([[ROOT], ["projects"], ["finance"], ["backoffice"]].map(queryKey => client.invalidateQueries({ queryKey }))); },
    meta: { successMessage: "Брони и план подрядчиков созданы в черновике" },
  });
  return { preview: { ...preview, data: allowed ? current(preview) : undefined }, confirm, allowed };
}