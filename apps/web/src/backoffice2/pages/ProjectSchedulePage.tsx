import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useI18n } from "../../app/i18n.tsx";
import { useClients, useProjectVenues } from "../../features/projects/hooks.ts";
import { useReadOnlyProjects } from "../hooks/projects.ts";
import "./project-schedule.css";

const dayMs = 86_400_000;
const day = (value: string) => Math.floor(new Date(value).getTime() / dayMs);
const startOfWeek = () => {
  const now = new Date();
  const date = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date;
};

export function ProjectSchedulePage() {
  const { t, projectStatusLabel } = useI18n();
  const projects = useReadOnlyProjects();
  const clients = useClients();
  const venues = useProjectVenues();
  const [group, setGroup] = useState("working");
  const [search, setSearch] = useState("");
  const first = useMemo(startOfWeek, []);
  const firstDay = day(first.toISOString());
  const dates = Array.from({ length: 14 }, (_, index) => new Date(first.getTime() + index * dayMs));
  const query = search.trim().toLocaleLowerCase();
  const rows = (projects.data ?? []).filter(project => {
    const status = project.status;
    const inGroup = group === "working" ? ["confirmed", "in_progress", "awaiting_payment"].includes(status) : group === "drafts" ? status === "draft" : group === "payment" ? status === "awaiting_payment" : ["completed", "cancelled"].includes(status);
    const venue = venues.data?.find(item => item.id === project.venueId)?.name ?? "";
    const client = clients.data?.find(item => item.id === project.clientId)?.name ?? "";
    return inGroup && !!project.startsAt && !!project.endsAt && day(project.endsAt) >= firstDay && day(project.startsAt) < firstDay + 14 && (!query || `${project.name} ${client} ${venue} ${project.startsAt}`.toLocaleLowerCase().includes(query));
  }).sort((a, b) => day(a.startsAt!) - day(b.startsAt!));
  return <section className="bo2-schedule">
    <div className="bo2-schedule-toolbar">
      <div className="bo2-schedule-segment" aria-label={t("bo2.projects")}>{(["list", "schedule", "calendar", "problems"] as const).map(view => <Link key={view} className={view === "schedule" ? "is-active" : ""} to={`/backoffice-v2/projects?tab=${view}`}>{t(`bo2.${view}`)}</Link>)}</div>
      <div className="bo2-schedule-segment" role="group" aria-label={t("bo2.status")}>{([{ id: "working", label: "bo2.working" }, { id: "drafts", label: "bo2.drafts" }, { id: "payment", label: "bo2.awaitingPayment" }, { id: "archive", label: "bo2.archive" }] as const).map(item => <button key={item.id} type="button" aria-pressed={group === item.id} onClick={() => setGroup(item.id)}>{t(item.label)}</button>)}</div>
      <input type="search" aria-label={t("bo2.search")} placeholder="Название, клиент, площадка, дата" value={search} onChange={event => setSearch(event.target.value)} />
    </div>
    {projects.isLoading ? <p>{t("bo2.loading")}…</p> : projects.isError ? <p>{t("bo2.requestFailed")} <button type="button" onClick={() => void projects.refetch()}>{t("bo2.retry")}</button></p> : <div className="bo2-schedule-grid">
      <div className="bo2-schedule-head"><span />{dates.map(date => <time key={date.toISOString()} dateTime={date.toISOString().slice(0, 10)}>{new Intl.DateTimeFormat("ru-RU", { weekday: "short", day: "numeric", timeZone: "UTC" }).format(date)}</time>)}</div>
      {rows.map(project => {
        const start = Math.max(0, day(project.startsAt!) - firstDay);
        const end = Math.min(13, day(project.endsAt!) - firstDay);
        const venue = venues.data?.find(item => item.id === project.venueId)?.name ?? "";
        return <div className="bo2-schedule-row" key={project.id}>
          <Link className="bo2-schedule-name" to={`/backoffice-v2/projects/${project.id}`} title={project.name}><strong>{project.name}</strong><small>{venue}</small></Link>
          <div className="bo2-schedule-track"><Link className={`bo2-schedule-bar bo2-schedule-bar--${project.status}`} style={{ gridColumn: `${start + 1} / ${end + 2}` }} to={`/backoffice-v2/projects/${project.id}`} title={`${project.name}: ${projectStatusLabel[project.status]}`}><span>{projectStatusLabel[project.status]}</span></Link></div>
        </div>;
      })}
      {rows.length === 0 && <p>{t("bo2.noProjects")}</p>}
    </div>}
  </section>;
}
