import "./reservation-equipment-state.css";
import { useSession } from "../../app/session.ts";
import { useOperationUnitMarks } from "../operations/hooks.ts";
import { Link } from "react-router-dom";
import type { Equipment, Projects } from "@sever/contracts";
import { Button } from "../../ui-kit/index.ts";
import { useOverlappingReservations, useProjectEquipmentJournal, useProjects, useResolveReservation } from "./hooks.ts";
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
  project, reservation, model, availability, units, assigned, issued, canAssign, onAssign, desktop,
}: Props) {
  const { can } = useSession();
  const canOpenOperations = can("operations.view");
  const canCheckConflict = canAssign || can("warehouse.issue") || can("apex.view");
  const cancelled = project.status === "cancelled";
  const serial = model?.trackingMode === "serial";
  const inOperations = serial && model?.effectiveReservationAssignmentMode === "operations";
  const dated = !!reservation.startsAt && !!reservation.endsAt;
  const shortage = !cancelled && (availability?.shortage ?? 0) > 0;
  const lookForOne = !cancelled && canAssign && dated && !inOperations && serial &&
    availability?.shortage === 0 && reservation.qty === 1 && assigned === 0 && issued === 0 && !!units;
  const needsOverlap = (shortage && canCheckConflict) || lookForOne;
  const overlap = useOverlappingReservations(needsOverlap ? reservation : null);
  const projects = useProjects(!!needsOverlap);
  const marks = useOperationUnitMarks(!cancelled && serial && canOpenOperations ? project.id : null);
  const journal = useProjectEquipmentJournal(project.id, !cancelled && !!model && !serial && canOpenOperations);
  const picked = new Set(marks.data?.filter(mark => mark.stage === "pickup" && mark.status === "picked").map(mark => mark.unitId));
  const pickedCount = new Set(reservation.resolvedUnitIds.filter(id => picked.has(id))).size;
  const quantityOut = Math.max(0, (journal.data ?? []).filter(entry => entry.modelId === reservation.modelId && !entry.unitId).reduce((sum, entry) =>
    sum + (entry.action === "issued" ? entry.qty ?? 0 : entry.action === "returned" || entry.action === "return_incomplete" ? -(entry.qty ?? 0) : 0), 0));
  const resolve = useResolveReservation();
  const active = overlap.data; // Active bookings only; the overlap endpoint excludes cancelled projects.
  const only = lookForOne && active && projects.data && !overlap.isError && !overlap.isFetching
    ? soleAssignableUnit(units!, reservation, project, active, projects.data)
    : undefined;
  const operationsHref = `${desktop ? "/backoffice-v2" : ""}/operations/projects/${project.id}`;
  const bookingsHref = (id: string) => desktop ? `/backoffice-v2/projects/${id}?tab=bookings` : `/projects/${id}?tab=reservations`;
  return <div className="stack reservation-equipment-state" style={{ gap: 6 }}>
    <dl className="reservation-equipment-facts">
      <div><dt>Доступность на даты</dt><dd>{cancelled
        ? "Отменённый проект не учитывается"
        : !dated ? "Даты не указаны"
        : !availability ? "Не подтверждена"
        : shortage ? `Дефицит: ${availability.shortage} · брони до ${availability.booked} из ${availability.total}`
        : `Без дефицита · для новых броней: ${availability.free}`}</dd></div>
      <div><dt>Назначено номеров</dt><dd>{!model ? "Нет данных" : !serial ? "Учёт по количеству" : !units ? "Нет данных" : `${Math.min(assigned, reservation.qty)} / ${reservation.qty}`}</dd></div>
      <div><dt>Выдано</dt><dd>{cancelled ? "—" : serial && marks.data ? `${Math.min(pickedCount, reservation.qty)} / ${reservation.qty} по отметкам забора` : !serial && journal.data ? `${quantityOut} сейчас на проекте по модели` : canOpenOperations ? <Link to={operationsHref}>Смотреть в операциях</Link> : "Нет данных"}</dd></div>
    </dl>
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
    {!cancelled && canOpenOperations && serial && (inOperations || issued > 0) && <Link to={operationsHref}>{inOperations ? "Назначить номера в «Сборе»" : "Открыть выдачу в операциях"}</Link>}
    {resolve.isError && <p role="alert">Не удалось назначить номер. Проверьте бронь в списке единиц.</p>}
    {!cancelled && serial && canAssign && !inOperations && dated && issued < reservation.qty &&
      <Button variant="secondary" disabled={resolve.isPending} onClick={() => only
        ? resolve.mutate({ id: reservation.id, unitIds: [only.id] })
        : onAssign()}>
        {resolve.isPending ? "Сохраняю…" : only ? `Назначить ${only.assetTag}` : assigned > 0 ? "Изменить номера" : "Распределить номера"}
      </Button>}
  </div>;
}
