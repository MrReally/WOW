import "./reservation-equipment-state.css";
import { useSession } from "../../app/session.ts";
import { Link } from "react-router-dom";
import type { Equipment, Projects } from "@sever/contracts";
import { Button } from "../../ui-kit/index.ts";
import { useOverlappingReservations, useProjects, useResolveReservation } from "./hooks.ts";
import { getReservationUnitAvailability, isUnitVisibleForProject } from "./reservationUnitAvailability.ts";

interface Props {
  project: Projects.ProjectDTO;
  reservation: Projects.ReservationDTO;
  model?: Equipment.EquipmentModelDTO;
  availability?: Projects.ReservationAvailabilityDTO;
  units?: Equipment.EquipmentUnitDTO[];
  assigned: number;
  issued: number;
  canAssign: boolean;
  onAssign: () => void;
  desktop?: boolean;
  editing: boolean;
}

export function soleAssignableUnit(
  units: Equipment.EquipmentUnitDTO[],
  reservation: Projects.ReservationDTO,
  project: Projects.ProjectDTO,
  overlapping: Projects.ReservationDTO[],
  projects: Projects.ProjectDTO[],
) {
  const candidates = units.filter(unit =>
    unit.modelId === reservation.modelId &&
    !(unit.status === "on_project" && unit.currentProjectId === project.id) &&
    isUnitVisibleForProject(unit, project) &&
    !getReservationUnitAvailability(unit, reservation, overlapping, projects).reason
  );
  return candidates.length === 1 ? candidates[0] : undefined;
}

export function ReservationEquipmentState({
  project, reservation, model, availability, units, assigned, issued, canAssign, onAssign, desktop, editing,
}: Props) {
  const { can } = useSession();
  const canOpenOperations = can("operations.view");
  const canCheckConflict = canAssign || can("warehouse.issue") || can("apex.view");
  const cancelled = project.status === "cancelled";
  const serial = model?.trackingMode === "serial";
  const inOperations = serial && model?.effectiveReservationAssignmentMode === "operations";
  const dated = !!reservation.startsAt && !!reservation.endsAt;
  const shortage = !cancelled && (availability?.shortage ?? 0) > 0;
  const lookForOne = editing && !cancelled && canAssign && dated && !inOperations && serial &&
    availability?.shortage === 0 && reservation.qty === 1 && assigned === 0 && issued === 0 && !!units &&
    // `assigned` leaves out units installed elsewhere. One press must not replace them unseen.
    reservation.resolvedUnitIds.length === 0;
  const needsOverlap = (shortage && canCheckConflict) || lookForOne;
  const overlap = useOverlappingReservations(needsOverlap ? reservation : null);
  const projects = useProjects(!!needsOverlap);
  const resolve = useResolveReservation();
  const active = overlap.data; // Active bookings only; the overlap endpoint excludes cancelled projects.
  const only = lookForOne && active && projects.data && !overlap.isError && !overlap.isFetching
    ? soleAssignableUnit(units!, reservation, project, active, projects.data)
    : undefined;
  const operationsHref = `${desktop ? "/backoffice-v2" : ""}/operations/projects/${project.id}`;
  const bookingsHref = (id: string) => desktop ? `/backoffice-v2/projects/${id}?tab=bookings` : `/projects/${id}?tab=reservations`;
  if (!shortage && !editing) return null;
  return <div className="stack reservation-equipment-state" style={{ gap: 6 }}>
    {shortage && <p className="card__subtitle" role="status" style={{ color: "var(--warn)" }}>Дефицит: {availability!.shortage} ед.</p>}
    {shortage && canCheckConflict && <details>
      <summary>Брони на пересекающиеся даты</summary>
      {overlap.isError || projects.isError ? <p>Не удалось получить список броней.</p> : !active || !projects.data ? <p>Загрузка…</p> :
        <ul>{active.map(line => {
          const other = projects.data.find(item => item.id === line.projectId);
          const format = (iso: string | null | undefined) => iso ? new Intl.DateTimeFormat("ru-RS", { timeZone: "Europe/Belgrade", dateStyle: "short", timeStyle: "short" }).format(new Date(iso)) : "—";
          return <li key={line.id}><Link to={bookingsHref(line.projectId)}>{other?.name ?? (line.projectId === project.id ? project.name : "Открыть проект")}</Link>
            {line.id === reservation.id ? " (эта бронь)" : ""} · {format(line.startsAt)}–{format(line.endsAt)} · {line.qty} ед.</li>;
        })}</ul>}
    </details>}
    {editing && !cancelled && canOpenOperations && serial && inOperations && <Link to={operationsHref}>Назначить номера в «Сборе»</Link>}
    {editing && resolve.isError && <p role="alert">Не удалось назначить номер. Проверьте бронь в списке единиц.</p>}
    {editing && !cancelled && serial && canAssign && !inOperations && dated && issued < reservation.qty &&
      <Button variant="secondary" disabled={resolve.isPending} onClick={() => only
        ? resolve.mutate({ id: reservation.id, unitIds: [only.id], expectedUnitIds: reservation.resolvedUnitIds })
        : onAssign()}>
        {resolve.isPending ? "Сохраняю…" : only ? `Назначить ${only.assetTag}` : assigned > 0 ? "Изменить номера" : "Распределить номера"}
      </Button>}
  </div>;
}
