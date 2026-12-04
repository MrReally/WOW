import type { Projects } from "@sever/contracts";
import { useRef, useState } from "react";
import { useI18n } from "../../app/i18n.tsx";
import { isoFromLocal, toLocalInput } from "../../lib/datetime.ts";

export type TimelineBooking = { kind: "booking" | "tentative" | "reserve"; row: Projects.AvailabilityBookingDTO };
export function ResourceTimeline({ model, from, to, onRangeChange, onBookingSelect }: { model: Projects.AvailabilityModelSelectionDTO; from: string; to: string; onRangeChange: (from: string, to: string) => void; onBookingSelect: (entry: TimelineBooking) => void }) {
  const { t, dateTime } = useI18n();
  const start = Date.parse(from), end = Date.parse(to), span = end - start;
  const anchor = useRef<number | null>(null);
  const [selection, setSelection] = useState<[number, number] | null>(null);
  const [ambiguous, setAmbiguous] = useState(false);
  const fraction = (clientX: number, element: HTMLElement) => { const bounds = element.getBoundingClientRect(); return Math.max(0, Math.min(1, (clientX - bounds.left) / bounds.width)); };
  const entries: TimelineBooking[] = [
    ...model.breakdown.bookings.map(row => ({ kind: "booking" as const, row })),
    ...model.breakdown.tentative.map(row => ({ kind: "tentative" as const, row })),
    ...model.breakdown.reserves.map(row => ({ kind: "reserve" as const, row })),
  ].filter(({ row }) => Date.parse(row.startsAt) < end && Date.parse(row.endsAt) > start);
  if (!Number.isFinite(span) || span <= 0) return null;
  const title = (entry: TimelineBooking) => {
    const name = entry.row.projectId ? entry.row.projectName : null;
    const category = t(({ booking: "bo2.booking", tentative: "bo2.tentativeBooking", reserve: "bo2.reserveBooking" } as const)[entry.kind]);
    return `${name ?? category} · ${entry.row.qty} · ${dateTime(entry.row.startsAt)} – ${dateTime(entry.row.endsAt)}`;
  };
  return <><div className="bo2-timeline" aria-label={t("bo2.bookings")} style={{ height: `${Math.max(36, entries.length * 28 + 8)}px` }} onPointerDown={event => { if (event.button !== 0 || (event.target as Element).closest(".bo2-timeline-bar")) return; setAmbiguous(false); const at = fraction(event.clientX, event.currentTarget); anchor.current = at; setSelection([at, at]); event.currentTarget.setPointerCapture(event.pointerId); }} onPointerMove={event => { if (anchor.current !== null) setSelection([anchor.current, fraction(event.clientX, event.currentTarget)]); }} onPointerUp={event => {
    if (anchor.current === null) return;
    const first = anchor.current, last = fraction(event.clientX, event.currentTarget); anchor.current = null; setSelection(null);
    if (Math.abs(first - last) < 0.01) return;
    const snap = (value: number) => Math.round(value / 1_800_000) * 1_800_000;
    const a = Math.max(start, snap(start + Math.min(first, last) * span)), b = Math.min(end, snap(start + Math.max(first, last) * span));
    if (b <= a) return;
    const localA = toLocalInput(new Date(a).toISOString()), localB = toLocalInput(new Date(b).toISOString());
    if (Date.parse(isoFromLocal(localA)) !== a || Date.parse(isoFromLocal(localB)) !== b) { setAmbiguous(true); return; }
    onRangeChange(localA, localB);
  }} onPointerCancel={() => { anchor.current = null; setSelection(null); }}>
    {model.byDay.slice(1).map(day => {
      const at = Date.parse(day.from);
      return at > start && at < end ? <div key={day.from} className="bo2-timeline-day-line" style={{ left: `${(at - start) / span * 100}%` }} /> : null;
    })}
    {selection && <div className="bo2-timeline-selection" style={{ left: `${Math.min(...selection) * 100}%`, width: `${Math.abs(selection[1] - selection[0]) * 100}%` }} />}
    {entries.map((entry, index) => {
      const left = Math.max(0, (Date.parse(entry.row.startsAt) - start) / span * 100);
      const right = Math.min(100, (Date.parse(entry.row.endsAt) - start) / span * 100);
      return <button type="button" className={`bo2-timeline-bar is-${entry.kind}`} key={`${entry.kind}-${index}`} title={title(entry)} aria-label={title(entry)} onClick={() => onBookingSelect(entry)} style={{ left: `${left}%`, width: `${Math.max(right - left, 0.5)}%`, top: `${4 + index * 28}px` }}><span>{title(entry)}</span></button>;
    })}
  </div>{ambiguous && <p role="alert">{t("bo2.ambiguousPeriod")}</p>}</>;
}
