import type { Equipment, Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import type { TimelineBooking } from "./ResourceTimeline.tsx";

export function ResourceDetails({ model, availability, from, to, selectedBooking, onCloseBooking }: { model: Equipment.EquipmentModelDTO; availability?: Projects.AvailabilityModelSelectionDTO; from: string; to: string; selectedBooking?: TimelineBooking; onCloseBooking: () => void }) {
  const { t, dateRange, dateTime } = useI18n();
  const entries = availability ? [
    ...availability.breakdown.bookings.map(row => ({ row, kind: "bo2.booking" as const })),
    ...availability.breakdown.tentative.map(row => ({ row, kind: "bo2.tentativeBooking" as const })),
    ...availability.breakdown.reserves.map(row => ({ row, kind: "bo2.reserveBooking" as const })),
  ] : [];
  return <aside className="bo2-resource-details">
    {selectedBooking && <section className="bo2-booking-details"><button type="button" aria-label={t("bo2.closeBooking")} onClick={onCloseBooking}>×</button><h3>{t("bo2.selectedBooking")}</h3><strong>{selectedBooking.row.projectId && selectedBooking.row.projectName ? selectedBooking.row.projectName : t(({ booking: "bo2.booking", tentative: "bo2.tentativeBooking", reserve: "bo2.reserveBooking" } as const)[selectedBooking.kind])}</strong><p>{selectedBooking.row.qty} · {dateTime(selectedBooking.row.startsAt)} – {dateTime(selectedBooking.row.endsAt)}</p></section>}
    <h2>{[model.manufacturer, model.name].filter(Boolean).join(" ")}</h2><p>{dateRange(from, to)}</p>
    {!availability ? <p>{t("bo2.loading")}…</p> : <>
      <p className="bo2-resource-promise">{availability.promisable === null ? t("bo2.noData") : <><strong>{availability.promisable}</strong> {t("bo2.available")}</>}</p>
      {availability.breakdown.reason && <p className="card__subtitle" role="status">{availability.breakdown.reason}</p>}
      <h3>{t("bo2.breakdown")}</h3>
      <dl><dt>{t("bo2.total")}</dt><dd>{availability.breakdown.catalog}</dd><dt>{t("bo2.repair")}</dt><dd>{availability.breakdown.repair ?? "—"}</dd>
        {availability.breakdown.availableNow !== undefined && <><dt>Свободно сейчас</dt><dd>{availability.breakdown.availableNow}</dd></>}
        {availability.breakdown.plannedAvailable !== undefined && <><dt>Планово на период</dt><dd>{availability.breakdown.plannedAvailable}</dd></>}
        {availability.breakdown.availableBeforeRequest !== null && <><dt>До этого запроса</dt><dd>{availability.breakdown.availableBeforeRequest}</dd></>}
        {availability.breakdown.availableAfterRequest !== null && <><dt>После запроса</dt><dd>{availability.breakdown.availableAfterRequest}</dd></>}
        {availability.breakdown.onProjects !== undefined && <><dt>{t("bo2.onProjects")}</dt><dd>{availability.breakdown.onProjects}</dd></>}
        {availability.breakdown.reservedUnits !== undefined && <><dt>{t("bo2.reservedUnits")}</dt><dd>{availability.breakdown.reservedUnits}</dd></>}
      </dl>
      {entries.length > 0 && <><h3>{t("bo2.bookings")}</h3><ul>{entries.map(({ row, kind }, index) => <li key={`${kind}-${index}`}><strong>{row.projectId && row.projectName ? row.projectName : t(kind)}</strong><span>{row.qty} · {dateTime(row.startsAt)} – {dateTime(row.endsAt)}</span></li>)}</ul></>}
    </>}
  </aside>;
}
