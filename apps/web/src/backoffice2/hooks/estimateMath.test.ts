import { describe, expect, it } from "vitest";
import { dayLabel, dayList, effectiveDays, estimateTotals, groupRows, lineAmount, priceForFinalAmount, unitPrice } from "./estimateMath.ts";

const row = (priceEUR: number, over = {}) => ({ qty: 2, priceEUR, costEUR: 0, discountType: "percent" as const, discountValue: 0, ...over });

describe("estimateMath", () => {
  it("labels selected project dates across New Year", () => {
    const days = dayList("2026-12-18T23:00:00Z", "2027-01-01T17:00:00Z");
    expect(dayLabel([0, 6, 7, 11, 12].map(i => days[i]!), days)).toBe("19.12, 25.12, 26.12, 30.12, 31.12");
    expect(dayLabel(["2027-01-01", "2026-12-31"], days)).toBe("31.12–01.01");
    expect(dayLabel(["2027-01-01"], days)).toBe("01.01");
    expect(dayLabel(["2027-01-02"], days)).toBe("—");
  });

  it("applies the line discount to the stored amount, not qty × price", () => {
    expect(lineAmount(row(200, { discountValue: 10 }), 0.0085)).toBe(180);
    expect(lineAmount(row(200, { discountType: "fixed_rsd", discountValue: 1000 }), 0.0085)).toBe(191.5);
  });
  it("unit price is amount ÷ (qty × duration) and invalid for zero", () => {
    expect(unitPrice(432, 6, 3)).toBe(24);
    expect(unitPrice(100, 0)).toBeNull();
    expect(unitPrice(100, 2, 0)).toBeNull();
  });
  it("editing the final amount keeps the discount and round-trips", () => {
    const r = row(0, { discountValue: 20 });
    const next = priceForFinalAmount(80, r, 0.0085);
    expect(next.priceEUR).toBe(100);
    expect(lineAmount({ ...r, ...next }, 0.0085)).toBe(80);
    expect(priceForFinalAmount(50, row(0, { discountType: "fixed_eur", discountValue: 10 }), 0).priceEUR).toBe(60);
    expect(priceForFinalAmount(50, row(0, { discountValue: 100 }), 0)).toMatchObject({ priceEUR: 50, discountValue: 0 });
  });
  it("totals skip hidden rows and apply the project discount", () => {
    const totals = estimateTotals([row(1000, { costEUR: 400 }), row(500, { costEUR: 100, hidden: true })], { type: "percent", value: 10 }, 0);
    expect(totals).toMatchObject({ rows: 1, subtotalEUR: 1000, discountEUR: 100, clientEUR: 900, costEUR: 400, marginEUR: 500, marginPct: 56 });
  });
  it("groups rows and expands day keys", () => {
    expect(groupRows([{ d: ["a", "b"] }, { d: ["b"] }], r => r.d).map(g => [g.key, g.rows.length])).toEqual([["a", 1], ["b", 2]]);
    const days = dayList("2026-06-11T05:00:00Z", "2026-06-13T20:00:00Z");
    expect(days).toEqual(["2026-06-11", "2026-06-12", "2026-06-13"]);
    expect(effectiveDays(null, days)).toEqual(days);
    expect(effectiveDays(["2026-06-12", "2026-07-01"], days)).toEqual(["2026-06-12"]);
  });
});
