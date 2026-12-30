import type { Currency, Finance } from "@sever/contracts";
import { estimateTotals, lineAmount } from "./estimateMath.ts";
import { clientEstimateLineVisible } from "@sever/contracts";

const round2 = (value: number) => Math.round(value * 100) / 100;

export interface ProposalForm {
  number: string; documentTitle: string; date: string; place: string; clientName: string; note: string;
  lang: Finance.InvoiceLang; currency: Currency;
}

/**
 * Snapshot of the stored estimate as an invoice/КП version. Hidden lines stay out; every line keeps both the
 * amount after its own discount (`priceEUR`) and the price before it (`originalPriceEUR`) like the old document did.
 * `totalEUR` is the client amount after the project-wide discount.
 */
export function buildInvoiceVersionInput(
  lines: Finance.ProjectEstimateLineDTO[],
  settings: Pick<Finance.ProjectEstimateSettingsDTO, "totalDiscountType" | "totalDiscountValue">,
  form: ProposalForm,
  context: { rsdRateToEUR: number; rateToEUR: number | null; days: number; company: Finance.InvoiceCompanySettingsDTO | null },
): Omit<Finance.CreateInvoiceVersionInput, "projectId"> {
  const visible = lines.filter(line => clientEstimateLineVisible(line, context.rsdRateToEUR));
  const totals = estimateTotals(visible, { type: settings.totalDiscountType, value: settings.totalDiscountValue }, context.rsdRateToEUR);
  return {
    number: form.number.trim(), documentTitle: form.documentTitle.trim() || form.number.trim(), date: form.date, place: form.place.trim(), clientName: form.clientName.trim(),
    totalEUR: round2(totals.clientEUR), rateToEUR: context.rateToEUR, company: context.company, currency: form.currency, lang: form.lang,
    lines: visible.map(line => ({
      id: line.id, section: line.section.trim() || "Equipment", zone: line.zone ?? null, dayKeys: line.dayKeys ?? null, isShared: line.isShared ?? false,
      name: line.name.trim(), count: String(line.qty), priceEUR: round2(lineAmount(line, context.rsdRateToEUR)), originalPriceEUR: line.priceEUR,
      discountType: line.discountType, discountValue: line.discountValue, costEUR: line.costEUR, comment: line.comment.trim(),
    })),
    totalDiscountType: settings.totalDiscountType, totalDiscountValue: settings.totalDiscountValue, note: form.note,
    rentalPeriodDays: Math.max(1, context.days), templateId: "sever_a4", templateVersion: 1,
  };
}

/** A non-EUR version needs a rate; EUR never does. */
export const proposalRate = (currency: Currency, rates: Finance.FxRateDTO[]): number | null => currency === "EUR" ? 1 : rates.find(rate => rate.currency === currency)?.rateToEUR ?? null;
