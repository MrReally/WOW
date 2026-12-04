import { useState } from "react";
import { useEquipmentModels } from "../../features/projects/hooks.ts";
import { useSelectionAvailability } from "../hooks/availability.ts";
import { isoFromLocal, toLocalInput } from "../../lib/datetime.ts";
import { useI18n } from "../../app/i18n.tsx";
import "./resources.css";

function asIso(value: string) {
  try { const result = isoFromLocal(value); return toLocalInput(result) === value ? result : ""; }
  catch { return ""; }
}
export function ResourcesPage() {
  const { t, dateRange } = useI18n();
  const [from, setFrom] = useState(() => toLocalInput(new Date().toISOString()));
  const [to, setTo] = useState(() => toLocalInput(new Date(Date.now() + 86400_000).toISOString()));
  const [selected, setSelected] = useState<string[]>([]);
  const [mode, setMode] = useState<"any" | "all">("any");
  const [quantity, setQuantity] = useState(1);
  const [mix, setMix] = useState(false);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const models = useEquipmentModels();
  const choices = (models.data ?? []).filter(model => selected.includes(model.id));
  const fromIso = asIso(from), toIso = asIso(to);
  const valid = !!fromIso && !!toIso && Date.parse(fromIso) < Date.parse(toIso) && Date.parse(toIso) - Date.parse(fromIso) <= 366 * 86400_000;
  const validQuantity = mode === "any" ? Number.isInteger(quantity) && quantity > 0 : choices.every(model => Number.isInteger(quantities[model.id] ?? 1) && (quantities[model.id] ?? 1) > 0);
  const availability = useSelectionAvailability(valid ? choices.map(model => model.id) : [], valid ? fromIso : "", valid ? toIso : "", mode, quantity, mix, quantities);
  const selectionResult = availability.data?.lines[0];
  return <div className="bo2-resources">
    <div className="bo2-resources-toolbar"><select aria-label={t("bo2.addModel")} disabled={selected.length >= 40} value="" onChange={event => { if (event.target.value) setSelected(ids => [...ids, event.target.value]); }}><option value="">+ {t("bo2.addModel")}</option>{(models.data ?? []).filter(model => !selected.includes(model.id)).map(model => <option key={model.id} value={model.id}>{[model.manufacturer, model.name].filter(Boolean).join(" ")}</option>)}</select>
      <label>{t("bo2.pickup")} <input type="datetime-local" value={from} onChange={event => setFrom(event.target.value)} /></label><label>{t("bo2.return")} <input type="datetime-local" value={to} onChange={event => setTo(event.target.value)} /></label></div>
    {choices.length > 0 && <div className="bo2-selection"><strong>{t("bo2.selection")}</strong><div role="group" aria-label={t("bo2.selection")}><button type="button" aria-pressed={mode === "any"} onClick={() => setMode("any")}>{t("bo2.anyModel")}</button><button type="button" aria-pressed={mode === "all"} onClick={() => setMode("all")}>{t("bo2.allModels")}</button></div>{mode === "any" && <><label>{t("bo2.required")} <input type="number" min="1" value={quantity} onChange={event => setQuantity(Number(event.target.value))} /></label><label><input type="checkbox" checked={mix} onChange={event => setMix(event.target.checked)} /> {t("bo2.mix")}</label></>}{selectionResult && <span>{selectionResult.ok === null ? t("bo2.noData") : selectionResult.ok ? t("bo2.fits") : t("bo2.notEnough")}</span>}</div>}
    {!validQuantity ? <p>{t("bo2.amountInvalid")}</p> : !valid ? <p>{t("bo2.periodInvalid")}</p> : models.isLoading ? <p>{t("bo2.loading")}…</p> : models.isError || availability.isError ? <p>{t("bo2.requestFailed")}</p> : choices.length === 0 ? <p>{t("bo2.noModels")}</p> : <div className="bo2-resource-list">{choices.map(model => {
      const row = availability.data?.lines[0]?.models.find(value => value.modelId === model.id);
      return <article className="bo2-resource" key={model.id}><div><strong>{[model.manufacturer, model.name].filter(Boolean).join(" ")}</strong><button type="button" aria-label={`${t("bo2.remove")} ${model.name}`} onClick={() => setSelected(ids => ids.filter(id => id !== model.id))}>×</button></div>{mode === "all" && <label>{t("bo2.required")} <input type="number" min="1" aria-label={`${t("bo2.required")} ${model.name}`} value={quantities[model.id] ?? 1} onChange={event => setQuantities(current => ({ ...current, [model.id]: Number(event.target.value) }))} /></label>}{row?.promisable === null ? <p>{t("bo2.noData")}</p> : row ? <><p><b>{row.promisable}</b> {t("bo2.available")}</p><small>{t("bo2.total")}: {row.breakdown.catalog} · {t("bo2.repair")}: {row.breakdown.repair ?? "—"}</small><div className="bo2-resource-days">{row.byDay.map(day => <div key={day.from} title={dateRange(day.from, day.to)}><span>{dateRange(day.from, day.to)}</span><b>{day.promisable ?? "—"}</b></div>)}</div></> : <p>{t("bo2.loading")}…</p>}</article>;
    })}</div>}
  </div>;
}



