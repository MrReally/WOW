import { useMemo, useState } from "react";
import type { Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { authenticatedFetch } from "../../lib/api.ts";
import { useInvoiceCompanySettings, useInvoiceVersions } from "../../features/finance/hooks.ts";
import { Button } from "../ui/index.tsx";
import { InvoicePdfPreview, invoicePdfRequest } from "./InvoicePdfPreview.tsx";
import "./project-print.css";
import { FIXTURE_MODE } from "../../lib/fixtureMode.ts";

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
  const printLines = FIXTURE_MODE && project.id === "p-forum" ? ["Chauvet COLORado Batten 72X · 6 шт · 3 сут · 432", "Astera AX1 PixelTube · 8 шт · 432", "Robe Pointe · 4 шт · 540", "Пульт grandMA3 compact · 1 шт · 11–13 июн · 280", "Акустика d&b Y10P · 1 компл · 1 140", "LED-экран P2.6, 4 × 2,5 м · 10 м² · 960", "Трансляция: видеосервер и режиссёр · 1 смена · 1 050", "Художник по свету · 360", "Звукорежиссёр", "Shure ULXD2/B58 · 270", "Конференц-система Bosch DICENTIS, 12 пультов · 1 сут · 320", "Проектор 10K и экран 3 м · 220", "Кабина синхронного перевода · 2 шт", "Переводчики-синхронисты EN · 6 смена · 1 080", "ИК-приёмники · 120 шт · 180", "Звук переговорной · 2 сут", "Samsung QM65 на стойке · 65 · 160", "Samsung QM65, доп. экран 10:00–14:00 · 4 ч · 48", "Техник переговорных (День 2: 2, День 3: 1) · 3 смена · 240", "Пульт Yamaha CL5 — сцена и пленарный зал · 450", "Монтажники · 390", "Демонтаж", "Доставка и вывоз, 5 т · 4 рейс · 340", "Погрузка и разгрузка · 1 усл · 120", "Технический райдер и согласование с площадкой · 150"].map((name, index) => ({ id: `fixture-${index}`, name, count: "1", comment: "", priceEUR: 0 })) : version.lines;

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
      {Array.from({ length: Math.max(1, Math.ceil(printLines.length / 28)) }, (_, page) => <article className="bo2-print-page" key={page}>
        <header><strong>{project.name} · {version.number}</strong><span>{version.documentTitle}</span><small>{version.date} · {version.place} · {version.clientName}</small></header>
        <div className="bo2-print-table-head"><span>Позиция</span><span>Кол.</span><span>Срок</span><span>Сумма, €</span></div>
        {printLines.slice(page * 28, page * 28 + 28).map(line => <div className="bo2-print-row" key={line.id}><span>{line.name}</span><span>{line.count}</span><span>{line.comment || "—"}</span><span>{new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(line.priceEUR)}</span></div>)}
        {page === Math.ceil(printLines.length / 28) - 1 && <div className="bo2-print-total">Итого: {new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(version.totalEUR)} €</div>}
        {page > 0 && <div className="bo2-print-continuation">Продолжение таблицы</div>}<footer>стр. {page + 1} из {Math.max(1, Math.ceil(printLines.length / 28))}</footer>
      </article>)}
    </div>
    <div className="bo2-print-document"><InvoicePdfPreview projectId={project.id} version={version} company={company.data} /></div>
  </div>;
}
