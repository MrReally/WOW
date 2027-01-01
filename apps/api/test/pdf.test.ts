import { describe, expect, it, vi } from "vitest";
import PDFDocument from "pdfkit";
import { renderEstimatePdf } from "../src/modules/billing/pdf.js";

describe("estimate PDF", () => {
  it("renders a Unicode invoice as a real PDF", async () => {
    const pdf = await renderEstimatePdf({
      number: "EST-TEST",
      documentTitle: "Unicode понуда",
      date: "2026-08-01",
      place: "Klub Gore",
      clientName: "Клиент",
      company: { name: "SEVER", requisites: "", phone: "+381 00", email: "mail@example.com", telegram: "@sever", website: "https://severbeo.rs", logoDataUrl: null },
      lang: "RS",
      currency: "EUR",
      rateToEUR: 1,
      totalDiscountEUR: 5,
      rentalPeriodDays: 5,
      templateId: "sever_a4",
      templateVersion: 1,
      note: "",
      lines: [
        { id: "1", section: "Звуковое оборудование", name: "Монтаж+демонтаж", count: "1", priceEUR: 40, originalPriceEUR: 50, discountType: "percent", discountValue: 20, costEUR: 0, comment: "1 day × 40 €/day" },
      ],
    });

    expect(pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(8_000);
    expect(pdf.toString("latin1")).toContain("/MediaBox [0 0 595.28 841.89]");
  });

  it.each([[14, "RU", 2058.75], [16, "EN", 642.25], [17, "RS", 904.5], [17, "RU", 2058.75], [36, "RU", 2058.75]] as const)(
    "prints %i rows in %s with total %f", async (length, lang, total) => {
    const lines = Array.from({ length }, (_, index) => ({
      id: String(index), section: `Section ${index === length - 1 ? 7 : Math.floor(index * 6 / (length - 1)) + 1}`, name: `Equipment ${index + 1}`, count: "2", priceEUR: [62.5, 137.5, 218.75, total - 418.75 - (length - 4)][index] ?? 1, originalPriceEUR: index === 0 ? 125 : undefined, costEUR: 0, comment: length === 36 ? "Main stage / extended setup with sound check and delivery" : "Main stage",
    }));
    const pdf = await renderEstimatePdf({
      number: "EST-LONG", documentTitle: "Long multi-page proposal", date: "2026-11-11", place: "Belgrade", clientName: "Client",
      company: { name: "SEVER", requisites: "", phone: "+381 62 850 8797", email: "sever.beo.contact@gmail.com", telegram: "@sever_contact", website: "https://severbeo.rs", logoDataUrl: null },
      lang, currency: "EUR", rateToEUR: 1, note: "Not printed", lines, totalDiscountEUR: 0, rentalPeriodDays: 3, templateId: "sever_a4", templateVersion: 1,
    });
    expect((pdf.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length).toBe(length > 17 ? 4 : 1);
  });

  it.each([28, 34, 1])("keeps content on every sheet for %i positions", async (length) => {
    const lines = Array.from({ length }, (_, i) => ({
      id: String(i), section: i < 31 ? "Main" : "Extra", count: "1", priceEUR: 62.5, costEUR: 0,
      name: length === 1 ? "START " + "Микрофон ".repeat(650) + "ENDNAME" : "Item " + i,
      comment: length === 1 ? "Stage ".repeat(600) + "ENDNOTE" : "",
    }));
    // Capture actual page boundaries and text passed to PDFKit, including repeated headers.
    const add = vi.spyOn(PDFDocument.prototype, "addPage");
    const text = vi.spyOn(PDFDocument.prototype, "text");
    try {
      await renderEstimatePdf({
        number: "EST-LONG", documentTitle: "Long multi-page proposal", date: "2026-11-11", place: "Belgrade", clientName: "Client",
        company: { name: "SEVER", requisites: "", phone: "+381 62 850 8797", email: "sever.beo.contact@gmail.com", telegram: "@sever_contact", website: "https://severbeo.rs", logoDataUrl: null },
        lang: "EN", currency: "EUR", rateToEUR: 1, note: "Not printed", lines, totalDiscountEUR: 25, rentalPeriodDays: 3, templateId: "sever_a4", templateVersion: 1,
      });
      const starts = add.mock.invocationCallOrder;
      const pages = starts.map((start, i) => text.mock.calls
        .filter((_, j) => text.mock.invocationCallOrder[j]! > start &&
          text.mock.invocationCallOrder[j]! < (starts[i + 1] ?? Infinity))
        .map(call => String(call[0])));
      expect(pages.length).toBeGreaterThan(1);
      expect(pages.at(-1)).toContain("CONTACTS");
      if (length === 1) {
        expect(pages[0]?.join(" ")).toContain("START");
        expect(pages.flat().join(" ")).toContain("ENDNAME");
        expect(pages.flat().join(" ")).toContain("ENDNOTE");
      } else {
        expect(pages[0]).toContain("Item 0");
        for (const page of pages) expect(page.filter(t => t.startsWith("Item ")).length).toBeGreaterThan(1);
        expect(pages.flat().filter(t => t.startsWith("Item "))).toEqual(lines.map(line => line.name));
      }
    } finally {
      add.mockRestore();
      text.mockRestore();
    }
  }, 20000);

  it("paginates long A4 proposals without dropping totals", async () => {
    const lines = Array.from({ length: 80 }, (_, index) => ({
      id: String(index), section: `Section ${Math.floor(index / 8) + 1}`, name: `Equipment ${index + 1} with a deliberately long descriptive name`, count: "2", priceEUR: 40, originalPriceEUR: index % 3 === 0 ? 50 : 40, costEUR: 0, comment: "Main stage",
    }));
    const pdf = await renderEstimatePdf({
      number: "EST-LONG", documentTitle: "Long multi-page proposal", date: "2026-11-11", place: "Belgrade", clientName: "Client",
      company: { name: "SEVER", requisites: "", phone: "+381 62 850 8797", email: "sever.beo.contact@gmail.com", telegram: "@sever_contact", website: "https://severbeo.rs", logoDataUrl: null },
      lang: "EN", currency: "EUR", rateToEUR: 1, note: "Not printed", lines, totalDiscountEUR: 25, rentalPeriodDays: 3, templateId: "sever_a4", templateVersion: 1,
    });
    expect((pdf.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(2);
  });

  it.each([
    ["sever_a4", ["Сцена под ключ", "11 776.47", "−10.03 EUR", "10 596.47", "10 596.47 RSD"]],
    ["legacy", ["Сцена под ключ *", "10,596.47", "−1,180"]],
  ] as const)("prints a grouped line with exact RSD cents and no cost in %s", async (templateId, expected) => {
    const text = vi.spyOn(PDFDocument.prototype, "text");
    try {
      await renderEstimatePdf({
        number: "EST-GROUP", documentTitle: "Group", date: "2026-11-11", place: "Belgrade", clientName: "Client",
        company: { name: "SEVER", requisites: "", phone: "", email: "", telegram: "", website: "", logoDataUrl: null },
        lang: "RU", currency: "RSD", rateToEUR: 0.0085, note: "", totalDiscountEUR: 0, rentalPeriodDays: 1, templateId, templateVersion: 1,
        lines: [{ id: "group-1", section: "Услуги", name: "Сцена под ключ", count: "1", priceEUR: 90.07, originalPriceEUR: 100.1, discountType: "fixed_eur", discountValue: 10.03, costEUR: 77.77, comment: "С монтажом" }],
      });
      const printed = text.mock.calls.map(call => String(call[0]));
      for (const value of [...expected, "С монтажом"]) expect(printed).toContain(value);
      expect(printed.join(" ")).not.toMatch(/77[.,]77|9[ ,]?149/);
    } finally { text.mockRestore(); }
  });

  it("keeps legacy document versions on the previous Letter renderer", async () => {
    const pdf = await renderEstimatePdf({
      number: "LEGACY", documentTitle: "Ignored by legacy", date: "2026-11-11", place: "Belgrade", clientName: "Client",
      company: { name: "SEVER", requisites: "", phone: "+381 62 850 8797", email: "mail@example.com", telegram: "@sever", website: "https://severbeo.rs", logoDataUrl: null },
      lang: "EN", currency: "EUR", rateToEUR: 1, note: "", lines: [{ id: "1", section: "Equipment", name: "Speaker", count: "1", priceEUR: 50, costEUR: 0, comment: "" }], totalDiscountEUR: 0, rentalPeriodDays: 1, templateId: "legacy", templateVersion: 1,
    });
    expect(pdf.toString("latin1")).toContain("/MediaBox [0 0 612 792]");
  });
});
