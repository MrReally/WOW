import { useMemo, useState } from "react";
import type { Finance, Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { useInvoiceVersions } from "../../features/finance/hooks.ts";
import { groupRows } from "../hooks/estimateMath.ts";
import { ProposalCreate } from "./ProposalCreate.tsx";
import "./project-proposal.css";

const amountIn = (eur: number, version: Finance.InvoiceVersionDTO) => version.currency === "EUR" || !version.rateToEUR ? eur : eur / version.rateToEUR;
const format = (value: number) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(value);

/** Read-only view of the stored invoice / commercial-proposal versions (snapshots). */
export function ProjectProposalTab({ project, client = "", venue = "" }: { project: Projects.ProjectDTO; client?: string; venue?: string }) {
  const { t } = useI18n();
  const { can } = useSession();
  const versions = useInvoiceVersions(project.id, can("finance.view"));
  const [pickedId, setPickedId] = useState<string | null>(null);
  const list = useMemo(() => [...(versions.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [versions.data]);
  const version = list.find(item => item.id === pickedId) ?? list[0];

  if (!can("finance.view")) return <div className="bo2-project-tab"><p>{t("bo2.est.noAccess")}</p></div>;
  if (versions.isError) return <div className="bo2-project-tab"><p>{t("bo2.est.loadFailed")}</p></div>;
  if (versions.isLoading) return <div className="bo2-project-tab"><p>{t("bo2.est.loading")}</p></div>;
  const creator = can("finance.manage") ? <ProposalCreate project={project} client={client} venue={venue} count={list.length} onCreated={created => setPickedId(created.id)} /> : null;
  if (!version) return <div className="bo2-project-tab"><p>{t("bo2.prop.empty")}</p>{creator}</div>;

  const groups = groupRows(version.lines, line => [line.section || "—"]);
  const sub = (eur: number) => format(amountIn(eur, version));
  const sum = (lines: Finance.EstimatePdfLineDTO[]) => lines.reduce((total, line) => total + line.priceEUR, 0);
  const symbol = version.currency === "EUR" ? "€" : version.currency;
  return <div className="bo2-proposal">
    <div className="bo2-proposal-bar">
      <div className="bo2-proposal-versions" role="tablist" aria-label={t("bo2.prop.versions")}>{list.map(item => <button type="button" role="tab" key={item.id} aria-selected={item.id === version.id} onClick={() => setPickedId(item.id)}>{item.number} · {item.date}</button>)}</div>
      <span className="bo2-proposal-spacer" />{creator}
    </div>
    <article className="bo2-proposal-paper" aria-label={t("bo2.prop.document")}>
      <header><div><strong>{version.company?.name || "SEVER"}</strong></div><div className="bo2-proposal-title"><strong>{version.number}</strong><span>{version.date}</span></div></header>
      <h2>{version.documentTitle || project.name}</h2>
      <p className="bo2-proposal-meta">{[version.place, version.clientName].filter(Boolean).join(" · ")}</p>
      {groups.map(group => <section key={group.key}>
        <h3><span>{group.key}</span><span>{sub(sum(group.rows))} {symbol}</span></h3>
        <table><tbody>{group.rows.map(line => <tr key={line.id}><td>{line.name}</td><td className="count">{line.count}</td><td className="price">{sub(line.priceEUR)}</td></tr>)}</tbody></table>
      </section>)}
      {version.totalDiscountValue > 0 && <p className="bo2-proposal-discount">{t("bo2.prop.discount")}: {version.totalDiscountType === "percent" ? `${version.totalDiscountValue}%` : `${format(version.totalDiscountValue)} ${version.totalDiscountType === "fixed_rsd" ? "RSD" : "€"}`}</p>}
      <footer><span>{t("bo2.prop.total")}</span><strong>{sub(version.totalEUR)} {symbol}</strong></footer>
    </article>
  </div>;
}
