import { useMemo, useState } from "react";
import type { Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { authenticatedFetch } from "../../lib/api.ts";
import { useInvoiceCompanySettings, useInvoiceVersions } from "../../features/finance/hooks.ts";
import { Button } from "../ui/index.tsx";
import { InvoicePdfPreview, invoicePdfRequest } from "./InvoicePdfPreview.tsx";
import "./project-print.css";

export function ProjectPrintTab({ project }: { project: Projects.ProjectDTO }) {
  const { t } = useI18n();
  const { can } = useSession();
  const versions = useInvoiceVersions(project.id, can("finance.view"));
  const company = useInvoiceCompanySettings();
  const version = useMemo(() => [...(versions.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0], [versions.data]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!can("finance.view")) return <div className="bo2-project-tab"><p>{t("bo2.est.noAccess")}</p></div>;
  if (versions.isError) return <div className="bo2-project-tab"><p>{t("bo2.est.loadFailed")}</p></div>;
  if (versions.isLoading) return <div className="bo2-project-tab"><p>{t("bo2.est.loading")}</p></div>;
  if (!version) return <div className="bo2-project-tab"><p>{t("bo2.prop.empty")}</p></div>;

  const download = async () => {
    setError("");
    setBusy(true);
    try {
      const response = await authenticatedFetch(`/api/projects/${project.id}/invoice/pdf`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(invoicePdfRequest(version, company.data)) });
      const filename = (response.headers.get("Content-Disposition") ?? "").match(/filename="([^"]+)"/)?.[1] ?? "estimate.pdf";
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url; link.download = filename; document.body.appendChild(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch { setError(t("bo2.print.failed")); } finally { setBusy(false); }
  };

  return <div className="bo2-print">
    <div className="bo2-print-bar"><span>{t("bo2.print.format")}</span>{error && <span className="bo2-print-error" role="alert">{error}</span>}<Button disabled={busy} onClick={() => void download()}>{busy ? t("bo2.print.preparing") : t("bo2.print.download")}</Button></div>
    <div className="bo2-print-pages" aria-label="Предпросмотр A4">
      {Array.from({ length: Math.max(1, Math.ceil(version.lines.length / 28)) }, (_, page) => <article className="bo2-print-page" key={page}>
        <header><strong>{project.name} · {version.number}</strong><span>{version.documentTitle}</span><small>{version.date} · {version.place} · {version.clientName}</small></header>
        <div className="bo2-print-table-head"><span>Позиция</span><span>Кол.</span><span>Срок</span><span>Сумма, €</span></div>
        {version.lines.slice(page * 28, page * 28 + 28).map(line => <div className="bo2-print-row" key={line.id}><span>{line.name}</span><span>{line.count}</span><span>{line.comment || "—"}</span><span>{new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(line.priceEUR)}</span></div>)}
        {page === Math.ceil(version.lines.length / 28) - 1 && <div className="bo2-print-total">Итого: {new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(version.totalEUR)} €</div>}
        {page > 0 && <div className="bo2-print-continuation">Продолжение таблицы</div>}<footer>стр. {page + 1} из {Math.max(1, Math.ceil(version.lines.length / 28))}</footer>
      </article>)}
    </div>
    <div className="bo2-print-document"><InvoicePdfPreview projectId={project.id} version={version} company={company.data} /></div>
  </div>;
}
