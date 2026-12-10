import { useMemo, useState } from "react";
import type { Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { useInvoiceVersions } from "../../features/finance/hooks.ts";
import { ProposalCreate } from "./ProposalCreate.tsx";
import { InvoicePdfPreview } from "./InvoicePdfPreview.tsx";
import { useInvoiceCompanySettings } from "../../features/finance/hooks.ts";
import "./project-proposal.css";

/** Read-only view of the stored invoice / commercial-proposal versions (snapshots). */
export function ProjectProposalTab({ project, client = "", venue = "" }: { project: Projects.ProjectDTO; client?: string; venue?: string }) {
  const { t } = useI18n();
  const { can } = useSession();
  const versions = useInvoiceVersions(project.id, can("finance.view"));
  const company = useInvoiceCompanySettings();
  const [pickedId, setPickedId] = useState<string | null>(null);
  const list = useMemo(() => [...(versions.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [versions.data]);
  const version = list.find(item => item.id === pickedId) ?? list[0];

  if (!can("finance.view")) return <div className="bo2-project-tab"><p>{t("bo2.est.noAccess")}</p></div>;
  if (versions.isError) return <div className="bo2-project-tab"><p>{t("bo2.est.loadFailed")}</p></div>;
  if (versions.isLoading) return <div className="bo2-project-tab"><p>{t("bo2.est.loading")}</p></div>;
  const creator = can("finance.manage") ? <ProposalCreate project={project} client={client} venue={venue} count={list.length} onCreated={created => setPickedId(created.id)} /> : null;
  if (!version) return <div className="bo2-project-tab"><p>{t("bo2.prop.empty")}</p>{creator}</div>;

  return <div className="bo2-proposal">
    <div className="bo2-proposal-bar">
      <div className="bo2-proposal-versions" role="tablist" aria-label={t("bo2.prop.versions")}>{list.map(item => <button type="button" role="tab" key={item.id} aria-selected={item.id === version.id} onClick={() => setPickedId(item.id)}>{item.number} · {item.date}</button>)}</div>
      <span className="bo2-proposal-spacer" />{creator}
    </div>
    <article className="bo2-proposal-paper" aria-label={t("bo2.prop.document")}><InvoicePdfPreview projectId={project.id} version={version} company={company.data} /></article>
  </div>;
}
