import { useState } from "react";
import type { Finance } from "@sever/contracts";
import { useI18n } from "../../../app/i18n.tsx";

export function ProjectLink({ row, projects, pending, onSave, onCancel }: {
  row: Finance.TransactionDTO;
  projects: { id: string; name: string }[];
  pending: boolean;
  onSave: (input: Finance.ProjectLinkInput) => Promise<unknown>;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [project, setProject] = useState(row.projectId ?? "");
  const [mode, setMode] = useState(row.includedInEstimate ? "planned" : "extra");
  const [error, setError] = useState("");
  const expense = row.kind === "expense" && !!project;
  const included = expense && mode === "planned";
  const unchanged = project === (row.projectId ?? "") && included === !!row.includedInEstimate;
  async function save() {
    try {
      await onSave({ projectId: project || null, expectedProjectId: row.projectId,
        expectedUpdatedAt: row.updatedAt, includedInEstimate: included });
      onCancel();
    } catch (e) { setError(e instanceof Error ? e.message : t("bo2.fin.opActionError")); }
  }
  return <>
    <label>{t("bo2.fin.linkProject")}
      <select className="input" style={{ width: "100%", minWidth: 0 }} value={project} onChange={e => { setProject(e.target.value); setMode(""); }}>
        <option value="">{t("bo2.fin.noProject")}</option>
        {row.projectId && !projects.some(p => p.id === row.projectId) && <option value={row.projectId}>{row.projectId}</option>}
        {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </label>
    {expense && <label>{t("bo2.fin.costMode")}
      <select className="input" style={{ width: "100%" }} value={mode} onChange={e => setMode(e.target.value)}>
        <option disabled value="">—</option>
        <option value="planned">{t("bo2.fin.plannedCost")}</option>
        <option value="extra">{t("bo2.fin.extraCost")}</option>
      </select>
    </label>}
    <p>{t("bo2.fin.linkHint")}</p>
    {error && <p role="alert">{error}</p>}
    <button className="btn btn--primary" type="button" disabled={pending || unchanged || (expense && !mode)} onClick={() => void save()}>{t("bo2.fin.saveLink")}</button>
    <button className="btn btn--ghost" type="button" disabled={pending} onClick={onCancel}>{t("bo2.fin.opCancel")}</button>
  </>;
}
