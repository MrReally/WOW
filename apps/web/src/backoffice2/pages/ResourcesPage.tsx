import { useState, type UIEvent } from "react";
import { useEquipmentModels } from "../../features/projects/hooks.ts";
import { useSelectionAvailability, validSelection } from "../hooks/availability.ts";
import { ResourceTrack } from "./ResourceTrack.tsx";
import { ResourceDetails } from "./ResourceDetails.tsx";
import { ResourceCalendar } from "./ResourceCalendar.tsx";
import type { TimelineBooking } from "./ResourceTimeline.tsx";
import { isoFromLocal, toLocalInput } from "../../lib/datetime.ts";
import { useI18n } from "../../app/i18n.tsx";
import "./resources.css";

type Selection = { id: number; name: string; selected: string[]; mode: "any" | "all"; quantity: number; mix: boolean; quantities: Record<string, number> };
const newSelection = (id: number, mode: Selection["mode"]): Selection => ({ id, name: "", selected: [], mode, quantity: 1, mix: false, quantities: {} });
function asIso(value: string) {
  try { const result = isoFromLocal(value); return toLocalInput(result) === value ? result : ""; }
  catch { return ""; }
}
export function ResourcesPage() {
  const { t } = useI18n();
  const [from, setFrom] = useState(() => toLocalInput(new Date().toISOString()));
  const [to, setTo] = useState(() => toLocalInput(new Date(Date.now() + 86400_000).toISOString()));
  const [view, setView] = useState<"timeline" | "calendar">("timeline");
  const [month, setMonth] = useState(() => toLocalInput(new Date().toISOString()).slice(0, 7));
  const [lines, setLines] = useState<Selection[]>(() => [newSelection(1, "any")]);
  const [activeId, setActiveId] = useState(1);
  const [nextId, setNextId] = useState(2);
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null);
  const [booking, setBooking] = useState<{ lineId: number; modelId: string; entry: TimelineBooking } | null>(null);
  const active = lines.find(line => line.id === activeId) ?? lines[0]!;
  const distinctModels = new Set(lines.flatMap(line => line.selected));
  const update = (apply: (line: Selection) => Selection) => setLines(current => current.map(line => line.id === active.id ? apply(line) : line));
  const addLine = (mode: Selection["mode"]) => { setLines(current => [...current, newSelection(nextId, mode)]); setActiveId(nextId); setNextId(value => value + 1); };
  const models = useEquipmentModels();
  const choices = (models.data ?? []).filter(model => active.selected.includes(model.id));
  const fromIso = asIso(from), toIso = asIso(to);
  const valid = !!fromIso && !!toIso && Date.parse(fromIso) < Date.parse(toIso) && Date.parse(toIso) - Date.parse(fromIso) <= 366 * 86400_000;
  const durationMinutes = valid ? Math.floor((Date.parse(toIso) - Date.parse(fromIso)) / 60_000) : 0;
  const days = Math.floor(durationMinutes / 1440), hours = Math.floor((durationMinutes % 1440) / 60), minutes = durationMinutes % 60;
  const duration = [days ? `${days} ${t("bo2.durationDays")}` : "", hours ? `${hours} ${t("bo2.durationHours")}` : "", minutes ? `${minutes} ${t("bo2.durationMinutes")}` : ""].filter(Boolean).join(" ");
  const validQuantity = active.mode === "any" ? Number.isInteger(active.quantity) && active.quantity > 0 : choices.every(model => Number.isInteger(active.quantities[model.id] ?? 1) && (active.quantities[model.id] ?? 1) > 0);
  const availability = useSelectionAvailability(lines, valid ? fromIso : "", valid ? toIso : "");
  const monthParts = /^(\d{4})-(\d{2})$/.exec(month);
  const monthYear = monthParts ? Number(monthParts[1]) : 0, monthNumber = monthParts ? Number(monthParts[2]) : 0;
  const validMonth = monthYear >= 1900 && monthYear <= 9998 && monthNumber >= 1 && monthNumber <= 12;
  const monthStart = validMonth ? isoFromLocal(`${month}-01T00:00`) : "";
  const monthEndKey = validMonth ? new Date(Date.UTC(monthYear, monthNumber, 1)).toISOString().slice(0, 10) : "";
  const monthEnd = monthEndKey ? isoFromLocal(`${monthEndKey}T00:00`) : "";
  const calendarAvailability = useSelectionAvailability(lines, monthStart, monthEnd, view === "calendar");
  const selectionResult = availability.data?.get(active.id);
  const selectedModel = choices.find(model => model.id === selectedModelId) ?? choices[0];
  const selectedAvailability = selectionResult?.models.find(model => model.modelId === selectedModel?.id);
  const bookingList = booking && selectedAvailability ? selectedAvailability.breakdown[({ booking: "bookings", tentative: "tentative", reserve: "reserves" } as const)[booking.entry.kind]] : [];
  const currentBooking = booking && bookingList.find(row => row.projectId === booking.entry.row.projectId && row.startsAt === booking.entry.row.startsAt && row.endsAt === booking.entry.row.endsAt && row.qty === booking.entry.row.qty);
  const selectedBooking = booking && currentBooking && booking.lineId === active.id && booking.modelId === selectedModel?.id ? { kind: booking.entry.kind, row: currentBooking } : undefined;
  const summarize = (line: Selection) => {
    if (!validSelection(line)) return t("bo2.amountInvalid");
    const result = availability.data?.get(line.id);
    if (!result) return valid && availability.isFetching ? `${t("bo2.loading")}…` : t("bo2.noData");
    if (result.ok === null) return t("bo2.noData");
    const ids = result.ok ? result.fits : result.blocking;
    const names = ids.map(id => (models.data ?? []).find(model => model.id === id)).filter(model => model !== undefined).map(model => [model.manufacturer, model.name].filter(Boolean).join(" "));
    return `${result.ok ? t("bo2.fits") : t("bo2.notEnough")}${names.length ? `: ${names.join(", ")}` : ""}`;
  };
  const syncTracks = (event: UIEvent<HTMLDivElement>) => {
    const source = event.target;
    if (!(source instanceof HTMLElement) || !source.classList.contains("bo2-resource-track-scroll")) return;
    event.currentTarget.querySelectorAll<HTMLElement>(".bo2-resource-track-scroll").forEach(track => {
      if (track !== source && Math.abs(track.scrollLeft - source.scrollLeft) > 1) track.scrollLeft = source.scrollLeft;
    });
  };
  return <div className="bo2-resources">
    <div className="bo2-resources-toolbar"><select aria-label={t("bo2.addModel")} disabled={active.selected.length >= 40} value="" onChange={event => { const id = event.target.value; if (id) update(line => ({ ...line, selected: [...line.selected, id] })); }}><option value="">+ {t("bo2.addModel")}</option>{(models.data ?? []).filter(model => !active.selected.includes(model.id)).map(model => <option key={model.id} value={model.id} disabled={distinctModels.size >= 40 && !distinctModels.has(model.id)}>{[model.manufacturer, model.name].filter(Boolean).join(" ")}</option>)}</select>
      <label>{t("bo2.pickup")} <input type="datetime-local" value={from} onChange={event => setFrom(event.target.value)} /></label><label>{t("bo2.return")} <input type="datetime-local" value={to} onChange={event => setTo(event.target.value)} /></label>{valid && <span className="bo2-duration" aria-label={t("bo2.duration")}>{duration}</span>}<div className="bo2-resource-views" role="group" aria-label={t("bo2.view")}><button type="button" aria-pressed={view === "timeline"} onClick={() => setView("timeline")}>{t("bo2.timeline")}</button><button type="button" aria-pressed={view === "calendar"} onClick={() => { if (from.slice(0, 7)) setMonth(from.slice(0, 7)); setView("calendar"); }}>{t("bo2.calendar")}</button><button type="button" disabled>{t("bo2.mapSoon")}</button></div></div>
    <div className="bo2-selection-lines"><strong>{t("bo2.selection")}</strong>{lines.map((line, index) => { const result = availability.data?.get(line.id); return <button key={line.id} type="button" className="bo2-selection-line" aria-pressed={active.id === line.id} onClick={() => setActiveId(line.id)}><strong>{line.name.trim() || `${t("bo2.selectionLine")} ${index + 1}`}</strong><span>{line.mode === "any" ? t("bo2.anyModel") : t("bo2.allModels")} · {line.selected.length}</span>{line.selected.length > 0 && <span className={result?.ok === true ? "is-fit" : result?.ok === false ? "is-blocked" : ""}>{summarize(line)}</span>}</button>; })}<div className="bo2-selection-add"><button type="button" disabled={lines.length >= 40} onClick={() => addLine("any")}>+ {t("bo2.anyModel")}</button><button type="button" disabled={lines.length >= 40} onClick={() => addLine("all")}>+ {t("bo2.bundle")}</button></div>{lines.length > 1 && <button type="button" onClick={() => { const remaining = lines.filter(line => line.id !== active.id); setLines(remaining); setActiveId(remaining[0]!.id); }}>{t("bo2.removeSelection")}</button>}</div>
    <div className="bo2-selection"><label>{t("bo2.selectionName")} <input type="text" maxLength={100} value={active.name} onChange={event => { const name = event.target.value; update(line => ({ ...line, name })); }} /></label><div role="group" aria-label={t("bo2.selection")}><button type="button" aria-pressed={active.mode === "any"} onClick={() => update(line => ({ ...line, mode: "any" }))}>{t("bo2.anyModel")}</button><button type="button" aria-pressed={active.mode === "all"} onClick={() => update(line => ({ ...line, mode: "all" }))}>{t("bo2.allModels")}</button></div>{active.mode === "any" && <><label>{t("bo2.required")} <input type="number" min="1" value={active.quantity} onChange={event => { const quantity = Number(event.target.value); update(line => ({ ...line, quantity })); }} /></label><label><input type="checkbox" checked={active.mix} onChange={event => { const mix = event.target.checked; update(line => ({ ...line, mix })); }} /> {t("bo2.mix")}</label></>}{selectionResult && <span>{selectionResult.ok === null ? t("bo2.noData") : selectionResult.ok ? t("bo2.fits") : t("bo2.notEnough")}</span>}</div>
    {view === "calendar" && active.mode === "all" && <div className="bo2-selection">{choices.map(model => <label key={model.id}>{model.name} <input type="number" min="1" aria-label={`${t("bo2.required")} ${model.name}`} value={active.quantities[model.id] ?? 1} onChange={event => { const quantity = Number(event.target.value); update(line => ({ ...line, quantities: { ...line.quantities, [model.id]: quantity } })); }} /></label>)}</div>}
    {!validQuantity ? <p>{t("bo2.amountInvalid")}</p> : !valid ? <p>{t("bo2.periodInvalid")}</p> : models.isLoading ? <p>{t("bo2.loading")}…</p> : models.isError || availability.isError ? <p>{t("bo2.requestFailed")}</p> : choices.length === 0 ? <p>{t("bo2.noModels")}</p> : <div className="bo2-resource-layout">{view === "calendar" ? <ResourceCalendar month={month} onMonthChange={setMonth} line={active} result={calendarAvailability.data?.get(active.id)} from={fromIso} to={toIso} loading={calendarAvailability.isFetching} error={calendarAvailability.isError} onRangeChange={(nextFrom, nextTo) => { setFrom(nextFrom); setTo(nextTo); }} /> : <div className="bo2-resource-list" onScrollCapture={syncTracks}>{choices.map(model => {
      const row = selectionResult?.models.find(value => value.modelId === model.id);
      return <article className="bo2-resource" key={model.id}><div><button className="bo2-resource-model" type="button" aria-pressed={selectedModel?.id === model.id} onClick={() => setSelectedModelId(model.id)}>{[model.manufacturer, model.name].filter(Boolean).join(" ")}</button><button type="button" aria-label={`${t("bo2.remove")} ${model.name}`} onClick={() => update(line => ({ ...line, selected: line.selected.filter(id => id !== model.id) }))}>×</button></div>{active.mode === "all" && <label>{t("bo2.required")} <input type="number" min="1" aria-label={`${t("bo2.required")} ${model.name}`} value={active.quantities[model.id] ?? 1} onChange={event => { const quantity = Number(event.target.value); update(line => ({ ...line, quantities: { ...line.quantities, [model.id]: quantity } })); }} /></label>}{row ? <>{row.promisable === null ? <p>{t("bo2.noData")}</p> : <p><b>{row.promisable}</b> {t("bo2.available")}</p>}<small>{t("bo2.total")}: {row.breakdown.catalog} · {t("bo2.repair")}: {row.breakdown.repair ?? "—"} · сейчас: {row.breakdown.availableNow ?? "—"} · на период: {row.breakdown.plannedAvailable ?? "—"} · после запроса: {row.breakdown.availableAfterRequest ?? "—"}</small>{row.breakdown.reason && <small role="status">{row.breakdown.reason}</small>}<ResourceTrack model={row} from={fromIso} to={toIso} onRangeChange={(nextFrom, nextTo) => { setFrom(nextFrom); setTo(nextTo); }} onBookingSelect={entry => { setSelectedModelId(model.id); setBooking({ lineId: active.id, modelId: model.id, entry }); }} /></> : <p>{t("bo2.loading")}…</p>}</article>;
    })}</div>}{selectedModel && <ResourceDetails model={selectedModel} availability={selectedAvailability} from={fromIso} to={toIso} selectedBooking={selectedBooking} onCloseBooking={() => setBooking(null)} />}</div>}
  </div>;
}












