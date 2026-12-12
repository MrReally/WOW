import type { Equipment, Projects } from "@sever/contracts";

export const ISSUED_RESERVATION_DELETE_ERROR =
  "Бронь нельзя удалить, если у закреплённого оборудования есть отметки на этапах.";

export function issuedUnitsForReservation(
  reservation: Pick<Projects.ReservationDTO, "projectId" | "resolvedUnitIds">,
  units: Equipment.EquipmentUnitDTO[],
): Equipment.EquipmentUnitDTO[] {
  const assignedUnitIds = new Set(reservation.resolvedUnitIds);
  return units.filter((unit) =>
    assignedUnitIds.has(unit.id)
    && unit.status === "on_project"
    && unit.currentProjectId === reservation.projectId
  );
}
