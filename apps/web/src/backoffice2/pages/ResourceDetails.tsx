import type { Equipment, Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";

export function ResourceDetails({ model, availability, from, to }: { model: Equipment.EquipmentModelDTO; availability?: Projects.AvailabilityModelSelectionDTO; from: string; to: string }) {
  const { t, dateRange, dateTime } = useI18n();
  const entries = availability ? [
    ...availability.breakdown.bookings.map(row => ({ row, kind: "bo2.booking" as const })),
    ...availability.breakdown.tentative.map(row => ({ row, kind: "bo2.tentativeBooking" as const })),
    ...availability.breakdown.reserves.map(row => ({ row, kind: "bo2.reserveBooking" as const })),
  ] : [];
  return <aside className="bo2-resource-details"><h2>{[model.manufacturer, model.name].filter(Boolean).join(" ")}</h2><p>{dateRange(from, to)}</p>
    {!availability ? <p>{t("bo2.loading")}…</p> : <><p className="bo2-resource-promise">{availability.promisable === null ? t("bo2.noData") : <><strong>{availability.promisable}</strong> {t("bo2.available")}</>}</p><h3>{t("bo2.breakdown")}</h3><dl><dt>{t("bo2.total")}</dt><dd>{availability.breakdown.catalog}</dd><dt>{t("bo2.repair")}</dt><dd>{availability.breakdown.repair ?? "—"}</dd></dl>{entries.length > 0 && <><h3>{t("bo2.bookings")}</h3><ul>{entries.map(({ row, kind }, index) => <li key={`${kind}-${index}`}><strong>{row.projectId && row.projectName ? row.projectName : t(kind)}</strong><span>{row.qty} · {dateTime(row.startsAt)} – {dateTime(row.endsAt)}</span></li>)}</ul></>}</>}
  </aside>;
}
