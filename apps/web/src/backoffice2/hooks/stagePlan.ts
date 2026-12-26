import { useMemo } from "react";
import type { Equipment, Plans, Projects } from "@sever/contracts";
import { useAllUnits, useReservations } from "../../features/projects/hooks.ts";

export type UnitSource = "on_project" | "distributed" | "reserve";

export interface PlanUnitCandidate { unit: Equipment.EquipmentUnitDTO; source: UnitSource; placed: boolean }

/**
 * Units a stage plan may point at. The old editor only listed units physically issued to the project
 * (`current_project_id`), so equipment merely distributed to the project by reservations could not be placed
 * before issue. Here both groups are offered; units already on the plan are flagged.
 */
export function planUnitCandidates(
  reservations: Pick<Projects.ReservationDTO, "isReserve" | "resolvedUnitIds">[],
  units: Equipment.EquipmentUnitDTO[],
  projectId: string,
  elements: Pick<Plans.PlanElementDTO, "unitId">[],
): PlanUnitCandidate[] {
  const distributed = new Set(reservations.filter(item => !item.isReserve).flatMap(item => item.resolvedUnitIds));
  const reserve = new Set(reservations.filter(item => item.isReserve).flatMap(item => item.resolvedUnitIds));
  const placed = new Set(elements.flatMap(item => item.unitId ? [item.unitId] : []));
  return units
    .filter(unit => !unit.archivedAt && (unit.currentProjectId === projectId || distributed.has(unit.id) || reserve.has(unit.id)))
    .map(unit => ({ unit, source: unit.currentProjectId === projectId ? "on_project" as const : reserve.has(unit.id) ? "reserve" as const : "distributed" as const, placed: placed.has(unit.id) }))
    .sort((a, b) => a.unit.modelId.localeCompare(b.unit.modelId) || a.unit.assetTag.localeCompare(b.unit.assetTag, "ru", { numeric: true }));
}

export const unitCandidateLabel = (candidate: PlanUnitCandidate, withPlaced = true) =>
  `${candidate.unit.assetTag} · ${candidate.source === "on_project" ? "на проекте" : candidate.source === "reserve" ? "резерв проекта" : "забронирована"}${withPlaced && candidate.placed ? " · уже на схеме" : ""}`;

export function useProjectPlanUnits(projectId: string, elements: Pick<Plans.PlanElementDTO, "unitId">[]) {
  const reservations = useReservations(projectId);
  const units = useAllUnits();
  const candidates = useMemo(() => planUnitCandidates(reservations.data ?? [], units.data ?? [], projectId, elements), [reservations.data, units.data, projectId, elements]);
  return { candidates, loading: reservations.isLoading || units.isLoading };
}

/** Rotation after a quarter-step turn, normalised to (-180, 180]. */
export function rotatedBy(rotation: number, step: number): number {
  const next = ((rotation + step) % 360 + 360) % 360;
  return next > 180 ? next - 360 : next;
}
