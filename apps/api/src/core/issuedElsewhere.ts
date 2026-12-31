import type { Equipment, Projects } from "@sever/contracts";

export interface IssuedElsewhere { reservationId: string; modelId: string; assetTag: string; holder: Projects.ProjectDTO | null }

/**
 * Units booked for a project that are now on another one over the same dates. Issuing does not look at bookings, so this
 * happens without a refusal. The rule is the one for saving the units of a booking: a holder without dates is a conflict.
 */
export async function issuedElsewhere(
  projectId: string,
  reservations: Projects.ReservationDTO[],
  equipment: Pick<Equipment.EquipmentService, "getUnit">,
  projects: Pick<Projects.ProjectsService, "getProject">,
): Promise<IssuedElsewhere[]> {
  const found: IssuedElsewhere[] = [];
  for (const { id: reservationId, modelId, resolvedUnitIds, startsAt, endsAt } of reservations) {
    if (!startsAt || !endsAt) continue;
    for (const unitId of resolvedUnitIds) {
      const unit = await equipment.getUnit(unitId);
      if (unit?.status !== "on_project" || !unit.currentProjectId || unit.currentProjectId === projectId) continue;
      const holder = await projects.getProject(unit.currentProjectId);
      const apart = !!holder?.startsAt && !!holder.endsAt
        && (Date.parse(holder.startsAt) >= Date.parse(endsAt) || Date.parse(holder.endsAt) <= Date.parse(startsAt));
      if (!apart) found.push({ reservationId, modelId, assetTag: unit.assetTag, holder });
    }
  }
  return found;
}
