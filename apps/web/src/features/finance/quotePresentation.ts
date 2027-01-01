import { amountAfterDiscountEUR, clientInvoiceLineVisible, type Finance } from "@sever/contracts";

// Presentation of a NEW client document only. Nothing here is written back to
// the project estimate, and saved versions never pass through these functions.

export type LiveQuoteInvoice = Pick<Finance.ProjectInvoiceDTO, "rentalLines" | "laborLines">;

/** Cached data after a failed refresh may be outdated, so it cannot back a new document. */
export const QUOTE_SOURCES_FAILED = "Не удалось обновить смету, счёт, скидку или курсы. Обновите страницу и повторите.";

export interface QuoteSourceLine {
  id: string;
  source?: Finance.ProjectEstimateLineSource;
  sourceRefId?: string | null;
  section: string;
  name: string;
  /** Client amount after the line's own discount. */
  amountEUR: number;
  hidden?: boolean;
  clientExcluded?: boolean;
}

const cents = (value: number) => Math.round(value * 100);
const isLabor =(source: Finance.ProjectEstimateLineSource | undefined, section: string) => source === "labor" || (!source && section === "Crew");

/**
 * Client-visible lines with authoritative role titles. The live invoice source
 * and exclusion win over the stored ones, so mislabeled labor cannot bypass the
 * labor rules. Ambiguous references, amounts that differ from the live invoice
 * and paid labor without a structured role are reported, never guessed.
 */
export function resolveQuoteLines<T extends QuoteSourceLine>(lines: T[], invoice: LiveQuoteInvoice | undefined): { lines: T[]; issues: string[] } {
  const rental = invoice?.rentalLines ?? [];
  const labor = invoice?.laborLines ?? [];
  const active = lines.filter(line => !line.hidden);
  const issues = new Set<string>();
  const visible: T[] = [];
  for (const line of active) {
    const roles = line.sourceRefId ? labor.filter(item => item.refId === line.sourceRefId) : [];
    const matches = rental.filter(item => item.refId === line.id || (!!line.sourceRefId && item.refId === line.sourceRefId));
    if (line.clientExcluded) continue;
    const [role] = roles;
    const [live] = matches;
    const source = role ? "labor" : live?.source ?? line.source;
    const repeated = !!line.sourceRefId && active.filter(item => item.sourceRefId === line.sourceRefId).length > 1;
    if (roles.length > 1 || matches.length > 1 || repeated || (role && live?.source && live.source !== "labor")) {
      issues.add(`Строка «${line.name}» неоднозначно связана со счётом. Исправьте её в смете проекта и сохраните смету.`);
    }
    // Only after the ambiguity check: an excluded duplicate must not hide a visible paid row.
    if (matches.some(item => item.clientExcluded)) continue;
    // Checked before the zero-labor rule: a stale zero must not hide paid work.
    if (live && cents(live.amountEUR) !== cents(line.amountEUR)) {
      issues.add(`Сумма строки «${line.name}» в смете и счёте расходится. Обновите страницу, проверьте смету и сохраните её.`);
    }
    if (!clientInvoiceLineVisible({ source, section: line.section, amountEUR: line.amountEUR })) continue;
    const title = role?.quoteRoleTitle?.trim();
    if (!isLabor(source, line.section)) visible.push({ ...line, source });
    else {
      if (!title) issues.add(`Платная работа «${line.name}» не связана с ролью проекта. Создайте роль со ставкой в команде проекта, назначьте на неё человека и сохраните смету либо уберите строку из счёта.`);
      visible.push({ ...line, source, name: title || line.name });
    }
  }
  return { lines: visible, issues: [...issues] };
}

/**
 * V2 builds from saved rows only: paid live roles that are absent or hidden there
 * would silently lower the document. Only an explicit invoice exclusion may omit them.
 */
export function missingLaborIssues(saved: Pick<QuoteSourceLine, "id" | "sourceRefId" | "hidden">[], invoice: LiveQuoteInvoice | undefined): string[] {
  const refs = (lines: typeof saved) => new Set(lines.flatMap(line => line.sourceRefId ? [line.id, line.sourceRefId] : [line.id]));
  const shown = refs(saved.filter(line => !line.hidden));
  const hidden = refs(saved.filter(line => line.hidden));
  return (invoice?.rentalLines ?? [])
    .filter(line => isLabor(line.source, line.section) && clientInvoiceLineVisible(line) && !shown.has(line.refId))
    .map(line => hidden.has(line.refId)
      ? `Платная роль «${line.label}» скрыта в смете, но остаётся в счёте. Обновите страницу, проверьте смету и сохраните её.`
      : `Платная роль «${line.label}» ещё не сохранена в смете. Откройте смету, проверьте её и сохраните.`);
}

