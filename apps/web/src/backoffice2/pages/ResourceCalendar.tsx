import { useState } from "react";
import type { Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { isoFromLocal, toLocalInput } from "../../lib/datetime.ts";
import type { SelectionQueryLine } from "../hooks/availability.ts";

export function ResourceCalendar({ month, onMonthChange, line, result, from, to, onRangeChange, loading, error }: { month: string; onMonthChange: (value: string) => void; line: SelectionQueryLine; result?: Projects.AvailabilitySelectionResultDTO["lines"][number]; from: string; to: string; onRangeChange: (from: string, to: string) => void; loading: boolean; error: boolean }) {
  const { t, locale } = useI18n();
  const [firstDay, setFirstDay] = useState<string | null>(null);
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  const picker = <label>{t("bo2.month")} <input type="month" value={month} onChange={event => { setFirstDay(null); onMonthChange(event.target.value); }} /></label>;
  const year = match ? Number(match[1]) : 0, monthIndex = match ? Number(match[2]) - 1 : -1;
  if (year < 1900 || year > 9998 || monthIndex < 0 || monthIndex > 11) return <section className="bo2-resource-calendar"><div className="bo2-calendar-toolbar">{picker}</div><p>{t("bo2.periodInvalid")}</p></section>;
  const count = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const leading = (new Date(Date.UTC(year, monthIndex, 1)).getUTCDay() + 6) % 7;
  const weekdays = Array.from({ length: 7 }, (_, index) => new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 0, 5 + index))));
  const dayKey = (day: number) => `${month}-${String(day).padStart(2, "0")}`;
  const shiftMonth = (delta: number) => {
    const shifted = new Date(Date.UTC(year, monthIndex + delta, 1));
    const nextYear = shifted.getUTCFullYear();
    if (nextYear < 1900 || nextYear > 9998) return;
    setFirstDay(null);
    onMonthChange(shifted.toISOString().slice(0, 7));
  };
  const quantity = (key: string): number | null => {
    if (!result || !line.selected.length) return null;
    const values = line.selected.map(id => {
      const model = result.models.find(item => item.modelId === id);
      const day = model?.byDay.find(item => toLocalInput(item.from).slice(0, 10) === key);
      return day?.promisable ?? null;
    });
    if (values.some(value => value === null)) return null;
    const known = values as number[];
    if (line.mode === "all") return Math.min(...known.map((value, index) => Math.floor(value / (line.quantities[line.selected[index]!] ?? 1))));
    return line.mix ? known.reduce((sum, value) => sum + value, 0) : Math.max(...known);
  };
  const pick = (key: string) => {
    if (!firstDay || key < firstDay) { setFirstDay(key); onRangeChange(`${key}T10:00`, `${key}T18:00`); }
    else { setFirstDay(null); onRangeChange(`${firstDay}T10:00`, `${key}T18:00`); }
  };
  return <section className="bo2-resource-calendar"><div className="bo2-calendar-toolbar"><button type="button" aria-label={t("bo2.previousMonth")} onClick={() => shiftMonth(-1)}>‹</button>{picker}<button type="button" aria-label={t("bo2.nextMonth")} onClick={() => shiftMonth(1)}>›</button><span>{firstDay ? t("bo2.chooseEndDay") : t("bo2.chooseStartDay")}</span></div>
    {error && <p>{t("bo2.requestFailed")}</p>}{loading && <p>{t("bo2.loading")}…</p>}
    <div className="bo2-calendar-grid">{weekdays.map((day, index) => <div className="bo2-calendar-weekday" key={index}>{day}</div>)}{Array.from({ length: leading }, (_, index) => <div key={`empty-${index}`} />)}{Array.from({ length: count }, (_, index) => { const key = dayKey(index + 1); const value = quantity(key); const dayStart = Date.parse(isoFromLocal(`${key}T00:00`)); const nextKey = new Date(Date.UTC(year, monthIndex, index + 2)).toISOString().slice(0, 10); const dayEnd = Date.parse(isoFromLocal(`${nextKey}T00:00`)); const selected = Date.parse(from) < dayEnd && Date.parse(to) > dayStart; const shortage = value !== null && value < (line.mode === "all" ? 1 : line.quantity); return <button type="button" className={shortage ? "is-shortage" : ""} key={key} aria-label={`${key}: ${value === null ? t("bo2.noData") : `${value} ${line.mode === "all" ? t("bo2.bundleCount") : t("bo2.availableShort")}`}${shortage ? ` · ${t("bo2.notEnough")}` : ""}`} aria-pressed={selected} onClick={() => pick(key)}><strong>{index + 1}</strong><span>{value === null ? "—" : value}</span><small>{line.mode === "all" ? t("bo2.bundleCount") : t("bo2.availableShort")}</small></button>; })}</div>
  </section>;
}

