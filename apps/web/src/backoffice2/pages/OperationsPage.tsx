import { useState } from "react";
import { StageBar } from "../ui/StageBar.tsx";
import { useI18n } from "../../app/i18n.tsx";
import { useReadOnlyProjects } from "../hooks/projects.ts";
import "./today.css";

export function OperationsPage() {
  const { t, dateRange, projectStatusLabel } = useI18n();
  const query = useReadOnlyProjects(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  if (query.isLoading) return <p>{t("bo2.loading")}…</p>;
  if (query.isError) return <p>{t("bo2.requestFailed")} <button type="button" onClick={() => void query.refetch()}>{t("bo2.retry")}</button></p>;
  const projects = query.data ?? [];
  const selected = projects.find(project => project.id === selectedId);
  return <div className="bo2-today"><section><h1>{t("bo2.myOperations")}</h1>{projects.length ? <ul>{projects.map(project => <li key={project.id}><button type="button" onClick={() => setSelectedId(project.id)}>{project.name}</button><span>{dateRange(project.startsAt, project.endsAt)}</span></li>)}</ul> : <p>{t("bo2.noProjects")}</p>}</section><section>{selected ? <><h2>{selected.name}</h2><p>{projectStatusLabel[selected.status]}</p><StageBar stage={selected.operationStage} draft={selected.status === "draft"} /><p>{dateRange(selected.startsAt, selected.endsAt)}</p></> : <p>{t("bo2.selectProject")}</p>}</section></div>;
}


