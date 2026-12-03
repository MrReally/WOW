import { useState } from "react";
import { Link } from "react-router-dom";
import type { Operations } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useWarehouseDocuments } from "../hooks/documents.ts";
import "./documents.css";

export function DocumentsPage({ id }: { id?: string }) {
  const { t, dateTime } = useI18n();
  const [showDeleted, setShowDeleted] = useState(false);
  const query = useWarehouseDocuments();
  const kind = (value: Operations.OperationDocumentKind) => t(({ issue: "bo2.issue", return: "bo2.returnDoc", transfer: "bo2.transfer", inventory: "bo2.inventoryDoc" } as const)[value]);
  const status = (value: Operations.OperationDocumentStatus) => t(({ draft: "bo2.draft", posted: "bo2.posted", reversed: "bo2.deletedDoc" } as const)[value]);
  if (query.isLoading) return <p>{t("bo2.loading")}…</p>;
  if (query.isError) return <p>{t("bo2.requestFailed")} <button type="button" onClick={() => void query.refetch()}>{t("bo2.retry")}</button></p>;
  const docs = query.data ?? [];
  const selected = id ? docs.find(doc => doc.id === id) : undefined;
  if (id) return <section className="bo2-documents"><Link to="/backoffice/warehouse?tab=documents">← {t("bo2.back")}</Link>{selected ? <><h1>{selected.number}</h1><p>{kind(selected.kind)} · {status(selected.status)} · {t("bo2.version")} {selected.version}</p><p>{dateTime(selected.documentAt)}</p>{selected.payload.note && <p>{selected.payload.note}</p>}</> : <p>{t("bo2.noDocuments")}</p>}</section>;
  const shown = docs.filter(doc => showDeleted || doc.status !== "reversed");
  return <section className="bo2-documents"><h1>{t("bo2.documents")}</h1><label><input type="checkbox" checked={showDeleted} onChange={event => setShowDeleted(event.target.checked)} /> {t("bo2.showDeleted")} · {docs.filter(doc => doc.status === "reversed").length}</label>
    <table><thead><tr><th>{t("bo2.number")}</th><th>{t("bo2.kind")}</th><th>{t("bo2.date")}</th><th>{t("bo2.status")}</th></tr></thead><tbody>{shown.map(doc => <tr key={doc.id}><td><Link to={`/backoffice/warehouse/documents/${doc.id}`}>{doc.number}</Link></td><td>{kind(doc.kind)}</td><td>{dateTime(doc.documentAt)}</td><td>{status(doc.status)}</td></tr>)}</tbody></table>{shown.length === 0 && <p>{t("bo2.noDocuments")}</p>}</section>;
}


