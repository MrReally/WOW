import type { SiteOrderListItemDTO } from "@sever/contracts/site-integration";
import { Button, EmptyState, StatusBadge } from "../../../ui-kit/index.ts";
import { configuredDateTime } from "../../../lib/dateFormat.ts";
import { siteOrderProblem, siteOrderStateLabel, siteOrderStateTone } from "../../../lib/labels.ts";
import { siteDay } from "./SiteOrderView.tsx";

export function SiteOrderList({ items, onOpen, onMore, loadingMore }: { items: SiteOrderListItemDTO[]; onOpen: (id: string) => void; onMore?: () => void; loadingMore: boolean }) {
  if (items.length === 0) return <EmptyState title="Заявок нет" />;
  return <div className="stack">
    {items.map(({ id, summary, state, code, externalOrderId, receivedAt }) => <button key={id} type="button" className="card card--tappable site-order__item" onClick={() => onOpen(id)}>
      <span className="row row--between site-order__head"><span className="card__title">{summary?.customerName ?? "Данные заявки недоступны"}</span><StatusBadge tone={siteOrderStateTone[state]}>{siteOrderStateLabel[state]}</StatusBadge></span>
      {summary && <span className="card__subtitle">{siteDay(summary.rentalStart)} – {siteDay(summary.rentalEnd)} · позиций: {summary.itemCount}</span>}
      <span className="card__subtitle">Заявка {externalOrderId} · получена {configuredDateTime(receivedAt)}</span>
      {code && <span className="site-order__problem">{siteOrderProblem(code)}</span>}
    </button>)}
    {onMore && <Button variant="secondary" disabled={loadingMore} onClick={onMore}>{loadingMore ? "Загрузка…" : "Показать ещё"}</Button>}
  </div>;
}
