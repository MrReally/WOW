import { describe, expect, it } from "vitest";
import { buildProfitSeries } from "@sever/contracts";
import daily from "../fixtures/profit-daily.json";
import { dayOf, resolvePeriod, shiftPeriod, todayDay, viewOf, calendarMonth, monthStartOf } from "./profitPeriod.ts";

const NOW = Date.parse("2026-06-10T10:40:00+02:00");
const today = todayDay(NOW);
const seriesFor = (state: Parameters<typeof resolvePeriod>[0]) => {
  const period = resolvePeriod(state, today);
  return { period, view: viewOf(period, buildProfitSeries(daily as never, { from: period.from, to: period.to, bucket: period.granularity, now: NOW })) };
};

describe("Today profit period", () => {
  it("defaults to the last month: 11 May – 10 Jun, weekly buckets, 11 940 €, +81%", () => {
    const { period, view } = seriesFor({ mode: "m", start: null, end: null });
    expect(period.label).toBe("11 мая – 10 июн");
    expect(period.granularity).toBe("week");
    expect(view.buckets.map(bucket => bucket.profitEUR)).toEqual([3030, 3300, 1490, 3500, 620]);
    expect(view.buckets.at(-1)!.partial).toBe(true);
    expect(view.total).toBe(11940);
    expect(view.delta).toBe("+81% к прошлому месяцу");
  });
  it("steps back by a month and refuses to step into the future", () => {
    const state = { mode: "m" as const, start: null, end: null };
    const period = resolvePeriod(state, today);
    expect(shiftPeriod(state, period, 1, today)).toBeNull();
    const back = shiftPeriod(state, period, -1, today)!;
    expect(resolvePeriod(back, today).label).toBe("11 апр – 10 мая");
  });
  it("day mode shows 14 days ending at the chosen day", () => {
    const { period, view } = seriesFor({ mode: "d", start: null, end: null });
    expect(period.start).toBe(today);
    expect(view.buckets).toHaveLength(14);
    expect(view.buckets.at(-1)!.start).toBe(today);
  });
  it("custom period picks its granularity from the span", () => {
    expect(resolvePeriod({ mode: "p", start: today - 6, end: today }, today).granularity).toBe("day");
    expect(resolvePeriod({ mode: "p", start: today - 100, end: today }, today).granularity).toBe("week");
    expect(resolvePeriod({ mode: "p", start: today - 300, end: today }, today).granularity).toBe("month");
  });
  it("an empty period is reported as empty", () => {
    const { view } = seriesFor({ mode: "p", start: dayOf("2020-01-01"), end: dayOf("2020-01-20") });
    expect(view.empty).toBe(true);
    expect(view.delta).toBe("");
  });
  it("lays out a calendar month starting on Monday-based columns", () => {
    const may = calendarMonth(monthStartOf(dayOf("2026-05-15")));
    expect(may).toEqual({ title: "май 2026", lead: 4, days: 31 });
  });
});
