import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useMyProjects, useOperationVenues } from "../../features/operations/hooks.ts";
import { OperationsProjectPage } from "../../features/operations/OperationsProjectPage.tsx";
import { projectRecencyTime } from "../../features/projects/projectList.ts";
import { LegacyApp } from "../ui/LegacyApp.tsx";
import { Pill } from "../ui/index.tsx";
import { StageBar } from "../ui/StageBar.tsx";
import "./operations.css";

/** Project id from `/backoffice-v2/operations/projects/:id`, or null for the list. */
export const operationsProjectId = (pathname: string) => /^\/backoffice-v2\/operations\/projects\/([^/]+)\/?$/.exec(pathname)?.[1] ?? null;

const isLive = (project: Projects.ProjectDTO) => {
  const now = Date.now();
  return !!project.startsAt && !!project.endsAt && (project.status === "in_progress" || project.status === "confirmed") && Date.parse(project.startsAt) <= now && Date.parse(project.endsAt) >= now;
};
const order = (a: Projects.ProjectDTO, b: Projects.ProjectDTO) => {
  const aDone = a.status === "completed", bDone = b.status === "completed";
  if (aDone !== bDone) return aDone ? 1 : -1;
  if (aDone && bDone) return projectRecencyTime(b) - projectRecencyTime(a);
  return (a.startsAt ? Date.parse(a.startsAt) : Number.POSITIVE_INFINITY) - (b.startsAt ? Date.parse(b.startsAt) : Number.POSITIVE_INFINITY);
};

/** My operations: the list on the left, the full turnover flow (checklists, pickup, mount, show, return) of the chosen project on the right. */
export function OperationsPage() {
  const { t, dateRange, projectStatusLabel } = useI18n();
  const navigate = useNavigate();
  const routeId = operationsProjectId(useLocation().pathname);
  const projects = useMyProjects();
  const venues = useOperationVenues();
  const [query, setQuery] = useState("");
  if (projects.isLoading) return <p>{t("bo2.loading")}…</p>;
  if (projects.isError || !Array.isArray(projects.data)) return <p>{t("bo2.requestFailed")} <button type="button" onClick={() => void projects.refetch()}>{t("bo2.retry")}</button></p>;
  const all = projects.data.filter(project => project.status !== "cancelled").slice().sort(order);
  const venueName = (id: string | null) => (Array.isArray(venues.data) ? venues.data.find(venue => venue.id === id)?.name : undefined) ?? "";
  const needle = query.trim().toLocaleLowerCase();
  const list = needle ? all.filter(project => `${project.name} ${venueName(project.venueId)} ${project.startsAt ?? ""}`.toLocaleLowerCase().includes(needle)) : all;
  const selectedId = routeId ?? (all.find(isLive) ?? all.find(project => project.startsAt && Date.parse(project.startsAt) > Date.now() && project.status !== "completed") ?? all[0])?.id ?? null;
  return <div className="bo2-ops">
    <aside className="bo2-ops-list" aria-label={t("bo2.ops.mine")}>
      <input type="search" aria-label={t("bo2.ops.search")} placeholder={t("bo2.ops.search")} value={query} onChange={event => setQuery(event.target.value)} />
      <h2>{t("bo2.ops.mine")}</h2>
      {list.length === 0 ? <p>{query ? t("bo2.ops.nothingFound") : t("bo2.ops.empty")}</p> : <ul>{list.map(project => <li key={project.id}>
        <button type="button" className={project.id === selectedId ? "is-selected" : ""} aria-current={project.id === selectedId ? "true" : undefined} onClick={() => navigate(`/backoffice-v2/operations/projects/${project.id}`)}>
          <span className="bo2-ops-row"><strong>{project.name}</strong>{project.status === "completed" && <Pill tone="ok">{projectStatusLabel[project.status]}</Pill>}</span>
          <small>{dateRange(project.startsAt, project.endsAt)}{venueName(project.venueId) ? ` · ${venueName(project.venueId)}` : ""}</small>
          <StageBar stage={project.operationStage} draft={project.status === "draft"} />
        </button></li>)}</ul>}
    </aside>
    <section className="bo2-ops-main">{selectedId ? <LegacyApp><OperationsProjectPage key={selectedId} projectId={selectedId} /></LegacyApp> : <p>{t("bo2.ops.pick")}</p>}</section>
  </div>;
}