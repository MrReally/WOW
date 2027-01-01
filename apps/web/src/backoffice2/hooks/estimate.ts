import { useEffect, useMemo, useState } from "react";
import type { Finance } from "@sever/contracts";
import { useFxRates, useProjectEstimateLines, useProjectEstimateSettings, useReplaceProjectEstimateLines } from "../../features/finance/hooks.ts";
import { useProjectInvoice } from "../../features/projects/hooks.ts";
import { estimateTotals, lineAmount, priceForFinalAmount, unitPrice, type EstimateRowInput } from "./estimateMath.ts";

export interface EstimateDraftRow extends EstimateRowInput {
  key: string;
  /** Present for rows already stored on the server. */
  id?: string;
  source: Finance.ProjectEstimateLineSource;
  sourceRefId: string | null;
  section: string;
  zone: string | null;
  dayKeys: string[] | null;
  isShared: boolean;
  name: string;
  comment: string;
  hidden: boolean;
  clientExcluded?: boolean;
}

const fromSaved = (line: Finance.ProjectEstimateLineDTO): EstimateDraftRow => ({
  key: line.id, id: line.id, source: line.source, sourceRefId: line.sourceRefId, section: line.section, zone: line.zone ?? null, dayKeys: line.dayKeys ?? null,
  isShared: line.isShared ?? false, name: line.name, qty: line.qty, priceEUR: line.priceEUR, costEUR: line.costEUR, discountType: line.discountType,
  discountValue: line.discountValue, comment: line.comment, hidden: line.hidden, clientExcluded: line.clientExcluded ?? false,
});

const fromDerived = (line: Finance.InvoiceLineDTO): EstimateDraftRow => ({
  key: `derived-${line.refId}`, source: line.source ?? (line.section === "Crew" ? "labor" : "equipment"), sourceRefId: line.refId, section: line.section, zone: null, dayKeys: null,
  isShared: false, name: line.label, qty: line.qty, priceEUR: line.amountEUR, costEUR: line.costEUR, discountType: "percent", discountValue: 0, comment: line.detail, hidden: false, clientExcluded: line.clientExcluded ?? false,
});

export type EstimateRowIssue = "name" | "qty" | "price" | "discount" | null;
export const rowIssue = (row: EstimateDraftRow): EstimateRowIssue => !row.name.trim() ? "name" : !(row.qty > 0) ? "qty" : row.priceEUR < 0 || row.costEUR < 0 ? "price" : row.discountValue < 0 || (row.discountType === "percent" && row.discountValue > 100) ? "discount" : null;

