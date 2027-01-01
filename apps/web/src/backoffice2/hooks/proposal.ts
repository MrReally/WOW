import type { Currency, Finance } from "@sever/contracts";
import { estimateTotals, lineAmount } from "./estimateMath.ts";
import { applyQuoteGroups, missingLaborIssues, resolveQuoteLines, type LiveQuoteInvoice, type QuoteGroup } from "../../features/finance/quotePresentation.ts";

const round2 = (value: number) => Math.round(value * 100) / 100;

export interface ProposalForm {
  number: string; documentTitle: string; date: string; place: string; clientName: string; note: string;
  lang: Finance.InvoiceLang; currency: Currency;
}

interface SnapshotContext {
  rsdRateToEUR: number;
  /** Live invoice: the authority for line sources and role titles. */
  invoice?: LiveQuoteInvoice;
  clientComments?: Readonly<Record<string, string>>;
}

/** Client rows of the stored estimate before grouping, with everything that must be fixed before a version may be saved. */
export function quoteSnapshot(lines: Finance.ProjectEstimateLineDTO[], context: SnapshotContext) {
  const resolved = resolveQuoteLines(lines.map(line => ({ ...line, amountEUR: lineAmount(line, context.rsdRateToEUR) })), context.invoice);
  return {
    visible: resolved.lines,
    issues: [...resolved.issues, ...missingLaborIssues(lines, context.invoice)],
    lines: resolved.lines.map(line => ({
      id: line.id, section: line.section.trim() || "Equipment", zone: line.zone ?? null, dayKeys: line.dayKeys ?? null, isShared: line.isShared ?? false,
      name: line.name.trim(), count: String(line.qty), priceEUR: round2(line.amountEUR), originalPriceEUR: line.priceEUR,
      discountType: line.discountType, discountValue: line.discountValue, costEUR: line.costEUR, comment: (context.clientComments?.[line.id] ?? "").trim(),
    })),
  };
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
  context: SnapshotContext & { rateToEUR: number | null; days: number; company: Finance.InvoiceCompanySettingsDTO | null; groups?: QuoteGroup[] },
): Omit<Finance.CreateInvoiceVersionInput, "projectId"> {
  const snapshot = quoteSnapshot(lines, context);
  // Totals come from the separate rows; grouping cannot change them.
  const totals = estimateTotals(snapshot.visible, { type: settings.totalDiscountType, value: settings.totalDiscountValue }, context.rsdRateToEUR);
  const grouped = applyQuoteGroups(snapshot.lines, context.groups ?? [], context.rsdRateToEUR);
  const issue = snapshot.issues[0] ?? grouped.issues[0]?.message;
  if (issue) throw new Error(issue);
  return {
    number: form.number.trim(), documentTitle: form.documentTitle.trim() || form.number.trim(), date: form.date, place: form.place.trim(), clientName: form.clientName.trim(),
    totalEUR: round2(totals.clientEUR), rateToEUR: context.rateToEUR, company: context.company, currency: form.currency, lang: form.lang,
    lines: grouped.lines,
    totalDiscountType: settings.totalDiscountType, totalDiscountValue: settings.totalDiscountValue, note: form.note,
    rentalPeriodDays: Math.max(1, context.days), templateId: "sever_a4", templateVersion: 1,
  };
}

/** A non-EUR version needs a rate; EUR never does. */
export const proposalRate = (currency: Currency, rates: Finance.FxRateDTO[]): number | null => currency === "EUR" ? 1 : rates.find(rate => rate.currency === currency)?.rateToEUR ?? null;
