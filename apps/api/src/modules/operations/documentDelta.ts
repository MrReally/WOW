import type { Operations } from "@sever/contracts";

type Payload = Extract<Operations.OperationPayload, { kind: "issue" | "return" }>;
export type QuantityDelta = { modelId: string; warehouseId: string | null; delta: number };
export type DocumentDelta = { addedUnitIds: string[]; removedUnitIds: string[]; quantities: QuantityDelta[] };

/** Computes only the changes between two versions; it does not move inventory. */
export function documentDelta(previous: Payload, next: Payload): DocumentDelta {
  if (previous.kind !== next.kind || previous.projectId !== next.projectId) throw new Error("Document kind or project changed");
  if (previous.kind === "issue" && next.kind === "issue" && (previous.reservationId ?? null) !== (next.reservationId ?? null)) throw new Error("Reservation changed");
  if (previous.kind === "return" && next.kind === "return" && ((previous.warehouseId ?? null) !== (next.warehouseId ?? null) || (previous.venueId ?? null) !== (next.venueId ?? null))) throw new Error("Return destination changed");
  if (previous.kind === "return" && next.kind === "return") {
    const beforeExpected = new Set(previous.expectedUnitIds), afterExpected = new Set(next.expectedUnitIds);
    if (beforeExpected.size !== previous.expectedUnitIds.length || afterExpected.size !== next.expectedUnitIds.length || beforeExpected.size !== afterExpected.size || [...beforeExpected].some(id => !afterExpected.has(id))) throw new Error("Expected return units changed");
    if (next.returnedUnitIds.some(id => !afterExpected.has(id))) throw new Error("Unexpected returned unit");
  }
  const unitIds = (payload: Payload) => payload.kind === "issue" ? payload.unitIds : payload.returnedUnitIds;
  const beforeIds = unitIds(previous), afterIds = unitIds(next);
  if (new Set(beforeIds).size !== beforeIds.length || new Set(afterIds).size !== afterIds.length) throw new Error("Duplicate unit");
  const before = new Set(beforeIds), after = new Set(afterIds);
  const totals = new Map<string, QuantityDelta>();
  const accumulate = (lines: NonNullable<Payload["quantityLines"]>, sign: number) => {
    for (const line of lines) {
      if (!Number.isInteger(line.qty) || line.qty <= 0) throw new Error("Invalid quantity");
      const key = JSON.stringify([line.modelId, line.warehouseId ?? null]);
      const row = totals.get(key) ?? { modelId: line.modelId, warehouseId: line.warehouseId ?? null, delta: 0 };
      row.delta += sign * line.qty;
      totals.set(key, row);
    }
  };
  accumulate(previous.quantityLines ?? [], -1);
  accumulate(next.quantityLines ?? [], 1);
  return { addedUnitIds: afterIds.filter(id => !before.has(id)), removedUnitIds: beforeIds.filter(id => !after.has(id)), quantities: [...totals.values()].filter(row => row.delta !== 0) };
}
