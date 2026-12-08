import { useMemo, useState } from "react";
import type { Operations } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useReservations } from "../../features/projects/hooks.ts";
import { useModels, useUnits } from "../../features/warehouse/hooks.ts";
import { isoFromLocal, toLocalInput } from "../../lib/datetime.ts";
import { useDocumentHistory, usePostDocument, useReviseDocument, useUpdateDocument } from "../hooks/documents.ts";
import { Button, Pill } from "./index.tsx";
import "./document-editor.css";

type Editable = Extract<Operations.OperationPayload, { kind: "issue" | "return" }>;
const unitsOf = (payload: Editable) => payload.kind === "issue" ? payload.unitIds : payload.returnedUnitIds;

/** Pure: what a new version changes compared to the posted one. */
export function selectionDelta(before: string[], after: string[]) {
  const was = new Set(before), is = new Set(after);
  return { added: after.filter(id => !was.has(id)), removed: before.filter(id => !is.has(id)) };
}

/** Draft documents are edited and posted; posted ones get a new version that moves only the difference. */
export function DocumentEditor({ document }: { document: Operations.OperationDocumentDTO }) {
  const { t, dateTime } = useI18n();
  const payload = document.payload as Editable;
  const posted = document.status === "posted";
  const reservations = useReservations(payload.projectId);
  const units = useUnits({ includeArchived: true });
  const models = useModels(true);
  const history = useDocumentHistory(document.id);
  const update = useUpdateDocument(), post = usePostDocument(), revise = useReviseDocument();
  const original = unitsOf(payload);
  const [selected, setSelected] = useState<string[]>(original);
  const [note, setNote] = useState(payload.note ?? "");
  const [at, setAt] = useState(toLocalInput(document.documentAt));
  const [quantities, setQuantities] = useState<number[]>((payload.quantityLines ?? []).map(line => line.qty));
  const [error, setError] = useState("");
  const candidates = useMemo(() => {
    if (payload.kind === "return") return payload.expectedUnitIds;
    const planned = (Array.isArray(reservations.data) ? reservations.data : []).filter(item => !payload.reservationId || item.id === payload.reservationId).flatMap(item => item.resolvedUnitIds);
    const earlier = (Array.isArray(history.data) ? history.data : []).flatMap(item => item.payload.kind === "issue" && item.payload.projectId === payload.projectId ? item.payload.unitIds : []);
    return [...new Set([...original, ...planned, ...earlier])];
  }, [payload, reservations.data, history.data, original]);
  const unitLabel = (id: string) => { const unit = (units.data ?? []).find(item => item.id === id); const model = unit && (models.data ?? []).find(item => item.id === unit.modelId); return unit ? `${model?.name ?? "—"} · ${unit.serial ?? unit.assetTag}` : id.slice(0, 8); };
  const delta = selectionDelta(original, selected);
  const nextPayload = (): Editable => {
    const quantityLines = (payload.quantityLines ?? []).map((line, index) => ({ ...line, qty: quantities[index] ?? line.qty })).filter(line => line.qty > 0);
    const base = { ...payload, note: note.trim() || null, ...(payload.quantityLines ? { quantityLines } : {}) };
    return payload.kind === "issue" ? { ...base, kind: "issue", unitIds: selected } as Editable : { ...base, kind: "return", returnedUnitIds: selected } as Editable;
  };
  const dirty = delta.added.length + delta.removed.length > 0 || note.trim() !== (payload.note ?? "") || at !== toLocalInput(document.documentAt) || quantities.some((qty, index) => qty !== payload.quantityLines?.[index]?.qty);
  const busy = update.isPending || post.isPending || revise.isPending;
  const fail = (reason: unknown) => setError(reason instanceof Error ? reason.message : t("bo2.requestFailed"));
  const save = () => { setError(""); update.mutate({ id: document.id, payload: nextPayload(), documentAt: isoFromLocal(at) }, { onError: fail }); };
  const savePost = async () => { setError(""); try { await update.mutateAsync({ id: document.id, payload: nextPayload(), documentAt: isoFromLocal(at) }); await post.mutateAsync(document.id); } catch (reason) { fail(reason); } };
  const saveVersion = () => { setError(""); revise.mutate({ id: document.id, payload: nextPayload(), documentAt: isoFromLocal(at), expectedVersion: document.version }, { onError: fail }); };
  return <section className="bo2-doc-editor" aria-label="Редактирование документа">
    <h2>{posted ? "Новая версия" : "Черновик"}</h2>
    <div className="bo2-doc-grid">
      <label>Дата документа<input type="datetime-local" value={at} onChange={event => setAt(event.target.value)} /></label>
      <label>Комментарий<input value={note} maxLength={500} onChange={event => setNote(event.target.value)} /></label>
    </div>
    <h3>{payload.kind === "issue" ? "Выдаётся" : "Возвращается"}</h3>
    <ul className="bo2-doc-units">{candidates.map(id => <li key={id}><label><input type="checkbox" checked={selected.includes(id)} onChange={event => setSelected(event.target.checked ? [...selected, id] : selected.filter(item => item !== id))} />{unitLabel(id)}</label></li>)}</ul>
    {candidates.length === 0 && <p>Нет единиц для выбора</p>}
    {(payload.quantityLines ?? []).length > 0 && <><h3>Количественные позиции</h3><ul className="bo2-doc-units">{(payload.quantityLines ?? []).map((line, index) => <li key={`${line.modelId}-${index}`}><label>{(models.data ?? []).find(model => model.id === line.modelId)?.name ?? "—"}<input type="number" min={0} aria-label={`Количество ${index + 1}`} value={quantities[index] ?? line.qty} onChange={event => setQuantities(quantities.map((qty, position) => position === index ? Number(event.target.value) : qty))} /></label></li>)}</ul></>}
    {posted && dirty && <p className="bo2-doc-delta" role="status">Изменится только разница: {delta.added.length ? `добавится ${delta.added.length}` : "ничего не добавится"}, {delta.removed.length ? `снимется ${delta.removed.length}` : "ничего не снимется"}</p>}
    {error && <p role="alert" className="bo2-doc-error">{error}</p>}
    <div className="bo2-doc-actions">
      {posted ? <Button variant="primary" disabled={!dirty || busy} onClick={saveVersion}>Сохранить новую версию</Button> : <><Button disabled={!dirty || busy} onClick={save}>Сохранить</Button><Button variant="primary" disabled={busy} onClick={() => void savePost()}>Провести</Button></>}
    </div>
    <h3>История версий</h3>
    <ol className="bo2-doc-history">{(Array.isArray(history.data) ? history.data : []).map(item => <li key={item.id}><Pill tone={item.action === "reversed" ? "risk" : item.action === "posted" ? "ok" : "mute"}>{({ created: "создан", edited: "изменён", posted: "проведён", reversed: "удалён" } as const)[item.action]}</Pill> v{item.version} · {dateTime(item.createdAt)}</li>)}</ol>
  </section>;
}
