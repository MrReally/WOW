import { describe, expect, it } from "vitest";
import { quoteGroupFingerprint } from "../../features/finance/quotePresentation.ts";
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
  it("uses only explicit client comments; never copies private estimate comments or alters totals", () => {
    const source = [line({ id: "a", comment: "SECRET internal notes" }), line({ id: "b", comment: "PRIVATE supplier terms" }), line({ id: "hidden", hidden: true, comment: "INTERNAL" }), line({ id: "excluded", clientExcluded: true, comment: "PRIVATE" }), line({ id: "free-role", source: "labor", priceEUR: 0, costEUR: 20, comment: "PRIVATE ROLE" })];
    const settings = { totalDiscountType: "percent", totalDiscountValue: 10 } as const;
    const context = { rsdRateToEUR: 0.0085, rateToEUR: 1, days: 2, company: null };
    const baseline = buildInvoiceVersionInput(source, settings, form, context);
    const edited = buildInvoiceVersionInput(source, settings, form, { ...context, clientComments: { a: "  Backup only  ", hidden: "DO NOT PRINT", excluded: "DO NOT PRINT", "free-role": "DO NOT PRINT" } });
    expect(baseline.lines.map(item => item.comment)).toEqual(["", ""]);
    expect(edited.lines.map(item => item.comment)).toEqual(["Backup only", ""]);
    expect(edited.totalEUR).toBe(baseline.totalEUR);
    expect(edited.lines.map(({ comment: _, ...item }) => item)).toEqual(baseline.lines.map(({ comment: _, ...item }) => item));
    expect((source[0] as unknown as { comment: string }).comment).toBe("SECRET internal notes");
  });
  describe("titles and groups", () => {
    const settings = { totalDiscountType: "percent", totalDiscountValue: 10 } as const;
    const source = [line({ id: "a", source: "equipment", comment: "SECRET" }), line({ id: "work", source: "labor", sourceRefId: "role", section: "Crew", name: "Иван Петров", priceEUR: 40, discountValue: 0 }), line({ id: "free", source: "equipment", name: "Кабель", priceEUR: 0, discountValue: 0 })];
    const live = (refId: string, sourceName: string, amountEUR: number) => ({ refId, source: sourceName, section: sourceName === "labor" ? "Crew" : "Свет", label: "Иван Петров", amountEUR });
    const invoice = { rentalLines: [live("a", "equipment", 90), live("work", "labor", 40), live("free", "equipment", 0)], laborLines: [{ ...live("role", "labor", 40), quoteRoleTitle: "Монтажник" }] } as never;
    const context = { rsdRateToEUR: 0.0085, rateToEUR: 1, days: 1, company: null, invoice };

    it("groups only the snapshot rows; client total and project discount stay the same", () => {
      const plain = buildInvoiceVersionInput(source, settings, form, context);
      expect(plain.lines.map(item => item.name)).toEqual(["Прибор", "Монтажник", "Кабель"]);
      const lineIds = ["a", "work"];
      const group = { id: "g", lineIds, name: "Свет под ключ", section: "Услуги", comment: "С монтажом", confirmed: quoteGroupFingerprint(plain.lines, lineIds) };
      const grouped = buildInvoiceVersionInput(source, settings, form, { ...context, groups: [group] });
      expect(grouped.lines.map(item => item.name)).toEqual(["Свет под ключ", "Кабель"]);
      expect(grouped.lines[0]).toMatchObject({ priceEUR: 130, originalPriceEUR: 140, discountType: "fixed_eur", discountValue: 10, costEUR: 80, comment: "С монтажом" });
      const { lines: _plain, ...plainRest } = plain;
      const { lines: _grouped, ...groupedRest } = grouped;
      expect(groupedRest).toEqual(plainRest);
      expect(plain.totalEUR).toBe(117);
      expect(JSON.stringify(grouped)).not.toMatch(/Иван Петров|SECRET/);
      expect(() => buildInvoiceVersionInput(source, settings, form, { ...context, groups: [{ ...group, confirmed: "stale" }] })).toThrow("изменились");
    });
    it("refuses paid work without a structured role and paid roles missing from the saved estimate", () => {
      expect(() => buildInvoiceVersionInput(source, settings, form, { ...context, invoice: undefined })).toThrow("не связана с ролью проекта");
      expect(() => buildInvoiceVersionInput([source[0]!], settings, form, context)).toThrow("ещё не сохранена в смете");
    });
  });
  it("needs a rate only outside EUR", () => {
    expect(proposalRate("EUR", [])).toBe(1);
    expect(proposalRate("USD", [])).toBeNull();
    expect(proposalRate("USD", [{ currency: "USD", rateToEUR: 0.9 } as never])).toBe(0.9);
  });
});
