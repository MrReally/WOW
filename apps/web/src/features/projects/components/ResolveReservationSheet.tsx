import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { Equipment, Projects } from "@sever/contracts";
import { Sheet, Button, Chip, Loading, Field, Input } from "../../../ui-kit/index.ts";
import { useEquipmentStorageZones, useEquipmentTypes, useInStockUnits, useOverlappingReservations, useProjects, useResolveReservation } from "../hooks.ts";
import { getReservationUnitAvailability, isUnitVisibleForProject } from "../reservationUnitAvailability.ts";
import { equipmentUnitMatches } from "../../../lib/search.ts";

interface Props {
  reservation: Projects.ReservationDTO | null;
  model: Equipment.EquipmentModelDTO | null;
  /** What was really assigned when the choice began, if `reservation` carries an unsaved choice instead. */
  assignedUnitIds?: string[];
  onClose: () => void;
}

// Warehouse prep: turn a model-level reservation (qty) into concrete units.
export function ResolveReservationSheet({ reservation, model, assignedUnitIds, onClose }: Props) {
  const modelName = model?.name ?? "Оборудование";
  const navigate = useNavigate();
  const units = useInStockUnits(reservation?.modelId ?? "");
  const types = useEquipmentTypes();
  const zones = useEquipmentStorageZones();
  const overlapping = useOverlappingReservations(reservation);
  const projects = useProjects();
  const resolve = useResolveReservation();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");

  // Pre-select the units already on this reservation when (re)opening it.
  useEffect(() => {
    setSelected(new Set(reservation?.resolvedUnitIds ?? []));
  }, [reservation?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!reservation) return null;

  if (!reservation.startsAt || !reservation.endsAt) {
    return (
      <Sheet open onClose={onClose} title={`Распределить · ${modelName}`}>
        <p className="card__subtitle">Дата проекта не указана. Сначала добавьте даты и отдельно подтвердите наличие оборудования.</p>
        <Button block onClick={onClose}>Закрыть</Button>
      </Sheet>
    );
  }

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const close = () => {
    setSelected(new Set());
    setSearch("");
    onClose();
  };

  const q = search.trim().toLowerCase();
  const project = (projects.data ?? []).find((item) => item.id === reservation.projectId);
  const allUnits = units.data ?? [];
  const assigned = assignedUnitIds ?? reservation.resolvedUnitIds;
  // Only a press takes a unit off. What is assigned or chosen stays in the choice, and in sight, whatever the lists say now.
  const kept = new Set([...assigned, ...selected]);
  const visibleUnits = allUnits.filter((unit) => kept.has(unit.id) || isUnitVisibleForProject(unit, project));
  const list = visibleUnits.filter((unit) => equipmentUnitMatches(unit, q, { models: model ? [model] : [], types: types.data ?? [], units: visibleUnits, zones: zones.data ?? [] }));
  const ready = !!units.data && !!projects.data;
  const unlisted = ready ? [...kept].filter((unitId) => !allUnits.some((unit) => unit.id === unitId)) : [];
  const availabilityOf = (unit: Equipment.EquipmentUnitDTO) => {
    const availability = getReservationUnitAvailability(unit, reservation, overlapping.data ?? [], projects.data ?? []);
    return isUnitVisibleForProject(unit, project) ? availability : { ...availability, reason: availability.reason ?? "Инсталлирована на другой площадке" };
  };
  // The server may refuse these. Saving without them would take them off unasked, so a person has to.
  const blocked = ready ? [
    ...unlisted.filter((unitId) => selected.has(unitId)).map((unitId) => `единица ${unitId.slice(0, 6)} (нет в списке склада)`),
    ...allUnits.flatMap((unit) => {
      const reason = selected.has(unit.id) ? availabilityOf(unit).reason : null;
      return reason ? [`${unit.assetTag} (${reason})`] : [];
    }),
  ] : [];
  const clearing = selected.size === 0 && assigned.length > 0;

  return (
    <Sheet open={!!reservation} onClose={close} title={`Распределить · ${modelName}`}>
      <p className="card__subtitle" style={{ marginBottom: 12 }}>
        Нужно {reservation.qty} ед. Выбери конкретные единицы. Выбрано {selected.size}.
      </p>
      <Field label="Поиск">
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Модель, производитель, тип, номер, серийник, зона, разъём" />
      </Field>
      {units.isLoading || overlapping.isLoading || projects.isLoading ? (
        <Loading />
      ) : list.length === 0 && unlisted.length === 0 ? (
        <p className="card__subtitle">Нет свободных единиц этой модели на складе.</p>
      ) : (
        <div className="stack">
          {unlisted.map((unitId) => (
            <div key={unitId} className="card card--tappable" style={{ padding: 12, borderColor: selected.has(unitId) ? "var(--accent)" : undefined }} onClick={() => toggle(unitId)}>
              <div className="row row--between">
                <div style={{ minWidth: 0 }}>
                  <p className="card__title">Единица {unitId.slice(0, 6)}</p>
                  <p className="card__subtitle" style={{ color: "var(--warn)" }}>Нет в списке склада: в архиве или удалена</p>
                </div>
                {selected.has(unitId) && <Chip label="ВЫБРАНО · НЕДОСТУПНО" tone="warn" />}
              </div>
            </div>
          ))}
          {list.map((u) => {
            const availability = availabilityOf(u);
            const { reason, currentlyAway } = availability;
            return (
            <div
              key={u.id}
              className="card card--tappable"
              style={{ padding: 12, borderColor: selected.has(u.id) ? "var(--accent)" : undefined }}
              onClick={() => (!reason || kept.has(u.id)) && toggle(u.id)}
            >
              <div className="row row--between">
                <div style={{ minWidth: 0 }}>
                  <p className="card__title">{u.assetTag}</p>
                  {u.serial && <p className="card__subtitle">S/N {u.serial}</p>}
                  {reason && <p className="card__subtitle" style={{ color: "var(--warn)" }}>{reason}</p>}
                  {!reason && currentlyAway && <p className="card__subtitle">Сейчас на «{availability.currentProjectName ?? "другом проекте"}», свободно к мероприятию</p>}
                </div>
                <div className="row">
                  <button
                    className="icon-btn"
                    aria-label="Открыть карточку единицы"
                    title="Открыть"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigate(`/warehouse/units/${u.id}`, {
                        state: {
                          backTo: window.location.pathname,
                          reopenReservationId: reservation.id,
                          selectedUnitIds: [...selected],
                          assignedUnitIds: assigned,
                        },
                      });
                    }}
                  >
                    ↗
                  </button>
                  {reason ? <Chip label={selected.has(u.id) ? "ВЫБРАНО · НЕДОСТУПНО" : "НЕДОСТУПНО"} tone="warn" /> : selected.has(u.id) ? <Chip label="ВЫБРАНО" tone="accent" /> : u.status === "installed" ? <Chip label="ИНСТАЛЛИРОВАНО" tone="info" /> : <Chip label={currentlyAway ? "СВОБОДНО К ДАТЕ" : "СВОБОДНО"} tone="ok" />}
                </div>
              </div>
            </div>
          )})}
        </div>
      )}
      <div style={{ marginTop: 14 }}>
        {selected.size > reservation.qty && <p role="alert" className="card__subtitle" style={{ color: "var(--warn)", marginBottom: 8 }}>Выбрано больше единиц, чем в брони: снимите лишние.</p>}
        {blocked.length > 0 && <p role="alert" className="card__subtitle" style={{ color: "var(--warn)", marginBottom: 8 }}>Выбраны, но сейчас недоступны: {blocked.join(", ")}. Сами они не снимаются. Чтобы сохранить, снимите их нажатием.</p>}
        <Button block disabled={!ready || (selected.size === 0 && !clearing) || selected.size > reservation.qty || blocked.length > 0 || resolve.isPending} onClick={() => resolve.mutate({ id: reservation.id, unitIds: [...selected], expectedUnitIds: assigned }, { onSuccess: close })}>
          {resolve.isPending ? "Сохраняю…" : ready && clearing ? "Снять распределение" : `Распределить ${selected.size} / ${reservation.qty}`}
        </Button>
      </div>
    </Sheet>
  );
}
