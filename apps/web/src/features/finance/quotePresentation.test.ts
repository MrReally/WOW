import { describe, expect, it } from "vitest";
import type { Finance } from "@sever/contracts";
import { applyQuoteGroups, missingLaborIssues, quoteGroupFingerprint, resolveQuoteLines, type LiveQuoteInvoice, type QuoteGroup, type QuoteSourceLine } from "./quotePresentation.ts";

const RSD = 0.0085;
const saved = (over: Partial<QuoteSourceLine> = {}): QuoteSourceLine => ({ id: "line", source: "labor", sourceRefId: "role", section: "Crew", name: "Иван Петров", amountEUR: 40, ...over });
const live = (over: Partial<Finance.InvoiceLineDTO> = {}): Finance.InvoiceLineDTO => ({ refId: "line", source: "labor", section: "Crew", label: "Иван Петров", detail: "", qty: 1, unitEUR: 40, periods: 1, amountEUR: 40, costEUR: 40, ...over });
const role = (over: Partial<Finance.InvoiceLineDTO> = {}) => live({ refId: "role", label: "Монтажник", quoteRoleTitle: "Монтажник", ...over });
const invoice = (rentalLines = [live()], laborLines = [role()]): LiveQuoteInvoice => ({ rentalLines, laborLines });

