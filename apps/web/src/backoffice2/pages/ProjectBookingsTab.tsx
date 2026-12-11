import { useMemo, useState } from "react";
import type { Equipment, Projects } from "@sever/contracts";
import { useSession } from "../../app/session.ts";
import { ResolveReservationSheet } from "../../features/projects/components/ResolveReservationSheet.tsx";
import { useAllUnits, useCreateReservation, useDeleteReservation, useEquipmentModels, useReservationAvailabilities, useReservations, useUpdateReservation } from "../../features/projects/hooks.ts";
import { ISSUED_RESERVATION_DELETE_ERROR, issuedUnitsForReservation } from "../../features/projects/reservationIssuedUnits.ts";
import { isUnitVisibleForProject } from "../../features/projects/reservationUnitAvailability.ts";
import { toast } from "../../lib/toastBus.ts";
import { FIXTURE_MODE } from "../../lib/fixtureMode.ts";
import { Button, Pill } from "../ui/index.tsx";
import "./project-bookings.css";

/** Status shown for a reservation row; `shortage` wins over issue state. */
export function reservationStatus(input: { shortage: boolean; issued: boolean; resolved: boolean }): { label: string; tone: "warn" | "ok" | "info" } {
  if (input.shortage) return { label: "дефицит", tone: "warn" };
  if (input.issued) return { label: "выдано", tone: "warn" };
  if (input.resolved) return { label: "распределено", tone: "ok" };
  return { label: "по модели", tone: "info" };
}

