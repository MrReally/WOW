import { useEffect, useState } from "react";
import type { SiteOrderDetailDTO } from "@sever/contracts/site-integration";
import { ErrorState, Loading } from "../../ui-kit/index.ts";
import { useSession } from "../../app/session.ts";
import { useLegacyNavigate } from "../../lib/legacyNav.tsx";
import { useContractorItems, useEquipmentModels, useReservations } from "../projects/hooks.ts";
import { DismissSiteOrderSheet } from "./components/DismissSiteOrderSheet.tsx";
import { SiteConversionSheet } from "./components/SiteConversionSheet.tsx";
import { SiteOrderView, type BookedState } from "./components/SiteOrderView.tsx";
import { SiteOrderChangedError, useSiteOrder, useSiteOrderActions } from "./hooks.ts";

const NO_PROJECT: BookedState = { status: "no-project", lines: [] };

/** An order from the queue. */
export function SiteOrderDetail({ id }: { id: string }) {
  const order = useSiteOrder(id);
  if (order.data) return <SiteOrderPanel key={id} order={order.data} linkToProject />;
  return order.isPending ? <Loading /> : <ErrorState error={order.error} onRetry={() => void order.refetch()} />;
}

/** Also used on the page of the project created from the order. */
export function SiteOrderPanel({ order, linkToProject = false }: { order: SiteOrderDetailDTO; linkToProject?: boolean }) {
  return order.projectId
    ? <WithBookings projectId={order.projectId}>{booked => <Panel order={order} booked={booked} linkToProject={linkToProject} />}</WithBookings>
    : <Panel order={order} booked={NO_PROJECT} linkToProject={linkToProject} />;
}

function WithBookings({ projectId, children }: { projectId: string; children: (booked: BookedState) => JSX.Element }) {
  const reservations = useReservations(projectId), contractorItems = useContractorItems(projectId), models = useEquipmentModels();
  if (reservations.isError || contractorItems.isError) return children({ status: "error", lines: [] });
  if (!reservations.data || !contractorItems.data || models.isLoading) return children({ status: "loading", lines: [] });
  return children({
    status: "ready",
    planned: contractorItems.data.filter(item => !item.booked || item.sitePlanningOnly).map(item => ({ id: item.id, name: item.name, qty: item.qty, note: null })),
    lines: [
      ...reservations.data.map(row => ({ id: row.id, name: models.data?.find(model => model.id === row.modelId)?.name ?? "Модель недоступна", qty: row.qty, note: row.isReserve ? "Резерв" : null })),
      // An order line of a contractor is a plan until somebody confirms it.
      ...contractorItems.data.filter(item => item.booked && !item.sitePlanningOnly).map(item => ({ id: item.id, name: item.name, qty: item.qty, note: "Подрядчик, бронь подтверждена" })),
    ],
  });
}

function Panel({ order, booked, linkToProject }: { order: SiteOrderDetailDTO; booked: BookedState; linkToProject: boolean }) {
  const { can } = useSession();
  const navigate = useLegacyNavigate();
  const { retry, dismiss } = useSiteOrderActions(order.id);
  // The version on screen when the dialog opened: a background refresh must not slip a newer one into the decision.
  const [dismissing, setDismissing] = useState<string | null>(null);
  const [converting, setConverting] = useState(false);
  const canConvert = !!order.conversion?.canPrepare && can("siteOrders.view") && can("siteOrders.manage") && can("projects.view") && can("projects.manage", "projects.reservation.manage") && can("finance.view") && can("finance.manage");
  useEffect(() => { if (!canConvert) setConverting(false); }, [canConvert]);
  const failed = [retry.error, dismiss.error].find(error => error instanceof SiteOrderChangedError);
  const reset = () => { retry.reset(); dismiss.reset(); };
  return <>
    <SiteOrderView
      order={order}
      booked={booked}
      busy={retry.isPending || dismiss.isPending}
      notice={failed?.message ?? null}
      onRetry={() => { reset(); retry.mutate(order.version); }}
      onDismiss={() => { reset(); setDismissing(order.version); }}
      onPrepare={canConvert ? () => setConverting(true) : undefined}
      onOpenProject={linkToProject && can("projects.view") ? () => navigate(`/projects/${order.projectId}`) : undefined}
    />
    {converting && canConvert && <SiteConversionSheet id={order.id} onClose={() => setConverting(false)} />}
    {dismissing && <DismissSiteOrderSheet busy={dismiss.isPending} onClose={() => setDismissing(null)} onConfirm={reason => dismiss.mutate({ version: dismissing, reason }, {
      onSuccess: () => setDismissing(null),
      // Any other failure keeps the dialog and the typed reason.
      onError: error => { if (error instanceof SiteOrderChangedError) setDismissing(null); },
    })} />}
  </>;
}
