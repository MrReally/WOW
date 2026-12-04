import { Link } from "react-router-dom";
import { StageBar } from "../ui/StageBar.tsx";
import { useState } from "react";
import { useProjectPageSearch, useProjectReadOnly } from "../hooks/projects.ts";
import type { Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useClients, useProjectVenues } from "../../features/projects/hooks.ts";
import { ProjectCreationActions } from "../ui/ProjectCreationActions.tsx";
import "./documents.css";

export function ProjectsPage({ id }: { id?: string }) {
  const { t, dateRange, projectStatusLabel } = useI18n();
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState<"working" | "drafts" | "payment" | "archive">("working");
  const clients = useClients();
  const venues = useProjectVenues();
  const matchedVenueIds = search.trim() ? (venues.data ?? []).filter(venue => `${venue.name} ${venue.address ?? ""}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())).map(venue => venue.id).filter(id => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)).slice(0, 100) : [];
  const statusGroups: Record<typeof group, Projects.ProjectStatus[]> = { working: ["confirmed", "in_progress", "awaiting_payment"], drafts: ["draft"], payment: ["awaiting_payment"], archive: ["completed", "cancelled"] };
  const projects = useProjectPageSearch(search, matchedVenueIds, statusGroups[group], !id);
  const detail = useProjectReadOnly(id);
  if (id ? detail.isLoading : projects.isLoading) return <p>{t("bo2.loading")}…</p>;
  if (id ? detail.isError : projects.isError && !projects.data) return <p>{t("bo2.requestFailed")} <button type="button" onClick={() => void (id ? detail.refetch() : projects.refetch())}>{t("bo2.retry")}</button></p>;
  const rows = projects.data?.pages.flatMap(page => page.items) ?? [];
  const clientName = (clientId: string) => clients.data?.find(client => client.id === clientId)?.name ?? "";
  const venueName = (venueId: string | null) => venueId ? (venues.data?.find(venue => venue.id === venueId)?.name ?? "—") : t("bo2.noVenue");
  const selected = id ? detail.data : undefined;
  if (id) return <section className="bo2-documents"><Link to="/backoffice-v2/projects">← {t("bo2.back")}</Link>{selected ? <><h1>{selected.name}</h1><p>{clientName(selected.clientId)} · {venueName(selected.venueId)} · {dateRange(selected.startsAt, selected.endsAt)}</p><p>{projectStatusLabel[selected.status]}</p>{selected.note && <p>{selected.note}</p>}</> : <p>{t("bo2.noProjects")}</p>}</section>;
  return <section className="bo2-documents"><div className="bo2-project-list-head"><h1>{t("bo2.projects")}</h1><ProjectCreationActions /></div><div className="bo2-project-filters" role="group" aria-label={t("bo2.status")}>
    {([{ id: "working", label: "bo2.working" }, { id: "drafts", label: "bo2.drafts" }, { id: "payment", label: "bo2.awaitingPayment" }, { id: "archive", label: "bo2.archive" }] as const).map(item => <button key={item.id} type="button" aria-pressed={group === item.id} onClick={() => setGroup(item.id)}>{t(item.label)}</button>)}
    <input type="search" aria-label={t("bo2.search")} placeholder={t("bo2.search")} value={search} onChange={event => setSearch(event.target.value)} /></div><table><thead><tr><th>{t("bo2.projectName")}</th><th>{t("bo2.projectDates")}</th><th>{t("bo2.venue")}</th><th>{t("bo2.status")}</th><th>{t("bo2.stage")}</th></tr></thead><tbody>{rows.map(project => <tr key={project.id}><td><Link to={`/backoffice-v2/projects/${project.id}`}>{project.name}</Link><br /><small>{clientName(project.clientId)}</small></td><td>{dateRange(project.startsAt, project.endsAt)}</td><td>{venueName(project.venueId)}</td><td>{projectStatusLabel[project.status]}</td><td><StageBar stage={project.operationStage} draft={project.status === "draft"} /></td></tr>)}</tbody></table>{rows.length === 0 && <p>{t("bo2.noProjects")}</p>}{projects.isFetchNextPageError && <p>{t("bo2.requestFailed")}</p>}{projects.hasNextPage && <button type="button" disabled={projects.isFetchingNextPage} onClick={() => void projects.fetchNextPage()}>{projects.isFetchingNextPage ? t("bo2.loading") : t("bo2.loadMore")}</button>}</section>;
}






