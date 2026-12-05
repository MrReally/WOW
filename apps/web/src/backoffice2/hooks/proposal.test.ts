import { describe, expect, it } from "vitest";
import { buildInvoiceVersionInput, proposalRate } from "./proposal.ts";

const line = (over: Record<string, unknown>) => ({ id: "l", section: "Свет", name: " Прибор ", qty: 2, priceEUR: 100, costEUR: 40, discountType: "percent", discountValue: 10, comment: "", hidden: false, zone: null, dayKeys: null, isShared: false, ...over }) as never;
const form = { number: "КП-1", documentTitle: "", date: "2026-06-11", place: "Hall", clientName: "Client", note: "", lang: "RU" as const, currency: "EUR" as const };

describe("invoice version snapshot", () => {
  it("keeps line discounts, skips hidden lines and applies the project discount to the total", () => {
    const result = buildInvoiceVersionInput([line({ id: "a" }), line({ id: "b", hidden: true })], { totalDiscountType: "percent", totalDiscountValue: 10 }, form, { rsdRateToEUR: 0.0085, rateToEUR: 1, days: 0, company: null });
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({ id: "a", name: "Прибор", count: "2", priceEUR: 90, originalPriceEUR: 100, costEUR: 40 });
    expect(result.totalEUR).toBe(81);
    expect(result.documentTitle).toBe("КП-1");
    expect(result.rentalPeriodDays).toBe(1);
  });
  it("needs a rate only outside EUR", () => {
    expect(proposalRate("EUR", [])).toBe(1);
    expect(proposalRate("USD", [])).toBeNull();
    expect(proposalRate("USD", [{ currency: "USD", rateToEUR: 0.9 } as never])).toBe(0.9);
  });
});
