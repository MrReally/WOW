import { useMemo, useState } from "react";
import type { Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { useFxRates, useInvoiceCompanySettings, useInvoiceVersions, useProjectEstimateLines, useProjectEstimateSettings, useReplaceProjectEstimateLines } from "../../features/finance/hooks.ts";
import { amountAfterDiscountEUR } from "@sever/contracts";
import { ProposalCreate } from "./ProposalCreate.tsx";
import { InvoicePdfPreview } from "./InvoicePdfPreview.tsx";
import "./project-proposal.css";

/** Read-only view of the stored invoice / commercial-proposal versions (snapshots). */
export function ProjectProposalTab({ project, client = "", venue = "" }: { project: Projects.ProjectDTO; client?: string; venue?: string }) {
  const { t } = useI18n();
  const { can } = useSession();
  const versions = useInvoiceVersions(project.id, can("finance.view"));
  const company = useInvoiceCompanySettings();
  const fx = useFxRates();
  const estimateLines = useProjectEstimateLines(project.id, can("finance.view"));
  const estimateSettings = useProjectEstimateSettings(project.id, can("finance.view"));
  const replaceEstimateLines = useReplaceProjectEstimateLines(project.id);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [selectedLineIds, setSelectedLineIds] = useState<string[]>([]);
  const [mergeName, setMergeName] = useState("");
  const [mergeOpen, setMergeOpen] = useState(false);
  const list = useMemo(() => [...(versions.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [versions.data]);
  const version = list.find(item => item.id === pickedId) ?? list[0];

  if (!can("finance.view")) return <div className="bo2-project-tab"><p>{t("bo2.est.noAccess")}</p></div>;
  if (versions.isError) return <div className="bo2-project-tab"><p>{t("bo2.est.loadFailed")}</p></div>;
  if (versions.isLoading) return <div className="bo2-project-tab"><p>{t("bo2.est.loading")}</p></div>;
  const creator = can("finance.manage") ? <ProposalCreate project={project} client={client} venue={venue} count={list.length} onCreated={created => setPickedId(created.id)} /> : null;
  if (!version) return <div className="bo2-project-tab"><p>{t("bo2.prop.empty")}</p>{creator}</div>;

  const visibleEstimateLines = (estimateLines.data ?? []).filter(line => !line.hidden);
  const selectedLines = visibleEstimateLines.filter(line => selectedLineIds.includes(line.id));
  const rsdRate = fx.data?.find(rate => rate.currency === "RSD")?.rateToEUR ?? 0;
  const selectedPrice = selectedLines.reduce((sum, line) => sum + amountAfterDiscountEUR(line.priceEUR, line.discountType, line.discountValue, rsdRate), 0);
  const selectedCost = selectedLines.reduce((sum, line) => sum + line.costEUR, 0);
  const merge = () => {
    const name = mergeName.trim();
    if (!name || selectedLines.length < 2 || !estimateSettings.data) return;
    const selected = new Set(selectedLineIds);
    const lines = (estimateLines.data ?? []).flatMap(line => {
      if (!selected.has(line.id)) return [{ id: line.id, source: line.source, sourceRefId: line.sourceRefId, section: line.section, zone: line.zone, dayKeys: line.dayKeys, isShared: line.isShared, name: line.name, qty: line.qty, priceEUR: line.priceEUR, costEUR: line.costEUR, discountType: line.discountType, discountValue: line.discountValue, comment: line.comment, hidden: line.hidden }];
      return line.source === "manual" ? [] : [{ id: line.id, source: line.source, sourceRefId: line.sourceRefId, section: line.section, zone: line.zone, dayKeys: line.dayKeys, isShared: line.isShared, name: line.name, qty: line.qty, priceEUR: line.priceEUR, costEUR: line.costEUR, discountType: line.discountType, discountValue: line.discountValue, comment: line.comment, hidden: true }];
    });
    const section = selectedLines.every(line => line.section === selectedLines[0]?.section) ? selectedLines[0]!.section : "Услуги";
    replaceEstimateLines.mutate({ lines: [...lines, { source: "manual", sourceRefId: null, section, name, qty: 1, priceEUR: selectedPrice, costEUR: selectedCost, discountType: "percent", discountValue: 0, comment: "", hidden: false }], settings: { totalDiscountType: estimateSettings.data.totalDiscountType, totalDiscountValue: estimateSettings.data.totalDiscountValue }, expectedLines: (estimateLines.data ?? []).map(line => ({ id: line.id, updatedAt: line.updatedAt })) }, {
      onSuccess: () => { setSelectedLineIds([]); setMergeName(""); setMergeOpen(false); },
    });
  };

  return <div className="bo2-proposal">
    <div className="bo2-proposal-bar">
      <div className="bo2-proposal-versions" role="tablist" aria-label={t("bo2.prop.versions")}>{list.map(item => <button type="button" role="tab" key={item.id} aria-selected={item.id === version.id} onClick={() => setPickedId(item.id)}>{item.number} · {item.date}</button>)}</div>
      <span className="bo2-proposal-spacer" />{creator}
    </div>
    {can("finance.manage") && <section className="bo2-proposal-merge">
      <div><strong>Объединить строки для КП</strong><span>Выбрано: {selectedLines.length} · сумма {new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(selectedPrice)} €</span></div>
      <button type="button" disabled={selectedLines.length < 2} onClick={() => { setMergeOpen(true); if (!mergeName) setMergeName(selectedLines.map(line => line.name).join(" + ")); }}>Объединить</button>
      {mergeOpen && <div className="bo2-proposal-merge-form"><input autoFocus value={mergeName} onChange={event => setMergeName(event.target.value)} placeholder="Новое название для клиента" /><button type="button" disabled={!mergeName.trim() || replaceEstimateLines.isPending} onClick={merge}>{replaceEstimateLines.isPending ? "Сохраняем…" : "Сохранить объединение"}</button><button type="button" onClick={() => setMergeOpen(false)}>Отмена</button></div>}
      <div className="bo2-proposal-merge-lines">{visibleEstimateLines.map(line => <label key={line.id}><input type="checkbox" checked={selectedLineIds.includes(line.id)} onChange={event => setSelectedLineIds(ids => event.target.checked ? [...ids, line.id] : ids.filter(id => id !== line.id))} /><span>{line.name} · {new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(amountAfterDiscountEUR(line.priceEUR, line.discountType, line.discountValue, rsdRate))} €</span></label>)}</div>
    </section>}
    <article className="bo2-proposal-paper" aria-label={t("bo2.prop.document")}><div className="bo2-proposal-accessible"><h2>{version.documentTitle}</h2><p>{version.note}</p>{version.lines.map(line => <div key={line.id}><strong>{line.name}</strong> · {line.count} · {new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(line.priceEUR)} €</div>)}{version.totalDiscountValue > 0 && <p>Скидка: {version.totalDiscountValue}{version.totalDiscountType === "percent" ? "%" : " €"}</p>}<strong>{new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(version.totalEUR)} €</strong></div><InvoicePdfPreview projectId={project.id} version={version} company={company.data} /></article>
  </div>;
}