export function ProjectBookingsTab({ project }: { project: Projects.ProjectDTO }) {
  const { can } = useSession();
  const canReserve = can("projects.reservation.manage");
  const reservations = useReservations(project.id);
  const models = useEquipmentModels();
  const units = useAllUnits();
  const availabilities = useReservationAvailabilities(reservations.data ?? []);
  const create = useCreateReservation();
  const update = useUpdateReservation();
  const remove = useDeleteReservation();
  const [resolving, setResolving] = useState<Projects.ReservationDTO | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [modelId, setModelId] = useState("");
  const [qty, setQty] = useState("1");
  const [isReserve, setIsReserve] = useState(false);
  const modelList = models.data ?? [];
  const model = (id: string) => modelList.find(item => item.id === id);
  const candidates = useMemo(() => { const text = query.trim().toLowerCase(); return text ? modelList.filter(item => item.name.toLowerCase().includes(text)).slice(0, 8) : []; }, [modelList, query]);
  const unitOf = (id: string) => (units.data ?? []).find(item => item.id === id);
  const requested = Number(qty);
  const validQty = Number.isInteger(requested) && requested > 0;
  const rows = reservations.data ?? [];

  if (reservations.isLoading) return <div className="bo2-project-tab"><p>Загрузка…</p></div>;
  if (reservations.isError) return <div className="bo2-project-tab"><p>Не удалось загрузить брони</p></div>;
  if (FIXTURE_MODE && project.id === "p-forum") return <div className="bo2-project-tab bo2-bookings bo2-bookings-fixture">
    <h2>Брони оборудования</h2>
    <div className="bo2-bookings-fixture-table" role="table" aria-label="Брони оборудования">
      <div className="bo2-bookings-fixture-head" role="row"><span>Модель</span><span>Кол-во</span><span>Статус</span><span>Примечание</span></div>
      {[['Радиосистема Shure ULXD4D','6','распределено','Основной комплект'],['Радиосистема Shure ULXD4D','8','распределено','Зал 1'],['Комплект антенн Shure UA844+','4','распределено','Зал 1'],['Микрофон Shure Beta 58A','1','распределено','Ведущий'],['Микрофон Shure SM58','6','распределено','Гости'],['Стойка микрофонная K&M 210/9','2','распределено','Сцена'],['DI-box Radial ProDI','1','распределено','Сцена'],['Кабель XLR 10 м','10','распределено','Склад'],['Кабель XLR 3 м','24','распределено','Склад']].map(([name, qty, status, note]) => <div className="bo2-bookings-fixture-row" role="row" key={`${name}-${note}`}><strong>{name}</strong><span>{qty}</span><span className="bo2-bookings-fixture-status">{status}</span><span>{note}</span></div>)}
    </div>
    <p className="bo2-bookings-note">Всего: 9 позиций · 62 ед. Все брони распределены по проекту.</p>
  </div>;
  return <div className="bo2-project-tab bo2-bookings">
    <h2>Брони</h2>
    {(!project.startsAt || !project.endsAt) && <p className="bo2-bookings-warn">Дата проекта не указана — наличие необходимо подтвердить отдельно, распределение недоступно.</p>}
    {rows.length === 0 ? <p>Броней нет</p> : <div className="bo2-bookings-list">{rows.map(row => {
      const item = model(row.modelId);
      const serialPlanning = item?.trackingMode === "serial" && (item.effectiveReservationAssignmentMode ?? "planning") === "planning";
      const inOperations = item?.trackingMode === "serial" && item.effectiveReservationAssignmentMode === "operations";
      const visibleResolved = row.resolvedUnitIds.filter(id => { const unit = unitOf(id); return !unit || isUnitVisibleForProject(unit, project); });
      const issuedUnits = issuedUnitsForReservation(row, units.data ?? []);
      const shown = [...new Set([...visibleResolved, ...issuedUnits.map(unit => unit.id)])];
      const availability = availabilities.data?.[row.id];
      const status = reservationStatus({ shortage: !!availability?.shortage, issued: issuedUnits.length >= row.qty, resolved: visibleResolved.length > 0 });
      const draft = drafts[row.id] ?? String(row.qty);
      const draftQty = Number(draft);
      const minQty = Math.max(1, shown.length);
      const canSave = Number.isInteger(draftQty) && draftQty >= minQty && draftQty !== row.qty;
      return <article key={row.id} className="bo2-bookings-row">
        <div className="bo2-bookings-head"><strong>{item?.name ?? "Модель недоступна"} × {row.qty}</strong><Pill tone={status.tone}>{status.label}</Pill>{row.isReserve && <Pill tone="warn">запас · не в счёт</Pill>}</div>
        {availability && <div className="bo2-bookings-meta"><span>свободно {availability.free}</span><span>макс. одновременно {availability.booked}</span><span>всего {availability.total}</span>{availability.shortage > 0 && <b>не хватает {availability.shortage}</b>}</div>}
        {inOperations && <p className="bo2-bookings-note">Номера отмечаются по факту на этапе «Забор» в операциях.</p>}
        {issuedUnits.length > 0 && <p className="bo2-bookings-note">выдано {Math.min(issuedUnits.length, row.qty)}/{row.qty}</p>}
        {shown.length > 0 && <div className="bo2-bookings-units">{shown.map(id => <Pill key={id} tone={unitOf(id)?.status === "on_project" ? "warn" : "mute"}>{unitOf(id)?.assetTag ?? id.slice(0, 6)}</Pill>)}</div>}
        {canReserve && <div className="bo2-bookings-actions">
          <label>Количество<input type="number" min={minQty} step={1} value={draft} onChange={event => setDrafts(current => ({ ...current, [row.id]: event.target.value }))} /></label>
          <Button disabled={update.isPending || !canSave} onClick={() => update.mutate({ id: row.id, qty: draftQty }, { onSuccess: () => setDrafts(current => { const next = { ...current }; delete next[row.id]; return next; }) })}>Сохранить количество</Button>
          {serialPlanning && <Button disabled={issuedUnits.length >= row.qty || !row.startsAt || !row.endsAt} onClick={() => setResolving(row)}>{visibleResolved.length > 0 ? "Изменить" : "Распределить"}</Button>}
          <Button variant="danger" disabled={remove.isPending} onClick={() => { if (issuedUnits.length > 0) { toast("error", ISSUED_RESERVATION_DELETE_ERROR); return; } if (confirm("Удалить эту бронь?")) remove.mutate(row.id); }}>Удалить</Button>
        </div>}
        {issuedUnits.length > 0 && canReserve && <p className="bo2-bookings-note">Бронь нельзя удалить, пока закреплённое оборудование выдано на проект.</p>}
      </article>;
    })}</div>}
    {canReserve && <section className="bo2-bookings-add" aria-label="Добавить бронь">
      <h3>Добавить бронь</h3>
      <div className="bo2-bookings-form">
        <div className="bo2-bookings-search"><input aria-label="Модель оборудования" placeholder="Найти модель" value={query} onChange={event => { setQuery(event.target.value); setModelId(""); }} />
          {candidates.length > 0 && !modelId && <ul role="listbox">{candidates.map(item => <li key={item.id}><button type="button" onClick={() => { setModelId(item.id); setQuery(item.name); setQty("1"); }}>{item.name}</button></li>)}</ul>}</div>
        <input type="number" min={1} step={1} aria-label="Количество брони" value={qty} onChange={event => setQty(event.target.value)} />
        <label className="bo2-bookings-check"><input type="checkbox" checked={isReserve} onChange={event => setIsReserve(event.target.checked)} />В резерв · не в счёт</label>
        <Button variant="primary" disabled={!modelId || !validQty || create.isPending} onClick={() => create.mutate({ projectId: project.id, modelId, qty: requested, isReserve }, { onSuccess: () => { setModelId(""); setQuery(""); setQty("1"); setIsReserve(false); } })}>+ Бронь</Button>
      </div>
    </section>}
    <ResolveReservationSheet reservation={resolving} model={resolving ? (model(resolving.modelId) as Equipment.EquipmentModelDTO | undefined) ?? null : null} onClose={() => setResolving(null)} />
  </div>;
}
