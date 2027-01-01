import type { Equipment, Projects } from "@sever/contracts";

/** Null = unknown/unverifiable, false = not fully returned; a string identifies a real completed return. */
export type ConfirmedReturn = string | false | null;
type ReturnUnit = Pick<Equipment.EquipmentUnitDTO, "id" | "status" | "currentProjectId">;
type ReturnMark = Pick<Projects.OperationUnitMarkDTO, "unitId" | "stage" | "status">;
type ReturnMovement = Pick<Equipment.JournalEntryDTO, "id" | "unitId" | "modelId" | "qty" | "action" | "toStatus" | "at">;

/** A failed serial with an explicit latest transactional replacement-detachment
 * is historical, not a physical warehouse return. Never hide a still assigned,
 * still linked, or marked serial; a later issue makes it expected again. */
export function isResolvedReplacementDetachment(projectId: string, unit: ReturnUnit | undefined, currentExpected: boolean, movement: ReturnMovement | undefined): boolean {
  return !!unit && !currentExpected && unit.currentProjectId !== projectId &&
    movement?.action === "replacement_detached" && movement.toStatus === "in_repair";
}
export function confirmedWarehouseReturn(projectId: string, resolvedUnitIds: readonly string[], units: readonly ReturnUnit[], marks: readonly ReturnMark[], journal: readonly ReturnMovement[]): ConfirmedReturn {
  // The journal endpoint is limited to 2000 rows. Never infer completion from a potentially truncated ledger.
  if (journal.length >= 2000) return null;
  const expected = new Set(resolvedUnitIds);
  for (const unit of units) if (unit.status === "on_project" && unit.currentProjectId === projectId) expected.add(unit.id);
  for (const mark of marks) if ((mark.stage === "pickup" && mark.status === "picked") || (mark.stage === "return" && mark.status === "returned")) expected.add(mark.unitId);
  const currentExpected = new Set(expected);
  const returnedMarks = new Set(marks.filter(mark => mark.stage === "return" && mark.status === "returned").map(mark => mark.unitId));
  const latest = new Map<string, ReturnMovement>();
  const quantity = new Map<string, { issued: number; returned: number; incomplete: number }>();
  const movementIds: string[] = [];
  for (const row of journal) {
    if (!["issued", "returned", "return_incomplete", "return_reversed", "replacement_detached"].includes(row.action)) continue;
    if (!row.id || !Number.isFinite(Date.parse(row.at))) return null;
    movementIds.push(row.id);
    if (row.unitId) {
      expected.add(row.unitId);
      const previous = latest.get(row.unitId);
      if (previous && Date.parse(previous.at) === Date.parse(row.at) && previous.id !== row.id) return null;
      if (!previous || Date.parse(previous.at) < Date.parse(row.at)) latest.set(row.unitId, row);
    } else {
      // Include even unplanned quantity issues, not just current reservation rows.
      if (!row.modelId || !Number.isSafeInteger(row.qty) || (row.qty ?? 0) <= 0) return null;
      const totals = quantity.get(row.modelId) ?? { issued: 0, returned: 0, incomplete: 0 };
      if (row.action === "issued") totals.issued += row.qty!;
      else if (row.action === "returned") totals.returned += row.qty!;
      else if (row.action === "return_incomplete") totals.incomplete += row.qty!;
      else return null;
      quantity.set(row.modelId, totals);
    }
  }
  for (const [id, movement] of latest) {
    if (isResolvedReplacementDetachment(projectId, units.find(item => item.id === id), currentExpected.has(id), movement)) expected.delete(id);
  }
  if (expected.size === 0 && quantity.size === 0) return false;
  for (const id of expected) {
    const unit = units.find(item => item.id === id);
    if (!unit) return null;
    if (unit.status === "on_project" && unit.currentProjectId === projectId) return false;
    const move = latest.get(id);
    // A missing/repair/loss resolution or a stale "returned" mark is not proof of a physical return.
    if (!move || !returnedMarks.has(id) || !["returned", "return_incomplete"].includes(move.action) || move.toStatus !== "in_stock") return false;
  }
  for (const totals of quantity.values()) {
    if (totals.issued <= 0 || totals.issued !== totals.returned || totals.incomplete !== 0) return false;
  }
  return movementIds.sort().join(",");
}
