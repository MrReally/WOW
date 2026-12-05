import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useSession } from "../../app/session.ts";
import type { Operations } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useDeleteDraftDocument, useRestoreDocument, useWarehouseDocument, useWarehouseDocuments } from "../hooks/documents.ts";
import { DocumentLines } from "./DocumentLines.tsx";
import { DocumentEditor } from "../ui/DocumentEditor.tsx";
import { useReverseDocument } from "../hooks/documents.ts";
import "./documents.css";

export function DocumentsPage({ id }: { id?: string }) {
  const { t, dateTime } = useI18n();
  const [showDeleted, setShowDeleted] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { can } = useSession();
  const navigate = useNavigate();
  const remove = useDeleteDraftDocument();
  const restore = useRestoreDocument();
  const reverse = useReverseDocument();
  const [confirmReverse, setConfirmReverse] = useState(false);
  const query = useWarehouseDocuments(showDeleted, !id);
  const detail = useWarehouseDocument(id);
  const canEdit = (document: Operations.OperationDocumentDTO) => can("warehouse.issue", "warehouse.catalog.manage") && (document.kind === "issue" || document.kind === "return") && (document.status === "draft" || document.status === "posted");
  const kind = (value: Operations.OperationDocumentKind) => t(({ issue: "bo2.issue", return: "bo2.returnDoc", transfer: "bo2.transfer", inventory: "bo2.inventoryDoc" } as const)[value]);
  const status = (value: Operations.OperationDocumentStatus) => t(({ draft: "bo2.draft", posted: "bo2.posted", reversed: "bo2.deletedDoc" } as const)[value]);
  if (id ? detail.isLoading : query.isLoading) return <p>{t("bo2.loading")}…</p>;
  if (id ? detail.isError : query.isError) return <p>{t("bo2.requestFailed")} <button type="button" onClick={() => void (id ? detail.refetch() : query.refetch())}>{t("bo2.retry")}</button></p>;
  const docs = query.data?.items ?? [];
  const selected = id ? detail.data : undefined;
  if (id) return <section className="bo2-documents"><Link to="/backoffice-v2/warehouse?tab=documents">← {t("bo2.back")}</Link>{selected ? <><h1>{selected.number}</h1><p>{kind(selected.kind)} · {status(selected.status)} · {t("bo2.version")} {selected.version}</p><p>{dateTime(selected.documentAt)}</p>{selected.payload.note && <p>{selected.payload.note}</p>}{canEdit(selected) ? <DocumentEditor key={`${selected.id}:${selected.version}`} document={selected} /> : <DocumentLines document={selected} />}{can("warehouse.issue", "warehouse.catalog.manage") && selected.status === "posted" && (!confirmReverse ? <button type="button" onClick={() => setConfirmReverse(true)}>{t("bo2.delete")}</button> : <div className="bo2-confirm"><span>Удалить проведённый документ? Единицы вернутся в прежнее состояние.</span><button type="button" onClick={() => setConfirmReverse(false)}>{t("bo2.cancel")}</button><button type="button" disabled={reverse.isPending} onClick={() => reverse.mutate(selected.id, { onSuccess: () => navigate("/backoffice-v2/warehouse?tab=documents") })}>{t("bo2.delete")}</button></div>)}{can("warehouse.issue", "warehouse.catalog.manage") && selected.status === "draft" && (!confirmDelete ? <button type="button" onClick={() => setConfirmDelete(true)}>{t("bo2.delete")}</button> : <div className="bo2-confirm"><span>{t("bo2.deleteDraftConfirm")}</span><button type="button" onClick={() => setConfirmDelete(false)}>{t("bo2.cancel")}</button><button type="button" disabled={remove.isPending} onClick={() => remove.mutate(selected.id, { onSuccess: () => navigate("/backoffice-v2/warehouse?tab=documents") })}>{t("bo2.delete")}</button></div>)}{can("warehouse.issue", "warehouse.catalog.manage") && selected.status === "reversed" && (selected.kind === "issue" || selected.kind === "return") && <button type="button" disabled={restore.isPending} onClick={() => restore.mutate(selected.id, { onSuccess: document => navigate(`/backoffice-v2/warehouse/documents/${document.id}`) })}>{t("bo2.restore")}</button>}</> : <p>{t("bo2.noDocuments")}</p>}</section>;
  const shown = docs;
  return <section className="bo2-documents"><h1>{t("bo2.documents")}</h1><label><input type="checkbox" checked={showDeleted} onChange={event => setShowDeleted(event.target.checked)} /> {t("bo2.showDeleted")} · {query.data?.deletedCount ?? 0}</label>
    <table><thead><tr><th>{t("bo2.number")}</th><th>{t("bo2.kind")}</th><th>{t("bo2.date")}</th><th>{t("bo2.status")}</th></tr></thead><tbody>{shown.map(doc => <tr key={doc.id}><td><Link to={`/backoffice-v2/warehouse/documents/${doc.id}`}>{doc.number}</Link></td><td>{kind(doc.kind)}</td><td>{dateTime(doc.documentAt)}</td><td>{status(doc.status)}</td></tr>)}</tbody></table>{shown.length === 0 && <p>{t("bo2.noDocuments")}</p>}</section>;
}




