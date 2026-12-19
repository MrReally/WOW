import type { Equipment, Projects } from "@sever/contracts";

export type EquipmentProgress = { done: number; total: number };
export type TrackedEquipmentStage = Exclude<Projects.ProjectChecklistGroup, "show">;

type SerialRow = {
  id: string;
  isReserve: boolean;
  statuses: readonly Projects.OperationUnitMarkStatus[];
};
type QuantityJournalRow = Pick<Equipment.JournalEntryDTO, "action" | "modelId" | "qty">;
type PlannedQuantity = Pick<Projects.ReservationDTO, "modelId" | "qty">;
type PrepQuantity = Pick<Projects.ReservationDTO, "qty" | "packedQty">;

const completedStatus = {
  prep: "packed",
  pickup: "picked",
  delivery: "delivered",
  mount: "mounted",
  dismantle: "collected",
  return: "returned",
} as const satisfies Record<TrackedEquipmentStage, Projects.OperationUnitMarkStatus>;

export function warehouseProgress(
  stage: TrackedEquipmentStage,
  serialRows: readonly SerialRow[],
  plannedSerial: number,
  quantities: readonly PlannedQuantity[],
  journal: readonly QuantityJournalRow[],
  packing: readonly PrepQuantity[] = [],
): EquipmentProgress {
  // The same unit can appear in more than one reservation. Count the physical mark once.
  const seen = new Set<string>();
  const finished = new Set<string>();
  for (const row of serialRows) {
    seen.add(row.id);
    if (row.statuses.includes(completedStatus[stage]) ||
      (stage === "mount" && row.isReserve && row.statuses.includes("held_in_reserve"))) {
      finished.add(row.id);
    }
  }
  let done = finished.size;
  let total = Math.max(plannedSerial, seen.size);

  if (stage === "prep") {
    for (const row of packing) {
      total += row.qty;
      done += Math.min(row.qty, row.packedQty ?? 0);
    }
  }
  // Stock movement remains separate from packing.
  if (stage === "pickup" || stage === "return") {
    const planned = new Map<string, number>();
    for (const { modelId, qty } of quantities) planned.set(modelId, (planned.get(modelId) ?? 0) + qty);
    const totals = new Map<string, { issued: number; returned: number; incomplete: number }>();
    for (const row of journal) {
      if (!row.modelId || !planned.has(row.modelId) || !row.qty) continue;
      const movement = totals.get(row.modelId) ?? { issued: 0, returned: 0, incomplete: 0 };
      if (row.action === "issued") movement.issued += row.qty;
      if (row.action === "returned") movement.returned += row.qty;
      if (row.action === "return_incomplete") movement.incomplete += row.qty;
      totals.set(row.modelId, movement);
    }
    for (const [modelId, qty] of planned) {
      const { issued, returned, incomplete } = totals.get(modelId) ?? { issued: 0, returned: 0, incomplete: 0 };
      if (stage === "pickup") {
        total += qty;
        done += Math.max(0, Math.min(qty, issued - returned - incomplete));
      } else {
        total += issued;
        done += Math.max(0, Math.min(issued, returned));
      }
    }
  }
  return { done, total };
}

type SupplierOrder = Pick<Projects.ContractorOrderDTO, "fulfillmentMode" | "lines">;
type SupplierItem = Pick<Projects.ContractorItemDTO, "orderId" | "kind" | "qty" | "receivedAt" | "returnedAt">;

export function contractorProgress(
  stage: TrackedEquipmentStage,
  orders: readonly SupplierOrder[],
  items: readonly SupplierItem[],
  hasDeliveryStage = true,
): EquipmentProgress | null {
  if (stage !== "pickup" && stage !== "delivery" && stage !== "return") return null;
  const rows = orders
    .filter(order => stage === "return" || (stage === "pickup" && !hasDeliveryStage) ||
      order.fulfillmentMode === (stage === "pickup" ? "dry_rental" : "contractor_delivery"))
    .flatMap(order => order.lines);
  // The legacy workflow labels receipt as "Забрали" and doesn't store a fulfillment mode.
  const legacy = stage === "delivery" ? [] : items.filter(item => !item.orderId && item.kind === "equipment");
  let total = 0, done = 0;
  for (const row of [...rows, ...legacy]) {
    // A supplier line not received has nothing to return.
    if (stage === "return" && !row.receivedAt && !row.returnedAt) continue;
    total += row.qty;
    if (stage === "return" ? row.returnedAt : row.receivedAt) done += row.qty;
  }
  return { done, total };
}
