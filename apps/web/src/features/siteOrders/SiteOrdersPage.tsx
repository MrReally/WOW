import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { SITE_ORDER_LIST_STATES, type SiteOrderListState } from "@sever/contracts/site-integration";
import { Button, EmptyState, ErrorState, Loading } from "../../ui-kit/index.ts";
import { siteOrderStateLabel } from "../../lib/labels.ts";
import { SiteOrderList } from "./components/SiteOrderList.tsx";
import { useSiteOrderQueue, useSiteOrders } from "./hooks.ts";
import { SiteOrderDetail } from "./SiteOrderPanel.tsx";

/** The queue and one opened order. The host owns the URL. */
export function SiteOrdersPage({ orderId, onOpen }: { orderId: string | null; onOpen: (id: string | null) => void }) {
  const queue = useSiteOrderQueue();
  // Kept here, so that coming back from an order returns to the same list.
  const [state, setState] = useState<SiteOrderListState | null>("attention");
  if (queue.isLoading) return <Loading />;
  if (queue.error) return <ErrorState error={queue.error} onRetry={() => void queue.refetch()} />;
  if (!queue.enabled) return <EmptyState title="Заявки с сайта недоступны" />;
  if (orderId) return <div className="stack">
    <div><Button variant="ghost" onClick={() => onOpen(null)}>‹ Все заявки</Button></div>
    <SiteOrderDetail id={orderId} />
  </div>;
  return <div className="stack">
    <div className="row site-order__filters" role="group" aria-label="Состояние заявок">
      {([...SITE_ORDER_LIST_STATES, null] as const).map(value => <button key={value ?? "all"} type="button" className={`chip ${state === value ? "chip--accent chip--solid" : "chip--neutral"}`} aria-pressed={state === value} onClick={() => setState(value)}>
        {value ? siteOrderStateLabel[value] : "Все"}{value === "attention" && queue.needsAttention > 0 ? ` · ${queue.needsAttention}` : ""}
      </button>)}
    </div>
    <Orders state={state} onOpen={onOpen} />
  </div>;
}

function Orders({ state, onOpen }: { state: SiteOrderListState | null; onOpen: (id: string) => void }) {
  const orders = useSiteOrders(state);
  if (orders.isLoading) return <Loading />;
  if (!orders.data) return <ErrorState error={orders.error} onRetry={() => void orders.refetch()} />;
  return <SiteOrderList
    items={orders.data.pages.flatMap(page => page.items)}
    onOpen={onOpen}
    onMore={orders.hasNextPage ? () => void orders.fetchNextPage() : undefined}
    loadingMore={orders.isFetchingNextPage}
  />;
}

/** `/site-orders/:id?` outside Backoffice V2. */
export function SiteOrdersRoute() {
  const { id } = useParams();
  const navigate = useNavigate();
  return <SiteOrdersPage orderId={id ?? null} onOpen={next => navigate(next ? `/site-orders/${next}` : "/site-orders")} />;
}

/** The way in from a project list; nothing at all for everyone who has no queue. */
export function SiteOrdersEntry({ className = "btn btn--secondary btn--block" }: { className?: string }) {
  const queue = useSiteOrderQueue();
  if (!queue.enabled) return null;
  return <Link className={className} to="/site-orders">Заявки с сайта{queue.needsAttention > 0 ? ` · ${queue.needsAttention}` : ""}</Link>;
}
