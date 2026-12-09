import type { Finance } from "@sever/contracts";
import { belgradeDate, belgradeDayStart } from "@sever/contracts";

// Period logic of the Today "Profit" card (T7), ported from design/prototype/Main.dc.html (`pf_*`).
// All days are epoch day numbers of Europe/Belgrade calendar dates.

export type PfMode = "d" | "w" | "m" | "y" | "p";
export type PfGranularity = "day" | "week" | "month";
export interface PfState { mode: PfMode; start: number | null; end: number | null }

const DAY = 86_400_000;
const MON = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const MONTHS = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
const PREVIOUS = { d: "вчера", w: "прошлой неделе", m: "прошлому месяцу", y: "прошлому году", p: "прошлому периоду" } as const;

export const dayOf = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY);
export const dateOf = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
export const todayDay = (nowMs: number) => dayOf(belgradeDate(nowMs));
export const addMonths = (day: number, count: number) => { const x = new Date(day * DAY); return Math.round(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + count, x.getUTCDate()) / DAY); };
const utc = (day: number) => new Date(day * DAY);
/** "10 июн" (+ " 2026" when asked). */
export const dayLabel = (day: number, year = false) => `${utc(day).getUTCDate()} ${MON[utc(day).getUTCMonth()]}${year ? ` ${utc(day).getUTCFullYear()}` : ""}`;
/** 11940 -> "11 940" with non-breaking spaces. */
export const rub = (value: number) => String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

const endOf = (mode: PfMode, start: number) => (mode === "d" ? start : mode === "w" ? start + 6 : mode === "m" ? addMonths(start, 1) - 1 : mode === "y" ? addMonths(start, 12) - 1 : start);
const lastStart = (mode: PfMode, today: number) => (mode === "d" ? today : mode === "w" ? today - 6 : mode === "m" ? addMonths(today + 1, -1) : addMonths(today + 1, -12));

export interface PfPeriod {
  mode: PfMode;
  start: number;
  end: number;
  /** End clipped to today: the chart never shows the future. */
  shownEnd: number;
  granularity: PfGranularity;
  /** Query for B2. */
  from: string;
  to: string;
  title: string;
  label: string;
}

export function resolvePeriod(state: PfState, today: number): PfPeriod {
  let start = state.start, end: number;
  if (state.mode === "p") { start = state.start ?? today - 29; end = state.end ?? today; }
  else { start = start ?? lastStart(state.mode, today); end = endOf(state.mode, start); }
  const shownEnd = Math.min(end, today);
  const span = shownEnd - start + 1;
  const granularity: PfGranularity = state.mode === "d" ? "day" : span <= 14 ? "day" : span <= 190 ? "week" : "month";
  const year = utc(start).getUTCFullYear() !== utc(today).getUTCFullYear() || utc(end).getUTCFullYear() !== utc(today).getUTCFullYear();
  const fetchFrom = state.mode === "d" ? start - 14 : start; // day mode needs the day before for the comparison
  return {
    mode: state.mode, start, end, shownEnd, granularity,
    from: belgradeDayStart(dateOf(fetchFrom)), to: belgradeDayStart(dateOf(shownEnd + 1)),
    title: `Прибыль ${state.mode === "d" ? "за день" : { day: "по дням", week: "по неделям", month: "по месяцам" }[granularity]}`,
    label: state.mode === "d" ? dayLabel(start, year) : `${dayLabel(start, year)} – ${dayLabel(end, year)}`,
  };
}

/** Step the period back/forward. Returns the new state, or null when stepping forward would leave the past. */
export function shiftPeriod(state: PfState, period: PfPeriod, direction: 1 | -1, today: number): PfState | null {
  let next: PfState;
  if (state.mode === "p") { const length = period.end - period.start + 1; next = { mode: "p", start: period.start + direction * length, end: period.start + direction * length + length - 1 }; }
  else {
    const start = state.mode === "d" ? period.start + direction : state.mode === "w" ? period.start + 7 * direction : state.mode === "m" ? addMonths(period.start, direction) : addMonths(period.start, 12 * direction);
    next = { mode: state.mode, start, end: null };
  }
  return next.start! > today ? null : next;
}