describe("client line sources and role titles", () => {
  it("prints the exact structured role title instead of the stored name, without touching the source", () => {
    const source = saved();
    const result = resolveQuoteLines([source], invoice());
    expect(result.issues).toEqual([]);
    expect(result.lines).toEqual([{ ...source, name: "Монтажник" }]);
    expect(source.name).toBe("Иван Петров");
  });
  it("resolves an unsaved role through its own reference", () => {
    const result = resolveQuoteLines([saved({ id: "role" })], invoice([live({ refId: "role" })]));
    expect(result).toMatchObject({ issues: [], lines: [{ name: "Монтажник" }] });
  });
  it.each([
    ["a legacy assignment with a free-text note", invoice([live()], [live({ refId: "role", label: "Звукорежиссёр" })])],
    ["the crew fallback", invoice([live()], [live({ refId: "role", label: "crew" })])],
    ["a blank title", invoice([live()], [role({ quoteRoleTitle: "  " })])],
    ["a missing role", invoice([live()], [])],
    ["no live invoice", undefined],
  ])("blocks paid labor for %s and keeps the row reported", (_name, current) => {
    const result = resolveQuoteLines([saved()], current);
    expect(result.issues).toEqual([expect.stringContaining("не связана с ролью проекта")]);
    expect(result.lines).toHaveLength(1);
  });
  it("blocks an unlinked paid labor row", () => {
    expect(resolveQuoteLines([saved({ sourceRefId: null })], invoice([], [])).issues).toHaveLength(1);
  });
  it("applies labor rules when the stored source is mislabeled", () => {
    const zero = resolveQuoteLines([saved({ source: "equipment", section: "Equipment", amountEUR: 0 })], invoice([live({ amountEUR: 0 })]));
    expect(zero).toEqual({ lines: [], issues: [] });
    const paid = resolveQuoteLines([saved({ source: "equipment", section: "Equipment" })], invoice());
    expect(paid).toMatchObject({ issues: [], lines: [{ source: "labor", name: "Монтажник" }] });
  });
  it("keeps genuine free equipment, even when it was stored as labor", () => {
    const free = live({ source: "equipment", section: "Equipment", amountEUR: 0 });
    for (const source of ["equipment", "labor"] as const) {
      const result = resolveQuoteLines([saved({ source, sourceRefId: "reservation", section: "Equipment", name: "Кабель", amountEUR: 0 })], invoice([free], []));
      expect(result).toMatchObject({ issues: [], lines: [{ name: "Кабель", source: "equipment" }] });
    }
  });
  it("omits zero and fully discounted labor without asking for a role", () => {
    expect(resolveQuoteLines([saved({ amountEUR: 0 })], invoice([live({ amountEUR: 0 })], []))).toEqual({ lines: [], issues: [] });
  });
  it("honours an exclusion from either side", () => {
    expect(resolveQuoteLines([saved({ clientExcluded: false })], invoice([live({ clientExcluded: true })]))).toEqual({ lines: [], issues: [] });
    expect(resolveQuoteLines([saved({ clientExcluded: false })], invoice([live({ refId: "role", clientExcluded: true })]))).toEqual({ lines: [], issues: [] });
    expect(resolveQuoteLines([saved({ clientExcluded: true })], invoice())).toEqual({ lines: [], issues: [] });
  });
  it.each([
    ["two roles", [saved()], invoice([live()], [role(), role({ quoteRoleTitle: "Водитель" })])],
    ["two invoice rows by line id", [saved()], invoice([live(), live({ source: "manual" })])],
    ["one invoice row by id and another by reference", [saved()], invoice([live(), live({ refId: "role" })])],
    ["two saved rows of one role", [saved(), saved({ id: "other" })], invoice()],
    ["a role whose invoice row is not labor", [saved()], invoice([live({ source: "equipment" })])],
  ])("blocks an ambiguous reference: %s", (_name, lines, current) => {
    expect(resolveQuoteLines(lines, current).issues).toContainEqual(expect.stringContaining("неоднозначно связана"));
  });
  it("reports duplicates with mixed exclusion flags in either order instead of hiding the paid row", () => {
    const flags = [live({ clientExcluded: true }), live({ refId: "role", clientExcluded: false })];
    for (const rows of [flags, [...flags].reverse()]) {
      expect(resolveQuoteLines([saved()], invoice(rows)).issues).toEqual([expect.stringContaining("неоднозначно связана")]);
      // The saved row's own exclusion is explicit and needs no live match.
      expect(resolveQuoteLines([saved({ clientExcluded: true })], invoice(rows))).toEqual({ lines: [], issues: [] });
    }
  });
  it("blocks a saved amount that differs by one cent, by id or by reference", () => {
    for (const refId of ["line", "role"]) {
      expect(resolveQuoteLines([saved()], invoice([live({ refId, amountEUR: 40.01 })])).issues).toEqual([expect.stringContaining("расходится")]);
    }
    // A stale zero must not silently drop work that is paid now.
    expect(resolveQuoteLines([saved({ amountEUR: 0 })], invoice()).issues).toEqual([expect.stringContaining("расходится")]);
    expect(resolveQuoteLines([saved({ amountEUR: 0.1 + 0.2 })], invoice([live({ amountEUR: 0.3 })])).issues).toEqual([]);
  });
  it("reports a paid live role that the saved estimate does not contain", () => {
    expect(missingLaborIssues([], invoice([live({ refId: "role" })]))).toHaveLength(1);
    expect(missingLaborIssues([saved()], invoice([live({ refId: "role" })]))).toEqual([]);
    expect(missingLaborIssues([], invoice([live({ amountEUR: 0 }), live({ clientExcluded: true }), live({ source: "equipment" })]))).toEqual([]);
  });
  it("reports a hidden saved role that the live invoice still charges, unless the invoice excludes it", () => {
    const hidden = saved({ hidden: true });
    for (const refId of ["line", "role"]) {
      expect(missingLaborIssues([hidden], invoice([live({ refId })]))).toEqual([expect.stringContaining("скрыта в смете, но остаётся в счёте")]);
      expect(missingLaborIssues([hidden], invoice([live({ refId, clientExcluded: true })]))).toEqual([]);
    }
    // A role hidden on both sides, such as one merged earlier, stays omitted.
    expect(missingLaborIssues([hidden], invoice([]))).toEqual([]);
    expect(missingLaborIssues([saved({ clientExcluded: true })], invoice())).toEqual([]);
  });
});

const row = (id: string, originalPriceEUR: number, priceEUR: number, discountType: Finance.DiscountType = "percent", discountValue = 0): Finance.EstimatePdfLineDTO =>
  ({ id, section: "Свет", name: `Строка ${id}`, count: "2", originalPriceEUR, priceEUR, discountType, discountValue, costEUR: 10.1, comment: `private ${id}` });
const group = (lines: Finance.EstimatePdfLineDTO[], lineIds: string[], over: Partial<QuoteGroup> = {}): QuoteGroup =>
  ({ id: "g", lineIds, name: " Световой  комплект ", section: "Услуги", comment: " Для сцены ", confirmed: quoteGroupFingerprint(lines, lineIds), ...over });

