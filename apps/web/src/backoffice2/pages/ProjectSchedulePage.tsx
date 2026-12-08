import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useI18n } from "../../app/i18n.tsx";
import { useClients, useProjectVenues } from "../../features/projects/hooks.ts";
import { useReadOnlyProjects } from "../hooks/projects.ts";
import { useSession } from "../../app/session.ts";
import { ProjectCreationActions } from "../ui/ProjectCreationActions.tsx";
import "./project-schedule.css";

const dayMs = 86_400_000;
const day = (value: string) => Math.floor(new Date(value).getTime() / dayMs);
const startOfWeek = () => {
  const now = new Date();
  const date = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date;
};

export function ProjectSchedulePage({ view = "schedule" }: { view?: "schedule" | "calendar" }) {
  const { t, projectStatusLabel } = useI18n();
  const { can } = useSession();
  const projects = useReadOnlyProjects();
  const clients = useClients();
  const venues = useProjectVenues();
  const [group, setGroup] = useState("working");
  const [search, setSearch] = useState("");
  const [expandedDay, setExpandedDay] = useState<number | null>(null);
  const [monthOffset, setMonthOffset] = useState(0);
  const first = useMemo(startOfWeek, []);
  const firstDay = day(first.toISOString());
  const dates = Array.from({ length: 14 }, (_, index) => new Date(first.getTime() + index * dayMs));
  const month = new Date();
  month.setMonth(month.getMonth() + monthOffset);
  const monthStart = Math.floor(Date.UTC(month.getFullYear(), month.getMonth(), 1) / dayMs);
  const gridStart = monthStart - (new Date(monthStart * dayMs).getUTCDay() + 6) % 7;
  const monthEnd = Math.floor(Date.UTC(month.getFullYear(), month.getMonth() + 1, 0) / dayMs);
  const calendarDays = Array.from({ length: Math.ceil((monthEnd - gridStart + 1) / 7) * 7 }, (_, index) => gridStart + index);
  const query = search.trim().toLocaleLowerCase();
  const rows = (projects.data ?? []).filter(project => {
    const status = project.status;
    const inGroup = group === "working" ? ["confirmed", "in_progress", "awaiting_payment"].includes(status) : group === "drafts" ? status === "draft" : group === "payment" ? status === "awaiting_payment" : ["completed", "cancelled"].includes(status);
    const venue = venues.data?.find(item => item.id === project.venueId)?.name ?? "";
    const client = clients.data?.find(item => item.id === project.clientId)?.name ?? "";
    if (!project.startsAt || !project.endsAt) return false;
    const visible = view === "calendar" ? day(project.endsAt) >= gridStart && day(project.startsAt) <= monthEnd : day(project.endsAt) >= firstDay && day(project.startsAt) < firstDay + 14;
    return inGroup && visible && (!query || `${project.name} ${client} ${venue} ${project.startsAt}`.toLocaleLowerCase().includes(query));
  }).sort((a, b) => day(a.startsAt!) - day(b.startsAt!));
  const nowLocal = new Date();
  const todayUtc = Date.UTC(nowLocal.getFullYear(), nowLocal.getMonth(), nowLocal.getDate());
  return <section className="bo2-schedule">
    <div className="bo2-schedule-toolbar">
      <div className="bo2-schedule-segment" aria-label={t("bo2.projects")}>{(["list", "schedule", "calendar", "problems"] as const).filter(item => item !== "problems" || can("apex.view")).map(item => <Link key={item} className={item === view ? "is-active" : ""} to={`/backoffice-v2/projects?tab=${item}`}>{t(`bo2.${item}`)}</Link>)}</div>
      <div className="bo2-schedule-segment" role="group" aria-label={t("bo2.status")}>{([{ id: "working", label: "bo2.working" }, { id: "drafts", label: "bo2.drafts" }, { id: "payment", label: "bo2.awaitingPayment" }, { id: "archive", label: "bo2.archive" }] as const).map(item => <button key={item.id} type="button" aria-pressed={group === item.id} onClick={() => setGroup(item.id)}>{t(item.label)}</button>)}</div>
      <input type="search" aria-label={t("bo2.search")} placeholder="Название, клиент, площадка, дата" value={search} onChange={event => setSearch(event.target.value)} />
      {view === "calendar" && <div className="bo2-project-month"><button type="button" aria-label="Предыдущий месяц" onClick={() => setMonthOffset(value => value - 1)}>‹</button><span>{new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric" }).format(month)}</span><button type="button" aria-label="Следующий месяц" onClick={() => setMonthOffset(value => value + 1)}>›</button></div>}
      <ProjectCreationActions />
    </div>
    {projects.isLoading ? <p>{t("bo2.loading")}…</p> : projects.isError ? <p>{t("bo2.requestFailed")} <button type="button" onClick={() => void projects.refetch()}>{t("bo2.retry")}</button></p> : view === "calendar" ? <div className="bo2-project-calendar">
      <div className="bo2-project-calendar-days">{["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map(label => <span key={label}>{label}</span>)}</div>
      <div className="bo2-project-calendar-grid">{calendarDays.map(date => {
        const events = rows.filter(project => day(project.startsAt!) <= date && day(project.endsAt!) >= date);
        const inMonth = date >= monthStart && date <= monthEnd;
        const today = new Date();
        const current = date === Math.floor(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / dayMs);
        return <div key={date} className={`bo2-project-calendar-day${inMonth ? "" : " is-outside"}${current ? " is-today" : ""}`}><time dateTime={new Date(date * dayMs).toISOString().slice(0, 10)}>{new Date(date * dayMs).getUTCDate()}</time>{events.slice(0, expandedDay === date ? undefined : 2).map(project => <Link key={project.id} to={`/backoffice-v2/projects/${project.id}`} title={project.name}>{project.name}</Link>)}{events.length > 2 && expandedDay !== date && <button type="button" onClick={() => setExpandedDay(date)}>ещё {events.length - 2}</button>}</div>;
      })}</div>
    </div> : <div className="bo2-schedule-grid">
      <div className="bo2-schedule-head"><span />{dates.map(date => <time key={date.toISOString()} className={date.getTime() === todayUtc ? "is-today" : ""} dateTime={date.toISOString().slice(0, 10)}>{new Intl.DateTimeFormat("ru-RU", { weekday: "short", day: "numeric", timeZone: "UTC" }).format(date)}</time>)}</div>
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
