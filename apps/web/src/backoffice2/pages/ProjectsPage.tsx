import { Link } from "react-router-dom";
import { StageBar } from "../ui/StageBar.tsx";
import { useReadOnlyProjects } from "../hooks/projects.ts";
import { useProjectSearch } from "../../lib/useProjectSearch.ts";
import { useI18n } from "../../app/i18n.tsx";
import { useClients, useProjectVenues } from "../../features/projects/hooks.ts";
import "./documents.css";

export function ProjectsPage({ id }: { id?: string }) {
  const { t, dateRange, projectStatusLabel } = useI18n();
  const projects = useReadOnlyProjects();
  const clients = useClients();
  const venues = useProjectVenues();
  const search = useProjectSearch(projects.data ?? [], venues.data ?? [], clients.data ?? []);
  if (projects.isLoading) return <p>{t("bo2.loading")}…</p>;
  if (projects.isError) return <p>{t("bo2.requestFailed")} <button type="button" onClick={() => void projects.refetch()}>{t("bo2.retry")}</button></p>;
  const rows = projects.data ?? [];
  const clientName = (clientId: string) => clients.data?.find(client => client.id === clientId)?.name ?? "";
  const venueName = (venueId: string | null) => venueId ? (venues.data?.find(venue => venue.id === venueId)?.name ?? "—") : t("bo2.noVenue");
  const selected = id ? rows.find(project => project.id === id) : undefined;
  if (id) return <section className="bo2-documents"><Link to="/backoffice-v2/projects">← {t("bo2.back")}</Link>{selected ? <><h1>{selected.name}</h1><p>{clientName(selected.clientId)} · {venueName(selected.venueId)} · {dateRange(selected.startsAt, selected.endsAt)}</p><p>{projectStatusLabel[selected.status]}</p>{selected.note && <p>{selected.note}</p>}</> : <p>{t("bo2.noProjects")}</p>}</section>;
  return <section className="bo2-documents"><h1>{t("bo2.projects")}</h1><input type="search" aria-label={t("bo2.search")} placeholder={t("bo2.search")} value={search.query} onChange={event => search.setQuery(event.target.value)} /><table><thead><tr><th>{t("bo2.projectName")}</th><th>{t("bo2.projectDates")}</th><th>{t("bo2.venue")}</th><th>{t("bo2.status")}</th><th>{t("bo2.stage")}</th></tr></thead><tbody>{search.filteredProjects.map(project => <tr key={project.id}><td><Link to={`/backoffice-v2/projects/${project.id}`}>{project.name}</Link><br /><small>{clientName(project.clientId)}</small></td><td>{dateRange(project.startsAt, project.endsAt)}</td><td>{venueName(project.venueId)}</td><td>{projectStatusLabel[project.status]}</td><td><StageBar stage={project.operationStage} draft={project.status === "draft"} /></td></tr>)}</tbody></table>{search.filteredProjects.length === 0 && <p>{t("bo2.noProjects")}</p>}</section>;
}






