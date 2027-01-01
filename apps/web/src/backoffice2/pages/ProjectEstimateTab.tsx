import { useMemo, useState } from "react";
import type { Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { ManualCostControl } from "../../features/finance/components/ManualCostControl.tsx";
import { DeliveryCalculator } from "../../features/projects/ProjectDetailPage.tsx";
import { useAssignments, usePeople, useContractorItems, useContractors } from "../../features/projects/hooks.ts";
import { ApiError } from "../../lib/api.ts";
import { dayLabel, dayList, groupRows, shortDate } from "../hooks/estimateMath.ts";
import { rowIssue, useEstimateEditor, type EstimateDraftRow } from "../hooks/estimate.ts";
import { Button, Segmented } from "../ui/index.tsx";
import "./project-estimate.css";

type Grouping = "category" | "day" | "zone" | "contractor";
const money = (value: number) => `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(value)} €`;
const money2 = (value: number) => new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(value);
const parse = (value: string) => Number(value.replace(",", "."));

export function ProjectEstimateTab({ project }: { project: Projects.ProjectDTO }) {
  const { t } = useI18n();
  const { can } = useSession();
  const canManage = can("finance.manage");
  const editor = useEstimateEditor(project.id, can("finance.view"));
  const contractorItems = useContractorItems(project.id);
  const contractors = useContractors();
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const assignments = useAssignments(project.id);
  const people = usePeople(can("people.view"));
  const crew = useMemo(() => { const ids = new Set((Array.isArray(assignments.data) ? assignments.data : []).map(item => item.userId)); return (Array.isArray(people.data) ? people.data : []).filter(user => ids.has(user.id)); }, [assignments.data, people.data]);
  const [grouping, setGrouping] = useState<Grouping>("category");
  const projectDays = useMemo(() => dayList(project.startsAt, project.endsAt), [project.startsAt, project.endsAt]);
  const contractorOf = (row: EstimateDraftRow) => {
    const item = row.source === "contractor" ? contractorItems.data?.find(entry => entry.id === row.sourceRefId) : undefined;
    return item ? contractors.data?.find(entry => entry.id === item.contractorId)?.name ?? t("bo2.est.contractors") : t("bo2.est.own");
  };
  const keysFor = (row: EstimateDraftRow): string[] => {
    if (grouping === "category") return [row.section || "—"];
    if (grouping === "zone") return [row.zone || t("bo2.est.wholeSite")];
    if (grouping === "contractor") return [contractorOf(row)];
    const days = row.dayKeys?.length ? row.dayKeys : projectDays;
    return days.length ? days : ["—"];
  };
  const visible = (editor.rows ?? []).filter(row => !row.hidden && !row.clientExcluded);
  const groups = groupRows(visible, keysFor);
  const groupLabel = (key: string) => grouping === "day" && /^\d{4}-/.test(key) ? shortDate(key) : key;
  const conflict = editor.saveError instanceof ApiError && editor.saveError.status === 409;

  if (!can("finance.view")) return <div className="bo2-project-tab"><p>{t("bo2.est.noAccess")}</p></div>;
  if (editor.failed) return <div className="bo2-project-tab"><p>{t("bo2.est.loadFailed")}</p></div>;
  if (editor.loading || !editor.rows) return <div className="bo2-project-tab"><p>{t("bo2.est.loading")}</p></div>;
  let counter = 0;
  return <div className="bo2-estimate">
    <div className="bo2-estimate-bar">
      <span className="bo2-estimate-label">{t("bo2.est.group")}</span>
      <Segmented label={t("bo2.est.group")} value={grouping} onChange={value => setGrouping(value as Grouping)} options={[{ value: "category", label: t("bo2.est.categories") }, { value: "day", label: t("bo2.est.days") }, { value: "zone", label: t("bo2.est.zones") }, { value: "contractor", label: t("bo2.est.contractors") }]} />
      {canManage && <Button small onClick={editor.addManual}>{t("bo2.est.add")}</Button>}
      {canManage && <Button small onClick={() => setDeliveryOpen(true)}>+ Доставка</Button>}
      {canManage && deliveryOpen && <DeliveryCalculator open={deliveryOpen} onClose={() => setDeliveryOpen(false)} venueId={project.venueId} people={crew} rsdRateToEUR={editor.rsdRate} onApply={(quote, vehicle, amountEUR) => editor.addRow({ section: "Доставка", name: "Доставка", priceEUR: amountEUR, costEUR: amountEUR, comment: `${vehicle.model} ${vehicle.plateNumber}${quote ? ` · ${quote.distanceKm} км · туда и обратно: ${quote.roundTrip ? "да" : "нет"}` : ""}` })} />}
      <span className="bo2-estimate-spacer" />
      {editor.savedAt && !editor.dirty && <span className="bo2-estimate-saved">{t("bo2.est.saved")} {editor.savedAt.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}</span>}
      {conflict && <span className="bo2-estimate-error" role="alert">{t("bo2.est.conflict")} <button type="button" onClick={() => void editor.reload()}>{t("bo2.est.reload")}</button></span>}
      {editor.saveError && !conflict && <span className="bo2-estimate-error" role="alert">{t("bo2.est.saveFailed")}</span>}
      {canManage && <Button variant="primary" small disabled={!editor.dirty || editor.invalid || editor.saving} onClick={() => void editor.save().catch(() => undefined)}>{editor.saving ? t("bo2.est.saving") : t("bo2.est.save")}</Button>}
    </div>
    <div className="bo2-estimate-scroll"><table className="bo2-estimate-table">
      <thead><tr><th>№</th><th>{t("bo2.est.col.name")}</th><th>{t("bo2.est.col.category")}</th><th>{t("bo2.est.col.zone")}</th><th>{t("bo2.est.col.days")}</th><th className="num">{t("bo2.est.col.qty")}</th><th className="num">{t("bo2.est.col.price")}</th><th className="num">{t("bo2.est.col.sum")}</th><th>{t("bo2.est.discount")}</th><th className="num">{t("bo2.est.col.cost")}</th><th className="num">{t("bo2.est.col.margin")}</th></tr></thead>
      <tbody>
        {groups.length === 0 && <tr><td colSpan={11} className="bo2-estimate-empty">{t("bo2.est.empty")}</td></tr>}
        {groups.map(group => {
          const sum = group.rows.reduce((total, row) => total + editor.amountOf(row), 0);
          const cost = group.rows.reduce((total, row) => total + editor.costOf(row), 0);
          return [<tr key={`g-${group.key}`} className="bo2-estimate-group"><td colSpan={7}><strong>{groupLabel(group.key)}</strong> <span>{group.rows.length} {t("bo2.est.pos")}</span></td><td className="num"><strong>{money(sum)}</strong></td><td /><td className="num">{money(cost)}</td><td className="num">{sum > 0 ? `${Math.round((sum - cost) / sum * 100)}%` : "—"}</td></tr>,
            ...group.rows.map(row => {
              counter += 1;
              const amount = editor.amountOf(row);
              const unit = editor.unitOf(row);
              const issue = rowIssue(row);
              const margin = amount > 0 ? Math.round((amount - editor.costOf(row)) / amount * 100) : null;
              const days = row.dayKeys?.length ? row.dayKeys : null;
              const saved=editor.storedLines.find(l=>l.id===row.id);
              return <tr key={`${group.key}-${row.key}`} className={issue ? "has-issue" : ""}>
                <td className="muted">{counter}</td>
                <td><div className="bo2-estimate-name">{canManage ? <input aria-label={t("bo2.est.col.name")} value={row.name} onChange={event => editor.update(row.key, { name: event.target.value })} /> : row.name}</div></td>
                <td>{canManage ? <input aria-label={t("bo2.est.col.category")} defaultValue={row.section} key={`s-${row.key}-${row.section}`} onBlur={event => { if (event.target.value !== row.section) editor.update(row.key, { section: event.target.value }); }} /> : row.section}</td>
                <td className="muted">{row.zone ?? t("bo2.est.wholeSite")}</td>
                <td className="muted bo2-estimate-days">{days ? dayLabel(days, projectDays) : t("bo2.est.allDays")}</td>
                <td className="num">{canManage ? <input className="num" inputMode="decimal" aria-label={t("bo2.est.col.qty")} aria-invalid={issue === "qty"} defaultValue={row.qty} key={`q-${row.key}-${row.qty}`} onBlur={event => editor.update(row.key, { qty: parse(event.target.value) || 0 })} /> : row.qty}</td>
                <td className="num muted">{unit == null ? "—" : money2(unit)}</td>
                <td className="num">{canManage ? <input className="num strong" inputMode="decimal" aria-label={t("bo2.est.col.sum")} defaultValue={amount} key={`a-${row.key}-${amount}`} onBlur={event => { const next = parse(event.target.value); if (Number.isFinite(next) && Math.abs(next - amount) > 0.004) editor.setAmount(row.key, next); }} /> : <strong>{money2(amount)}</strong>}</td>
                <td>{canManage ? <div className="bo2-estimate-discount"><input className="num" inputMode="decimal" aria-label={t("bo2.est.discount")} defaultValue={row.discountValue} key={`discount-${row.key}-${row.discountType}-${row.discountValue}`} onBlur={event => editor.update(row.key, { discountValue: Math.max(0, parse(event.target.value) || 0) })} /><select aria-label={t("bo2.est.discount")} value={row.discountType} onChange={event => editor.update(row.key, { discountType: event.target.value as EstimateDraftRow["discountType"] })}><option value="percent">%</option><option value="fixed_eur">€</option><option value="fixed_rsd">RSD</option></select></div> : row.discountValue > 0 ? `${row.discountValue}${row.discountType === "percent" ? "%" : row.discountType === "fixed_rsd" ? " RSD" : " €"}` : "—"}</td>
                <td className="num">{canManage ? <input className="num" inputMode="decimal" aria-label={t("bo2.est.col.cost")} defaultValue={row.costEUR} key={`c-${row.key}-${row.costEUR}`} onBlur={event => editor.update(row.key, { costEUR: Math.max(0, parse(event.target.value) || 0) })} /> : money2(row.costEUR)}{saved?.manualCost&&<ManualCostControl line={saved} disabled={editor.dirty}/>}</td>
                <td className={`num${margin != null && margin < 30 ? " is-low" : ""}`}>{margin == null ? "—" : `${margin}%`}{canManage && (row.source === "manual" || amount === 0) && <button type="button" className="bo2-estimate-remove" aria-label={t("bo2.est.remove")} onClick={() => editor.removeRow(row.key)}>×</button>}</td>
              </tr>;
            })];
        })}
      </tbody>
    </table></div>
    {editor.rows.some(row => !row.hidden && row.clientExcluded) && <details><summary>Исключено из счёта ({editor.rows.filter(row => !row.hidden && row.clientExcluded).length})</summary>{editor.rows.filter(row => !row.hidden && row.clientExcluded).map(row => <div key={row.key}>{row.name} · СС {money(editor.costOf(row))} {canManage && <Button small onClick={() => editor.update(row.key,{clientExcluded:false})}>Вернуть в счёт</Button>}{editor.storedLines.find(line=>line.id===row.id)?.manualCost && <ManualCostControl line={editor.storedLines.find(line=>line.id===row.id)!} disabled={editor.dirty}/>}</div>)}</details>}
    <div className="bo2-estimate-footer">
      <span>{editor.totals.rows} {t("bo2.est.rows")}</span>
      <span>{t("bo2.est.client")} <strong>{money(editor.totals.clientEUR)}</strong></span>
      <span>{t("bo2.est.costTotal")} <strong>{money(editor.totals.costEUR)}</strong></span>
      <span>{t("bo2.est.margin")} <strong>{editor.totals.marginPct == null ? "—" : `${editor.totals.marginPct}%`}</strong></span>
      <span className="bo2-estimate-spacer" />
      <label>{t("bo2.est.discount")}
        <input disabled={!canManage} className="num" inputMode="decimal" aria-label={t("bo2.est.discount")} defaultValue={editor.total.value} key={`d-${editor.total.type}-${editor.total.value}`} onBlur={event => editor.setTotal({ ...editor.total, value: Math.max(0, parse(event.target.value) || 0) })} />
        <select disabled={!canManage} value={editor.total.type} onChange={event => editor.setTotal({ ...editor.total, type: event.target.value as typeof editor.total.type })}><option value="percent">%</option><option value="fixed_eur">€</option><option value="fixed_rsd">RSD</option></select>
      </label>
    </div>
  </div>;
}
