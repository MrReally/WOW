import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { buildProfitSeries, type Finance } from "@sever/contracts";

// The same daily fixture that drives `?fixture=demo` on the Today screen: the demo must show exactly what the server computes.
const daily = JSON.parse(readFileSync(new URL("../../../docs/design-v2/design/fixtures/profit-daily.json", import.meta.url), "utf8")) as Finance.ProfitDayDTO[];
const now = Date.parse("2026-06-10T10:40:00+02:00");

describe("B2 buildProfitSeries (shared by the server and the demo mode)", () => {
  it("builds the demo month: five weekly buckets, 11 940 €, +81% against the 31 days before", () => {
    const series = buildProfitSeries(daily, { from: "2026-05-10T22:00:00.000Z", to: "2026-06-10T22:00:00.000Z", bucket: "week", now });
    expect(series.points.map(point => point.profitEUR)).toEqual([3030, 3300, 1490, 3500, 620]);
    expect(series.points.map(point => point.partial)).toEqual([false, false, false, false, true]);
    expect(series.total.profitEUR).toBe(11940);
    expect(series.previousTotal).not.toBeNull();
    expect(Math.round((series.total.profitEUR - series.previousTotal!.profitEUR) / Math.abs(series.previousTotal!.profitEUR) * 100)).toBe(81);
    expect(series.points[0]!.start).toBe("2026-05-10T22:00:00.000Z");
  });
  it("buckets by day and by month, and reports no previous period when it had no money", () => {
    const days = buildProfitSeries(daily, { from: "2026-06-03T22:00:00.000Z", to: "2026-06-10T22:00:00.000Z", bucket: "day", now });
    expect(days.points).toHaveLength(7);
    const months = buildProfitSeries(daily, { from: "2025-06-01T22:00:00.000Z", to: "2026-06-10T22:00:00.000Z", bucket: "month", now });
    expect(months.points.length).toBeGreaterThanOrEqual(12);
    const empty = buildProfitSeries([], { from: "2026-05-10T22:00:00.000Z", to: "2026-06-10T22:00:00.000Z", bucket: "week", now });
    expect(empty.previousTotal).toBeNull();
    expect(empty.total).toEqual({ projects: 0, revenueEUR: 0, costEUR: 0, profitEUR: 0 });
  });
});
