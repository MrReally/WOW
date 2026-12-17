import type { Plans, Projects, Equipment } from "@sever/contracts";
import { resolveModel } from "./drawing.tsx";

export function reconcile(elements: Plans.PlanElementDTO[], models: Equipment.EquipmentModelDTO[]) {
  const needs = new Map<string, { model: Equipment.EquipmentModelDTO; qty: number }>();
  const unresolved = new Map<string, number>();
  const unknown = (label: string, qty: number) => unresolved.set(label,(unresolved.get(label) ?? 0)+qty);
  for (const e of elements) {
    if (e.kind === "label" || e.kind === "power") continue;
    // Routed segments are not individual stock cables unless a model is specified.
    if (e.kind === "cable" && !e.modelId && !e.attrs?.modelName) continue;
    const qty = e.kind === "cable" ? Number(e.attrs?.cableQuantity ?? 1) : 1;
    const model = resolveModel(e,models);
    if (!model) {
      unknown(String(e.attrs?.modelName || e.label || "Без модели"),qty);
      continue;
    }
    needs.set(model.id,{model,qty:(needs.get(model.id)?.qty ?? 0)+qty});
  }
  return {needs:[...needs.values()], unresolved:[...unresolved]};
}

export function bookingPeriods(rows: Projects.ReservationDTO[], modelId: string, qty: number,
  project: Pick<Projects.ProjectDTO,"startsAt"|"endsAt">) {
  const groups = new Map<string,Projects.ReservationDTO[]>();
  for (const r of rows.filter(r => r.modelId === modelId && !r.isReserve)) {
    const key = r.startsAt + "/" + r.endsAt;
    groups.set(key,[...(groups.get(key) ?? []),r]);
  }
  if (!groups.size) groups.set("new",[]);
  return [...groups].map(([key,items]) => {
    const { startsAt, endsAt } = items[0] ?? project;
    const total = items.reduce((n,r) => n+r.qty,0);
    return {key, startsAt, endsAt, total, missing:qty-total, create:!items.length,
      choices:items.filter(r => !r.kitReservationId)};
  }).filter(p => p.missing > 0);
}
