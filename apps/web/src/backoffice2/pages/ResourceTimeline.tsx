import type { Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";

type Entry = { kind: "booking" | "tentative" | "reserve"; row: Projects.AvailabilityBookingDTO };
export function ResourceTimeline({ model, from, to, names }: { model: Projects.AvailabilityModelSelectionDTO; from: string; to: string; names: Map<string, string> }) {
  const { t, dateTime } = useI18n();
  const start = Date.parse(from), end = Date.parse(to), span = end - start;
  const entries: Entry[] = [
    ...model.breakdown.bookings.map(row => ({ kind: "booking" as const, row })),
    ...model.breakdown.tentative.map(row => ({ kind: "tentative" as const, row })),
    ...model.breakdown.reserves.map(row => ({ kind: "reserve" as const, row })),
  ].filter(({ row }) => Date.parse(row.startsAt) < end && Date.parse(row.endsAt) > start);
  if (!entries.length || !Number.isFinite(span) || span <= 0) return null;
  const title = (entry: Entry) => {
    const name = entry.row.projectId ? names.get(entry.row.projectId) : undefined;
    const category = t(({ booking: "bo2.booking", tentative: "bo2.tentativeBooking", reserve: "bo2.reserveBooking" } as const)[entry.kind]);
    return `${name ?? category} · ${entry.row.qty} · ${dateTime(entry.row.startsAt)} – ${dateTime(entry.row.endsAt)}`;
  };
  return <div className="bo2-timeline" aria-label={t("bo2.bookings")} style={{ height: `${entries.length * 28 + 8}px` }}>
    {entries.map((entry, index) => {
      const left = Math.max(0, (Date.parse(entry.row.startsAt) - start) / span * 100);
      const right = Math.min(100, (Date.parse(entry.row.endsAt) - start) / span * 100);
      return <div className={`bo2-timeline-bar is-${entry.kind}`} key={`${entry.kind}-${index}`} title={title(entry)} style={{ left: `${left}%`, width: `${Math.max(right - left, 0.5)}%`, top: `${4 + index * 28}px` }}><span>{title(entry)}</span></div>;
    })}
  </div>;
}
