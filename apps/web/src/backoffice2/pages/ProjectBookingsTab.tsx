import { useMemo, useState } from "react";
import type { Equipment, Projects } from "@sever/contracts";
import { useSession } from "../../app/session.ts";
import { ReservationEquipmentState } from "../../features/projects/ReservationEquipmentState.tsx";
import { ResolveReservationSheet } from "../../features/projects/components/ResolveReservationSheet.tsx";
import { useAllUnits, useCreateReservation, useDeleteReservation, useEquipmentModels, useReservationAvailabilities, useReservations, useUpdateReservation } from "../../features/projects/hooks.ts";
import { issuedUnitsForReservation } from "../../features/projects/reservationIssuedUnits.ts";
import { isUnitVisibleForProject } from "../../features/projects/reservationUnitAvailability.ts";
import { FIXTURE_MODE } from "../../lib/fixtureMode.ts";
import { Button, Pill } from "../ui/index.tsx";
import "./project-bookings.css";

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

  const groups = new Map<string, Projects.ReservationDTO[]>();
  for (const row of [...rows].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))) {
    const group = groups.get(row.modelId);
    if (group) group.push(row);
    else groups.set(row.modelId, [row]);
  }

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
    {rows.length === 0 ? <p>Броней нет</p> : <div className="bo2-bookings-list">{Array.from(groups, ([id, group]) => {
      const item = model(id);
      const name = item?.name ?? "Модель недоступна";
      return <article key={id} className="bo2-bookings-row">
        <strong>{name}</strong>
        {group.map((row, index) => {
          const visibleResolved = row.resolvedUnitIds.filter(id => { const unit = unitOf(id); return !unit || isUnitVisibleForProject(unit, project); });
          const issuedUnits = issuedUnitsForReservation(row, units.data ?? []);
          const shown = [...new Set([...visibleResolved, ...issuedUnits.map(unit => unit.id)])];
          const availability = availabilities.data?.[row.id];
          const draft = drafts[row.id] ?? String(row.qty);
          const draftQty = Number(draft);
          const minQty = Math.max(1, shown.length);
          const valid = Number.isSafeInteger(draftQty) && draftQty >= minQty;
          const increasing = draftQty > row.qty && !!row.startsAt && !!row.endsAt;
          const available = availability?.guaranteedFree ?? availability?.free;
          const unavailable = increasing && (!availability || availabilities.isError || draftQty - row.qty > (available ?? 0));
          const pending = update.isPending || remove.isPending;
          const kind = row.isReserve ? "Резерв" : "В счёт";
          const label = name + " · " + kind + " · строка " + (index + 1);
          const save = () => {
            if (!valid || unavailable || draftQty === row.qty || pending) return;
            update.mutate({ id: row.id, qty: draftQty }, {
              onSuccess: () => setDrafts(current => {
                const next = { ...current };
                delete next[row.id];
                return next;
              }),
            });
          };
          return <div key={row.id} className="bo2-booking-line">
            <div className="bo2-bookings-head">
              {canReserve ? <input aria-label={"Количество · " + label} type="number" min={minQty} step={1}
                value={draft} disabled={pending} aria-invalid={!valid || unavailable}
                onChange={event => {
                  const value = event.currentTarget.value;
                  setDrafts(current => ({ ...current, [row.id]: value }));
                }}
                onKeyDown={event => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    save();
                  }
                }} /> : <b>{row.qty} шт.</b>}
              <Pill tone={row.isReserve ? "warn" : "mute"}>{kind}</Pill>
              {canReserve && draftQty !== row.qty && <Button disabled={pending || unavailable || !valid} onClick={save}>Сохранить</Button>}
              {canReserve && <Button variant="danger" disabled={pending} onClick={() => {
                if (confirm("Удалить бронь?\n" + label + " · " + row.qty + " шт.")) remove.mutate(row.id);
              }}>Удалить</Button>}
            </div>
            {canReserve && !valid && <span role="alert" className="bo2-bookings-warn">Введите целое число от {minQty}</span>}
            {canReserve && valid && unavailable && <span role="alert" className="bo2-bookings-warn">
              {availabilities.isError ? "Не удалось проверить наличие" : availability ? `Можно добавить ещё: ${available ?? "—"}. Сейчас свободно ${availability.availableNow ?? "—"}; на период ${availability.plannedAvailable ?? availability.free}; после запроса ${Math.max(0, (available ?? 0) - Math.max(0, draftQty - row.qty))}${availability.reason ? ` · ${availability.reason}` : ""}` : "Проверяем наличие…"}
            </span>}
            <ReservationEquipmentState project={project} reservation={row} model={item} availability={availability} units={units.data}
              assigned={shown.length} issued={issuedUnits.length} canAssign={canReserve} onAssign={() => setResolving(row)} editing={canReserve} desktop />
            {visibleResolved.length > 0 && <div className="bo2-bookings-units">{visibleResolved.map(id => <Pill key={id} tone="mute">{unitOf(id)?.assetTag ?? id.slice(0, 6)}</Pill>)}</div>}
          </div>;
        })}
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