export interface QuoteGroupText { name: string; section: string; comment: string }
export interface QuoteGroup extends QuoteGroupText {
  id: string;
  lineIds: string[];
  /** What the user saw when grouping: titles, sections, quantities and amounts. */
  confirmed: string;
}
export interface QuoteGroupIssue { groupId: string; kind: "changed" | "invalid"; message: string }

const clean = (value: string) => value.trim().replace(/\s+/g, " ");
const beforeCents = (line: Finance.EstimatePdfLineDTO) => Math.max(cents(line.originalPriceEUR ?? line.priceEUR), cents(line.priceEUR));

export function quoteGroupFingerprint(lines: Finance.EstimatePdfLineDTO[], lineIds: string[]): string {
  return JSON.stringify(lineIds.map(id => {
    const line = lines.find(item => item.id === id);
    return line ? [id, line.section, line.name, line.count, cents(line.priceEUR), beforeCents(line), line.discountType ?? null, line.discountValue ?? null, cents(line.costEUR)] : [id, null];
  }));
}

/** One shared discount keeps its label only if it reproduces the exact cents; otherwise the exact EUR difference. */
function groupDiscount(members: Finance.EstimatePdfLineDTO[], before: number, net: number, rsdRateToEUR: number): { discountType: Finance.DiscountType; discountValue: number } {
  if (before === net) return { discountType: "percent", discountValue: 0 };
  const exact = (discountType: Finance.DiscountType, discountValue: number) =>
    cents(amountAfterDiscountEUR(before / 100, discountType, discountValue, rsdRateToEUR)) === net ? { discountType, discountValue } : null;
  const priced = members.filter(line => beforeCents(line) > 0);
  const first = priced[0]!;
  let shared: ReturnType<typeof exact> = null;
  if (first.discountType === "percent" && priced.every(line => line.discountType === "percent" && line.discountValue === first.discountValue)) {
    shared = exact("percent", first.discountValue ?? 0);
  } else {
    const discounted = priced.filter(line => (line.discountValue ?? 0) > 0);
    const type = discounted[0]?.discountType;
    if (type && type !== "percent" && discounted.every(line => line.discountType === type)) {
      shared = exact(type, discounted.reduce((sum, line) => sum + cents(line.discountValue ?? 0), 0) / 100);
    }
  }
  return shared ?? { discountType: "fixed_eur", discountValue: (before - net) / 100 };
}

/** Overlays explicit groups on a copy of the lines. Any problem leaves that group's rows separate and is reported. */
export function applyQuoteGroups(lines: Finance.EstimatePdfLineDTO[], groups: QuoteGroup[], rsdRateToEUR: number): { lines: Finance.EstimatePdfLineDTO[]; issues: QuoteGroupIssue[] } {
  const byId = new Map(lines.map(line => [line.id, line]));
  const used = new Set<string>();
  const merged = new Map<string, Finance.EstimatePdfLineDTO>();
  const dropped = new Set<string>();
  const issues: QuoteGroupIssue[] = [];
  for (const group of groups) {
    const name = clean(group.name);
    const section = clean(group.section);
    const report = (kind: QuoteGroupIssue["kind"], message: string) => issues.push({ groupId: group.id, kind, message });
    const members = group.lineIds.flatMap(id => byId.get(id) ?? []);
    const overlap = group.lineIds.some(id => used.has(id));
    for (const id of group.lineIds) used.add(id);
    if (group.lineIds.length < 2 || new Set(group.lineIds).size !== group.lineIds.length) { report("invalid", "Выберите не меньше двух разных строк"); continue; }
    if (overlap) { report("invalid", "Строка уже входит в другую группу"); continue; }
    if (!name || !section) { report("invalid", "Укажите название и раздел группы"); continue; }
    if (members.length !== group.lineIds.length) { report("invalid", `Состав группы «${name}» изменился в смете. Разгруппируйте её и соберите заново.`); continue; }
    if (quoteGroupFingerprint(lines, group.lineIds) !== group.confirmed) { report("changed", `Строки группы «${name}» изменились. Подтвердите её заново или разгруппируйте.`); continue; }
    const before = members.reduce((sum, line) => sum + beforeCents(line), 0);
    const net = members.reduce((sum, line) => sum + cents(line.priceEUR), 0);
    const ids = new Set(group.lineIds);
    // The group takes the place of its first row in the document.
    const anchor = lines.find(line => ids.has(line.id))!.id;
    for (const id of ids) if (id !== anchor) dropped.add(id);
    merged.set(anchor, {
      id: group.id, section, name, count: "1", priceEUR: net / 100, originalPriceEUR: before / 100,
      ...groupDiscount(members, before, net, rsdRateToEUR),
      costEUR: members.reduce((sum, line) => sum + cents(line.costEUR), 0) / 100, comment: group.comment.trim(),
    });
  }
  return { lines: lines.flatMap(line => dropped.has(line.id) ? [] : [merged.get(line.id) ?? line]), issues };
}
