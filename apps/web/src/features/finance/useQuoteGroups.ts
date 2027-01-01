import { useCallback, useMemo, useState } from "react";
import type { Finance } from "@sever/contracts";
import { applyQuoteGroups, quoteGroupFingerprint, type QuoteGroup, type QuoteGroupText } from "./quotePresentation.ts";

/** Unsaved grouping of the document being prepared. It lives only in this screen until a version is saved. */
export function useQuoteGroups(lines: Finance.EstimatePdfLineDTO[], rsdRateToEUR: number) {
  const [groups, setGroups] = useState<QuoteGroup[]>([]);
  const result = useMemo(() => applyQuoteGroups(lines, groups, rsdRateToEUR), [lines, groups, rsdRateToEUR]);
  /** Returns the reason when the group cannot be created. */
  const add = (lineIds: string[], text: QuoteGroupText): string => {
    const group: QuoteGroup = { ...text, id: `group-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`, lineIds, confirmed: quoteGroupFingerprint(lines, lineIds) };
    const problem = applyQuoteGroups(lines, [...groups, group], rsdRateToEUR).issues.find(issue => issue.groupId === group.id);
    if (problem) return problem.message;
    setGroups(current => [...current, group]);
    return "";
  };
  const confirm = (id: string) => setGroups(current => current.map(group => group.id === id ? { ...group, confirmed: quoteGroupFingerprint(lines, group.lineIds) } : group));
  const undo = (id: string) => setGroups(current => current.filter(group => group.id !== id));
  const clear = useCallback(() => setGroups([]), []);
  return { groups, lines: result.lines, issues: result.issues, add, confirm, undo, clear };
}