describe("document-only groups", () => {
  it("replaces chosen rows at the first position and keeps exact cents; the source stays intact", () => {
    const lines = [row("a", 0.1, 0.1), row("b", 5, 5), row("c", 0.2, 0.2)];
    const before = structuredClone(lines);
    const result = applyQuoteGroups(lines, [group(lines, ["c", "a"])], RSD);
    expect(result.issues).toEqual([]);
    expect(result.lines).toEqual([
      { id: "g", section: "Услуги", name: "Световой комплект", count: "1", priceEUR: 0.3, originalPriceEUR: 0.3, discountType: "percent", discountValue: 0, costEUR: 20.2, comment: "Для сцены" },
      lines[1],
    ]);
    expect(lines).toEqual(before);
    expect(applyQuoteGroups(lines, [], RSD).lines).toEqual(before);
  });
  it.each<[string, Finance.EstimatePdfLineDTO[], Partial<Finance.EstimatePdfLineDTO>]>([
    ["one percent that reproduces the cents", [row("a", 100, 90, "percent", 10), row("b", 50, 45, "percent", 10)], { originalPriceEUR: 150, priceEUR: 135, discountType: "percent", discountValue: 10 }],
    ["one percent that would lose a cent", [row("a", 33.33, 30, "percent", 10), row("b", 33.33, 30, "percent", 10)], { originalPriceEUR: 66.66, priceEUR: 60, discountType: "fixed_eur", discountValue: 6.66 }],
    ["fixed RSD", [row("a", 100, 91.5, "fixed_rsd", 1000), row("b", 50, 33, "fixed_rsd", 2000)], { originalPriceEUR: 150, priceEUR: 124.5, discountType: "fixed_rsd", discountValue: 3000 }],
    ["fixed EUR", [row("a", 100, 95, "fixed_eur", 5), row("b", 50, 50)], { originalPriceEUR: 150, priceEUR: 145, discountType: "fixed_eur", discountValue: 5 }],
    ["mixed discounts with free equipment", [row("a", 100, 90, "percent", 10), row("b", 50, 45, "fixed_eur", 5), row("free", 0, 0)], { originalPriceEUR: 150, priceEUR: 135, discountType: "fixed_eur", discountValue: 15 }],
    ["a clamped fixed discount", [row("a", 10, 0, "fixed_eur", 25), row("b", 50, 45, "fixed_eur", 5)], { originalPriceEUR: 60, priceEUR: 45, discountType: "fixed_eur", discountValue: 15 }],
  ])("keeps before, net and discount for %s", (_name, lines, expected) => {
    const result = applyQuoteGroups(lines, [group(lines, lines.map(line => line.id))], RSD);
    expect(result.issues).toEqual([]);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject(expected);
  });
  it("rejects fewer than two rows, repeats, overlaps and blank texts", () => {
    const lines = [row("a", 1, 1), row("b", 2, 2), row("c", 3, 3)];
    for (const bad of [group(lines, ["a"]), group(lines, ["a", "a"]), group(lines, ["a", "b"], { name: " " }), group(lines, ["a", "b"], { section: "" })]) {
      expect(applyQuoteGroups(lines, [bad], RSD)).toMatchObject({ lines, issues: [{ kind: "invalid" }] });
    }
    const overlap = applyQuoteGroups(lines, [group(lines, ["a", "b"]), group(lines, ["b", "c"], { id: "second" })], RSD);
    expect(overlap.issues).toEqual([expect.objectContaining({ groupId: "second", kind: "invalid" })]);
  });
  it("never regroups silently after a title, amount, cost or membership change", () => {
    const lines = [row("a", 10, 10), row("b", 20, 20)];
    const groups = [group(lines, ["a", "b"])];
    for (const patch of [{ name: "Новая роль" }, { priceEUR: 9.99 }, { originalPriceEUR: 11 }, { costEUR: 11 }, { section: "Звук" }]) {
      const changed = [{ ...lines[0]!, ...patch }, lines[1]!];
      expect(applyQuoteGroups(changed, groups, RSD)).toMatchObject({ lines: changed, issues: [{ kind: "changed" }] });
    }
    expect(applyQuoteGroups([lines[0]!], groups, RSD)).toMatchObject({ lines: [lines[0]], issues: [{ kind: "invalid" }] });
    // Comments are not part of what was confirmed.
    expect(applyQuoteGroups([{ ...lines[0]!, comment: "new" }, lines[1]!], groups, RSD).issues).toEqual([]);
  });
});
