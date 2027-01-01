import { amountAfterDiscountEUR, discountAmountEUR, type Finance } from "@sever/contracts";

/**
 * Server semantics (billing/service.ts): a stored estimate line keeps `priceEUR`
 * as the whole-line amount before its own discount; the client pays
 * `amountAfterDiscountEUR(priceEUR, …)`. The API stores no duration, so the unit
 * price shown is amount ÷ (qty × duration) with duration = 1 unless a caller knows better.
 */
export interface EstimateRowInput {
  qty: number;
  priceEUR: number;
  costEUR: number;
  discountType: Finance.DiscountType;
  discountValue: number;
  hidden?: boolean;
  clientExcluded?: boolean;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

export const lineAmount = (row: EstimateRowInput, rsdRateToEUR: number) =>
  amountAfterDiscountEUR(row.priceEUR, row.discountType, row.discountValue, rsdRateToEUR);

export const unitPrice = (amount: number, qty: number, duration = 1): number | null =>
  qty > 0 && duration > 0 ? round2(amount / (qty * duration)) : null;

/** Stored `priceEUR` that yields `finalAmount` after the row's discount (P5: the user edits the final sum). */
export function priceForFinalAmount(finalAmount: number, row: Pick<EstimateRowInput, "discountType" | "discountValue">, rsdRateToEUR: number): { priceEUR: number; discountType: Finance.DiscountType; discountValue: number } {
  const final = Math.max(0, round2(finalAmount));
  const value = Math.max(0, row.discountValue);
  if (value === 0) return { priceEUR: final, discountType: row.discountType, discountValue: 0 };
  if (row.discountType === "percent" && value < 100) return { priceEUR: round2(final / (1 - value / 100)), discountType: "percent", discountValue: value };
  if (row.discountType === "fixed_eur") return { priceEUR: round2(final + value), discountType: "fixed_eur", discountValue: value };
  if (row.discountType === "fixed_rsd" && rsdRateToEUR > 0) return { priceEUR: round2(final + value * rsdRateToEUR), discountType: "fixed_rsd", discountValue: value };
  return { priceEUR: final, discountType: "percent", discountValue: 0 };
}

export interface EstimateTotals { rows: number; subtotalEUR: number; discountEUR: number; clientEUR: number; costEUR: number; marginEUR: number; marginPct: number | null }

export function estimateTotals(rows: EstimateRowInput[], total: { type: Finance.DiscountType; value: number }, rsdRateToEUR: number): EstimateTotals {
  const accounting = rows.filter(row => !row.hidden);
  const visible = accounting.filter(row => !row.clientExcluded);
  const subtotalEUR = round2(visible.reduce((sum, row) => sum + lineAmount(row, rsdRateToEUR), 0));
  const discountEUR = discountAmountEUR(subtotalEUR, total.type, total.value, rsdRateToEUR);
  const clientEUR = round2(subtotalEUR - discountEUR);
  const costEUR = round2(accounting.reduce((sum, row) => sum + row.costEUR, 0));
  const marginEUR = round2(clientEUR - costEUR);
  return { rows: visible.length, subtotalEUR, discountEUR, clientEUR, costEUR, marginEUR, marginPct: clientEUR > 0 ? Math.round(marginEUR / clientEUR * 100) : null };
}

/** Rows grouped by key, in first-seen order; a row listed on several days appears under each of them. */
export function groupRows<T>(rows: T[], keys: (row: T) => string[]): { key: string; rows: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const row of rows) for (const key of keys(row)) groups.set(key, [...(groups.get(key) ?? []), row]);
  return [...groups].map(([key, items]) => ({ key, rows: items }));
}

export function dayList(startsAt: string | null, endsAt: string | null): string[] {
  if (!startsAt) return [];
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Belgrade", year: "numeric", month: "2-digit", day: "2-digit" });
  const first = fmt.format(new Date(startsAt));
  const last = fmt.format(new Date(endsAt ?? startsAt));
  const days: string[] = [];
  for (let at = Date.parse(`${first}T00:00:00Z`); at <= Date.parse(`${last}T00:00:00Z`) && days.length < 366; at += 86_400_000) days.push(new Date(at).toISOString().slice(0, 10));
  return days;
}

export const effectiveDays = (dayKeys: string[] | null | undefined, projectDays: string[]) => dayKeys?.length ? dayKeys.filter(day => projectDays.includes(day)) : projectDays;

export const shortDate = (day: string) => day.slice(8) + "." + day.slice(5, 7);

export function dayLabel(days: string[], projectDays: string[]) {
  const selected = new Set(days);
  const dates = projectDays.filter(day => selected.has(day));
  if (!dates.length) return "—";
  const first = dates[0]!;
  const last = dates[dates.length - 1]!;
  if (dates.length > 1 && projectDays.indexOf(last) - projectDays.indexOf(first) === dates.length - 1) {
    return shortDate(first) + "–" + shortDate(last);
  }
  return dates.map(shortDate).join(", ");
}
