import { projectGroups, statusGroups, type ProjectGroup } from "../hooks/projectGroups.ts";
import { Link } from "react-router-dom";
import { StageBar } from "../ui/StageBar.tsx";
import { useState } from "react";
import { projectSorts, type ProjectSort, useProjectPageSearch, useProjectReadOnly } from "../hooks/projects.ts";
import { useI18n } from "../../app/i18n.tsx";
import { useClients, useProjectVenues } from "../../features/projects/hooks.ts";
import { ProjectCreationActions } from "../ui/ProjectCreationActions.tsx";
import { ProjectListRow } from "./ProjectListRow.tsx";
import { useSession } from "../../app/session.ts";
import { ProjectDetailV2 } from "./ProjectDetailV2.tsx";
import "./documents.css";

export function ProjectsPage({ id }: { id?: string }) {
  const { t } = useI18n();
  const { can } = useSession();
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState<ProjectGroup>("all");
  const [sort, setSort] = useState<ProjectSort>(() => {
    const saved = localStorage.getItem("bo2.projects.sort");
    return projectSorts.find(value => value === saved) ?? "dateDesc";
  });
  const clients = useClients();
  const venues = useProjectVenues();
  const matchedVenueIds = search.trim() ? (venues.data ?? []).filter(venue => `${venue.name} ${venue.address ?? ""}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())).map(venue => venue.id).filter(id => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)).slice(0, 100) : [];
  const projects = useProjectPageSearch(search, matchedVenueIds, statusGroups[group], sort, !id);
  const detail = useProjectReadOnly(id);
  if (id ? detail.isLoading : projects.isLoading) return <p>{t("bo2.loading")}…</p>;
  if (id ? detail.isError : projects.isError && !projects.data) return <p>{t("bo2.requestFailed")} <button type="button" onClick={() => void (id ? detail.refetch() : projects.refetch())}>{t("bo2.retry")}</button></p>;
  const rows = projects.data?.pages.flatMap(page => page.items) ?? [];
  const clientName = (clientId: string) => clients.data?.find(client => client.id === clientId)?.name ?? "";
  const venueName = (venueId: string | null) => venueId ? (venues.data?.find(venue => venue.id === venueId)?.name ?? "—") : t("bo2.noVenue");
  const selected = id ? detail.data : undefined;
  if (id) return selected ? <ProjectDetailV2 project={selected} client={clientName(selected.clientId)} venue={venueName(selected.venueId)} /> : <p>{t("bo2.noProjects")}</p>;
  return <section className="bo2-documents"><h1 className="bo2-project-list-title">{t("bo2.projects")}</h1><div className="bo2-project-toolbar"><div className="bo2-project-filters" role="group" aria-label={t("bo2.status")}>
    {projectGroups.map(item => <button key={item.id} type="button" aria-pressed={group === item.id} onClick={() => setGroup(item.id)}>{t(item.label)}</button>)}
    <input type="search" aria-label={t("bo2.search")} placeholder="Название, клиент, площадка, дата" value={search} onChange={event => setSearch(event.target.value)} />
    <select aria-label={t("bo2.projectSort")} value={sort} onChange={event => {
      const value = event.target.value as ProjectSort;
      setSort(value);
      localStorage.setItem("bo2.projects.sort", value);
    }}>
      {projectSorts.map(value => <option key={value} value={value}>{t(`bo2.sort.${value}` as const)}</option>)}
    </select>
    </div><div className="bo2-project-toolbar-actions"><ProjectCreationActions /></div></div><div className="bo2-project-grid" role="table"><div className="bo2-project-head" role="row"><span role="columnheader">ПРОЕКТ</span><span role="columnheader">ДАТЫ</span><span role="columnheader">ПЛОЩАДКА</span><span role="columnheader">ОТВЕТСТВЕННЫЙ</span><span role="columnheader">СТАТУС</span><span role="columnheader">ЭТАП</span>{can("finance.view") && <span role="columnheader">СМЕТА</span>}<span role="columnheader"></span></div>{rows.map(project => <ProjectListRow key={project.id} project={project} client={clientName(project.clientId)} venue={venueName(project.venueId)} />)}</div>{rows.length === 0 && <p>{t("bo2.noProjects")}</p>}{projects.isFetchNextPageError && <p>{t("bo2.requestFailed")}</p>}{projects.hasNextPage && <button type="button" disabled={projects.isFetchingNextPage} onClick={() => void projects.fetchNextPage()}>{projects.isFetchingNextPage ? t("bo2.loading") : t("bo2.loadMore")}</button>}</section>;
}






