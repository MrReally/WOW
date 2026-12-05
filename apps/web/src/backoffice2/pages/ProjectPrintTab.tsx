import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Finance, Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { authenticatedFetch } from "../../lib/api.ts";
import { useInvoiceCompanySettings, useInvoiceVersions } from "../../features/finance/hooks.ts";
import { groupRows } from "../hooks/estimateMath.ts";
import { paginate, type PrintBlock } from "../hooks/paginate.ts";
import { Button } from "../ui/index.tsx";
import "./project-print.css";

const PAGE = { width: 420, height: 594, pad: 30 };
const format = (value: number) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(value);

interface Item { id: string; kind: "group" | "row"; group: string; sum?: number; line?: Finance.EstimatePdfLineDTO }

export function ProjectPrintTab({ project }: { project: Projects.ProjectDTO }) {
  const { t } = useI18n();
  const { can } = useSession();
  const versions = useInvoiceVersions(project.id, can("finance.view"));
  const company = useInvoiceCompanySettings();
  const version = useMemo(() => [...(versions.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0], [versions.data]);
  const [heights, setHeights] = useState<Record<string, number> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const measure = useRef<HTMLDivElement>(null);

  const items: Item[] = useMemo(() => !version ? [] : groupRows(version.lines, line => [line.section || "—"]).flatMap(group => [
    { id: `g-${group.key}`, kind: "group" as const, group: group.key, sum: group.rows.reduce((total, line) => total + line.priceEUR, 0) },
    ...group.rows.map(line => ({ id: `r-${line.id}`, kind: "row" as const, group: group.key, line })),
  ]), [version]);

  // Real heights: lay every block out in an invisible copy of the page column and read it back.
  useLayoutEffect(() => {
    const root = measure.current;
    if (!root || !version) return;
    // Margins count too: a block takes its box plus the space around it (summing collapsed margins is conservative).
    const outer = (node: HTMLElement) => { const style = getComputedStyle(node); return node.getBoundingClientRect().height + parseFloat(style.marginTop) + parseFloat(style.marginBottom); };
    const read = () => setHeights(Object.fromEntries([...root.querySelectorAll<HTMLElement>("[data-measure]")].map(node => [node.dataset.measure!, outer(node)])));
    read();
    void document.fonts?.ready.then(read);
  }, [version, items]);

  const pages = useMemo(() => {
    if (!heights) return null;
    const blocks: PrintBlock[] = items.map(item => ({ id: item.id, kind: item.kind, height: heights[item.id] ?? 20 }));
    const inner = PAGE.height - PAGE.pad * 2;
    const chrome = (heights.__top ?? 0) + (heights.__foot ?? 0) + (heights.__head ?? 0);
    return paginate(blocks, inner - chrome - (heights.__title ?? 0), inner - chrome - (heights.__cont ?? 0), heights.__total ?? 0);
  }, [heights, items]);

  if (!can("finance.view")) return <div className="bo2-project-tab"><p>{t("bo2.est.noAccess")}</p></div>;
  if (versions.isError) return <div className="bo2-project-tab"><p>{t("bo2.est.loadFailed")}</p></div>;
  if (versions.isLoading) return <div className="bo2-project-tab"><p>{t("bo2.est.loading")}</p></div>;
  if (!version) return <div className="bo2-project-tab"><p>{t("bo2.prop.empty")}</p></div>;

  const rate = version.currency === "EUR" ? 1 : version.rateToEUR ?? null;
  const show = (eur: number) => format(rate ? eur / rate : eur);
  const symbol = version.currency === "EUR" ? "€" : version.currency;
  const byId = new Map(items.map(item => [item.id, item]));

  const download = async () => {
    setError("");
    if (!rate) { setError(t("bo2.print.noRate")); return; }
    setBusy(true);
    try {
      const subtotal = version.lines.reduce((total, line) => total + line.priceEUR, 0);
      const body: Finance.EstimatePdfRequestDTO = {
        number: version.number, documentTitle: version.documentTitle, date: version.date, place: version.place, clientName: version.clientName,
        company: version.company ?? company.data ?? { name: "SEVER", requisites: "", phone: "", email: "", telegram: "", website: "", logoDataUrl: null },
        lang: version.lang, currency: version.currency, rateToEUR: rate, note: version.note, lines: version.lines,
        totalDiscountEUR: Math.max(0, Math.round((subtotal - version.totalEUR) * 100) / 100), rentalPeriodDays: version.rentalPeriodDays,
        templateId: version.templateId, templateVersion: version.templateVersion,
      };
      const response = await authenticatedFetch(`/api/projects/${project.id}/invoice/pdf`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const filename = (response.headers.get("Content-Disposition") ?? "").match(/filename="([^"]+)"/)?.[1] ?? "estimate.pdf";
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url; link.download = filename;
      document.body.appendChild(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch { setError(t("bo2.print.failed")); } finally { setBusy(false); }
  };

  const head = <div className="bo2-print-head" data-measure="__head"><span>{t("bo2.print.position")}</span><span>{t("bo2.print.count")}</span><span>{t("bo2.print.sum")}, {symbol}</span></div>;
  const body = (item: Item) => item.kind === "group"
    ? <div className="bo2-print-group" key={item.id} data-measure={item.id}><span>{item.group}</span><span>{show(item.sum ?? 0)}</span></div>
    : <div className="bo2-print-row" key={item.id} data-measure={item.id}><span>{item.line!.name}</span><span className="nowrap">{item.line!.count}</span><span className="nowrap">{show(item.line!.priceEUR)}</span></div>;
  const top = <div className="bo2-print-top" data-measure="__top"><strong>SEVER</strong><span>{version.documentTitle || project.name} · {version.number}</span></div>;
  const total = <div className="bo2-print-total" data-measure="__total">{t("bo2.prop.total")}: {show(version.totalEUR)} {symbol}</div>;
  const title = <div className="bo2-print-title" data-measure="__title"><h4>{t("bo2.print.proposal")} {version.number}</h4><p>{[version.date, version.place, version.clientName].filter(Boolean).join(" · ")}</p></div>;

  return <div className="bo2-print">
    <div className="bo2-print-bar"><span>{t("bo2.print.format")}{pages ? ` · ${pages.length} ${t("bo2.print.pages")}` : ""}</span>{error && <span className="bo2-print-error" role="alert">{error}</span>}<Button disabled={busy} onClick={() => void download()}>{busy ? t("bo2.print.preparing") : t("bo2.print.download")}</Button></div>
    <div className="bo2-print-measure" ref={measure} aria-hidden="true" style={{ width: PAGE.width - PAGE.pad * 2 }}>{top}{title}{head}<div data-measure="__cont" className="bo2-print-cont">{t("bo2.print.continued")}</div><div data-measure="__foot" className="bo2-print-foot">{t("bo2.print.page")} 1 / 1</div>{items.map(body)}{total}</div>
    <div className="bo2-print-pages">{(pages ?? []).map((page, index) => <article className="bo2-print-page" key={index} aria-label={`${t("bo2.print.page")} ${index + 1}`} style={{ width: PAGE.width, height: PAGE.height, padding: PAGE.pad }}>
      {top}{index === 0 ? title : <div className="bo2-print-cont">{t("bo2.print.continued")}</div>}{head}
      {page.ids.map(id => byId.get(id)).filter((item): item is Item => !!item).map(body)}
      {index === pages!.length - 1 && total}
      <div className="bo2-print-foot">{t("bo2.print.page")} {index + 1} / {pages!.length}</div>
    </article>)}</div>
  </div>;
}