export function useEstimateEditor(projectId: string, enabled: boolean) {
  const lines = useProjectEstimateLines(projectId, enabled);
  const settings = useProjectEstimateSettings(projectId, enabled);
  const invoice = useProjectInvoice(projectId, enabled);
  const fx = useFxRates();
  const replace = useReplaceProjectEstimateLines(projectId);
  const [rows, setRows] = useState<EstimateDraftRow[] | null>(null);
  const [total, setTotal] = useState<{ type: Finance.DiscountType; value: number }>({ type: "percent", value: 0 });
  const [expectedLines, setExpectedLines] = useState<Finance.ExpectedEstimateLine[]>([]);
  const [baseline, setBaseline] = useState("");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const rsdRate = fx.data?.find(rate => rate.currency === "RSD")?.rateToEUR ?? 0;

  // Seed the draft once all sources arrived; later refetches never overwrite unsaved edits.
  useEffect(() => {
    if (rows || lines.isFetching || invoice.isFetching || !lines.data || !settings.data || !invoice.data) return;
    const saved = lines.data.map(fromSaved);
    const known = new Set(lines.data.flatMap(line => [line.id, line.sourceRefId ?? ""]));
    const missing = invoice.data.rentalLines.filter(line => !known.has(line.refId)).map(fromDerived);
    const seeded = [...saved, ...missing];
    setExpectedLines(lines.data.map(({ id, updatedAt }) => ({ id, updatedAt })));
    setRows(seeded);
    setTotal({ type: settings.data.totalDiscountType, value: settings.data.totalDiscountValue });
    setBaseline(JSON.stringify([seeded, settings.data.totalDiscountType, settings.data.totalDiscountValue]));
  }, [rows, lines.data, settings.data, invoice.data, lines.isFetching, invoice.isFetching]);

  const dirty = !!rows && (JSON.stringify([rows, total.type, total.value]) !== baseline || rows.some(row => !row.id));
  const costOf=(row:EstimateDraftRow)=>{
    const state=lines.data?.find(l=>l.id===row.id)?.manualCost;
    // Draft cost is still the plan. Once approved, use the server-calculated
    // effective amount (including any non-cash transport actuals); otherwise
    // preview the new plan conservatively alongside already recorded facts.
    return state&&(state.status==="confirmed"||state.status==="no_cost")?state.effectiveEUR:
      Math.max(row.costEUR,(state?.actualEUR??0)+(state?.transportNonCashEUR??0));
  };
  const totals = useMemo(() => estimateTotals((rows??[]).map(row=>({...row,costEUR:costOf(row)})), total, rsdRate), [rows,total,rsdRate,lines.data]);
  const invalid = !!rows && rows.some(row => rowIssue(row)) || (total.type === "percent" && total.value > 100);

  const update = (key: string, patch: Partial<EstimateDraftRow>) => setRows(current => current?.map(row => row.key === key ? { ...row, ...patch } : row) ?? current);
  const setAmount = (key: string, amount: number) => setRows(current => current?.map(row => row.key === key ? { ...row, ...priceForFinalAmount(amount, row, rsdRate) } : row) ?? current);
  const addManual = () => setRows(current => [...(current ?? []), { key: `manual-${Date.now()}`, source: "manual", sourceRefId: null, section: "Прочее", zone: null, dayKeys: null, isShared: false, name: "", qty: 1, priceEUR: 0, costEUR: 0, discountType: "percent", discountValue: 0, comment: "", hidden: false }]);
  const addRow = (row: Partial<EstimateDraftRow>) => setRows(current => [...(current ?? []), { key: `manual-${Date.now()}`, source: "manual", sourceRefId: null, section: "Прочее", zone: null, dayKeys: null, isShared: false, name: "", qty: 1, priceEUR: 0, costEUR: 0, discountType: "percent", discountValue: 0, comment: "", hidden: false, ...row }]);
  const removeRow = (key: string) => setRows(current => current?.flatMap(row => row.key !== key ? [row] : row.source === "manual" && row.costEUR === 0 && !lines.data?.find(line => line.id === row.id)?.manualCost ? [] : [{...row, clientExcluded: true}]) ?? current);

  async function save() {
    if (!rows || invalid) return;
    // Rows seeded from the invoice or typed in are written with the rest; the server rejects the write
    // if anybody changed the stored set since this editor loaded it (409), so no parallel edit is lost.
    await replace.mutateAsync({
      lines: rows.map(row => ({
        ...(row.id ? { id: row.id } : {}), source: row.source, sourceRefId: row.sourceRefId, section: row.section.trim() || "Прочее", name: row.name.trim(), qty: row.qty,
        priceEUR: row.priceEUR, costEUR: row.costEUR, discountType: row.discountType, discountValue: row.discountValue, comment: row.comment, hidden: row.hidden, clientExcluded: row.clientExcluded ?? false,
      })),
      settings: { totalDiscountType: total.type, totalDiscountValue: total.value },
      expectedLines,
    });
    setRows(null);
    setSavedAt(new Date());
  }
  const reload = async () => { setRows(null); await Promise.all([lines.refetch(), settings.refetch(), invoice.refetch()]); };

  return {
    rows, loading: !rows && !(lines.isError || settings.isError || invoice.isError), failed: lines.isError || settings.isError || invoice.isError,
    totals, total, setTotal, dirty, invalid, saving: replace.isPending, saveError: replace.error, savedAt,
    update, setAmount, addManual, addRow, removeRow, save, reload, rsdRate,
    storedLines: lines.data ?? [], costOf,
    amountOf: (row: EstimateDraftRow) => lineAmount(row, rsdRate),
    unitOf: (row: EstimateDraftRow) => unitPrice(lineAmount(row, rsdRate), row.qty),
  };
}