export interface PfBucket { start: number; end: number; partial: boolean; projects: number; revenueEUR: number; profitEUR: number }
export interface PfView {
  buckets: PfBucket[];
  empty: boolean;
  total: number;
  /** "+81% к прошлому месяцу", or "" when there is nothing to compare with. */
  delta: string;
  deltaGood: boolean;
}

export function viewOf(period: PfPeriod, series: Finance.ProfitSeriesDTO): PfView {
  const all = series.points.map((point): PfBucket => ({ start: dayOf(belgradeDate(Date.parse(point.start))), end: dayOf(belgradeDate(Date.parse(point.end) - 1)), partial: point.partial, projects: point.projects, revenueEUR: point.revenueEUR, profitEUR: point.profitEUR }));
  // Day mode: 14 days ending at the chosen one (the extra leading day only feeds the comparison).
  const buckets = period.mode === "d" ? all.filter(bucket => bucket.start > period.start - 14) : all;
  const empty = buckets.every(bucket => !bucket.projects && !bucket.revenueEUR && !bucket.profitEUR);
  let total: number, previous: number | null;
  if (period.mode === "d") {
    const last = all.find(bucket => bucket.start === period.start), before = all.find(bucket => bucket.start === period.start - 1);
    total = last?.profitEUR ?? 0;
    previous = before && (before.projects || before.revenueEUR || before.profitEUR) ? before.profitEUR : null;
  } else { total = series.total.profitEUR; previous = series.previousTotal ? series.previousTotal.profitEUR : null; }
  const change = previous ? Math.round((total - previous) / Math.abs(previous) * 100) : 0;
  return { buckets, empty, total, delta: previous ? `${change >= 0 ? "+" : "−"}${Math.abs(change)}% к ${PREVIOUS[period.mode]}` : "", deltaGood: change >= 0 };
}

export const bucketLabel = (bucket: PfBucket, granularity: PfGranularity, mode: PfMode) =>
  granularity === "month" && mode !== "d" ? `${MON[utc(bucket.start).getUTCMonth()]}${utc(bucket.start).getUTCMonth() === 0 ? ` ’${String(utc(bucket.start).getUTCFullYear()).slice(2)}` : ""}` : dayLabel(bucket.start);
export const bucketRange = (bucket: PfBucket) => (bucket.start === bucket.end ? dayLabel(bucket.start, true) : `${dayLabel(bucket.start)} – ${dayLabel(bucket.end, true)}`);

/** Chart geometry in the 900 × 176 viewBox. */
export function chartGeometry(buckets: PfBucket[]) {
  const n = buckets.length;
  const values = buckets.map(bucket => bucket.profitEUR);
  const max = Math.max(1, ...values) * 1.18, min = Math.min(0, ...values);
  const x = (index: number) => (n < 2 ? 450 : 40 + index * (820 / (n - 1)));
  const y = (value: number) => 150 - (value - min) / (max - min) * 130;
  const line = buckets.map((bucket, index) => `${x(index)},${y(bucket.profitEUR)}`).join(" ");
  const shadow = buckets.map((bucket, index) => `${x(index) + 8},${y(bucket.profitEUR) + 6}`).join(" ");
  const area = `${n ? `${x(0)},176 ` : ""}${line}${n ? ` ${x(n - 1)},176` : ""}`;
  const drops = n <= 16 ? buckets.map((bucket, index) => `M ${x(index)} ${y(bucket.profitEUR)} L ${x(index)} 158`).join(" ") : "M 0 0";
  return { n, x, y, line, shadow, area, drops, cellWidth: n < 2 ? 240 : 820 / (n - 1) };
}

/** Month grid of the period calendar: leading blanks, then one entry per day. */
export function calendarMonth(monthStart: number) {
  const lead = (utc(monthStart).getUTCDay() + 6) % 7;
  return { title: `${MONTHS[utc(monthStart).getUTCMonth()]} ${utc(monthStart).getUTCFullYear()}`, lead, days: addMonths(monthStart, 1) - monthStart };
}
export const monthStartOf = (day: number) => { const x = utc(day); return Math.round(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), 1) / DAY); };
export const MODE_HINT: Record<Exclude<PfMode, "p">, string> = { d: "день", w: "7 дней", m: "месяц", y: "12 месяцев" };
