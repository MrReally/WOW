import { useState } from "react";
import { useEquipmentModels, useEquipmentModelAvailability } from "../../features/projects/hooks.ts";
import { useSession } from "../../app/session.ts";
import { useI18n } from "../../app/i18n.tsx";
import "./resources.css";

function localValue(date: Date) {
  const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, 16);
}
export function ResourcesPage() {
  const { t } = useI18n();
  const { can } = useSession();
  const [from, setFrom] = useState(() => localValue(new Date()));
  const [to, setTo] = useState(() => localValue(new Date(Date.now() + 86400_000)));
  const [selected, setSelected] = useState<string[]>([]);
  const models = useEquipmentModels();
  const choices = (models.data ?? []).filter(model => selected.includes(model.id));
  const valid = !!from && !!to && Number.isFinite(Date.parse(from)) && Number.isFinite(Date.parse(to)) && Date.parse(from) < Date.parse(to);
  const allowed = can("projects.reservation.manage", "warehouse.issue", "apex.view");
  const availability = useEquipmentModelAvailability(allowed && valid ? choices : [], valid ? new Date(from).toISOString() : "", valid ? new Date(to).toISOString() : "");
  return <div className="bo2-resources">
    <div className="bo2-resources-toolbar"><select aria-label={t("bo2.addModel")} value="" onChange={event => { if (event.target.value) setSelected(ids => [...ids, event.target.value]); }}><option value="">+ {t("bo2.addModel")}</option>{(models.data ?? []).filter(model => !selected.includes(model.id)).map(model => <option key={model.id} value={model.id}>{[model.manufacturer, model.name].filter(Boolean).join(" ")}</option>)}</select>
      <label>{t("bo2.pickup")} <input type="datetime-local" value={from} onChange={event => setFrom(event.target.value)} /></label><label>{t("bo2.return")} <input type="datetime-local" value={to} onChange={event => setTo(event.target.value)} /></label></div>
    {!valid ? <p>{t("bo2.periodInvalid")}</p> : !allowed ? <p>{t("bo2.accessNeeded")}</p> : models.isLoading ? <p>{t("bo2.loading")}…</p> : models.isError || availability.isError ? <p>{t("bo2.requestFailed")}</p> : choices.length === 0 ? <p>{t("bo2.noModels")}</p> : <div className="bo2-resource-list">{choices.map(model => {
      const row = availability.data?.[model.id];
      return <article className="bo2-resource" key={model.id}><div><strong>{[model.manufacturer, model.name].filter(Boolean).join(" ")}</strong><button type="button" aria-label={`${t("bo2.remove")} ${model.name}`} onClick={() => setSelected(ids => ids.filter(id => id !== model.id))}>×</button></div>{row ? <><p><b>{row.free}</b> {t("bo2.available")}</p><small>{t("bo2.total")}: {row.total}</small></> : <p>{t("bo2.loading")}…</p>}</article>;
    })}</div>}
  </div>;
}

