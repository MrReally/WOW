import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Card, Button, StatusBadge, Loading, ErrorState, EmptyState, ProjectSearch, WSGlyph } from "../../ui-kit/index.ts";
import type { Projects } from "@sever/contracts";
import { projectStatusLabel, projectStatusTone, dateRange } from "../../lib/labels.ts";
import { useSession } from "../../app/session.ts";
import { useProjects, useClients, useProjectVenues } from "./hooks.ts";
import { SiteOrdersEntry } from "../siteOrders/SiteOrdersPage.tsx";
import { CreateProjectSheet } from "./components/CreateProjectSheet.tsx";
import { ProjectWizardSheet } from "./components/ProjectWizardSheet.tsx";
import { filterProjectsByStatuses, splitMobileProjects } from "./projectList.ts";
import { useProjectSearch } from "../../lib/useProjectSearch.ts";
import { configuredDate } from "../../lib/dateFormat.ts";
import { PlanningAgendaView, PlanningCalendarView } from "./components/PlanningViews.tsx";
import { ProjectStageProgress } from "./components/ProjectStageProgress.tsx";

type PlanningView = "journal" | "agenda" | "calendar";

type ProjectCardProps = {
  project: NonNullable<ReturnType<typeof useProjects>["data"]>[number];
  clientName: (id: string) => string;
  onOpen: () => void;
  canViewNote: boolean;
  venueName: string | null;
};

function ProjectCard({ project, clientName, onOpen, canViewNote, venueName }: ProjectCardProps) {
  return (
    <Card onClick={onOpen}>
      <div className="row row--between">
        <div>
          <p className="card__title">{project.name}</p>
          <p className="card__subtitle">{clientName(project.clientId)}</p>
          {project.seriesId && <p className="card__subtitle">↻ Регулярный проект</p>}
        </div>
        <StatusBadge tone={projectStatusTone[project.status]}>{projectStatusLabel[project.status]}</StatusBadge>
      </div>
      <p className="card__subtitle" style={{ marginTop: "var(--space-2)" }}>
        {dateRange(project.startsAt, project.endsAt)}
      </p>
      {venueName && <p className="card__subtitle">📍 {venueName}</p>}
      <ProjectStageProgress stage={project.operationStage} complete={!!project.warehouseTurnoverCompletedAt} serviceMode={project.serviceMode} compact />
      {canViewNote && project.note && <p className="project-note project-note--preview">📝 {project.note}</p>}
    </Card>
  );
}

export function ProjectsPage() {
  const { can } = useSession();
  const canCreate = can("projects.manage");
  const canViewNote = can("projects.note.view");
  const navigate = useNavigate();
  const projects = useProjects();
  const clients = useClients();
  const venues = useProjectVenues();
  const [createOpen, setCreateOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [statusFilters, setStatusFilters] = useState<Projects.ProjectStatus[]>([]);
  const [view, setView] = useState<PlanningView>("journal");
  const [archiveMode, setArchiveMode] = useState<"work" | "archive">("work");
  const allProjects = projects.data ?? [];
  const scopedProjects = allProjects.filter((project) => archiveMode === "work" ? !["completed", "cancelled"].includes(project.status) : ["completed", "cancelled"].includes(project.status));
  const statusProjects = filterProjectsByStatuses(scopedProjects, statusFilters);
  const search = useProjectSearch(statusProjects, venues.data ?? [], clients.data ?? []);

  if (projects.isLoading) return <Loading />;
  if (projects.error) return <ErrorState error={projects.error} onRetry={projects.refetch} />;

  const clientName = (id: string) => (clients.data ?? []).find((c) => c.id === id)?.name ?? "—";
  const list = search.filteredProjects;
  const mobileProjects = splitMobileProjects(list);
  const journalProjects = archiveMode === "archive" ? mobileProjects.archived : mobileProjects.active;
  const filters: Projects.ProjectStatus[] = ["draft", "confirmed", "in_progress", "awaiting_payment", "awaiting_payouts"];
  const toggleStatusFilter = (status: Projects.ProjectStatus) => {
    setStatusFilters((current) => current.includes(status)
      ? current.filter((selected) => selected !== status)
      : [...current, status]);
  };

  return (
    <div className="stack planning-page">
      {canCreate && (
        <div className="page-toolbar">
          <div className="page-toolbar__title">
            <span className="t-label">PLANNING · ПРОЕКТЫ</span>
            <strong>Рабочий журнал</strong>
            <small>{list.length} проектов · сроки, клиенты и текущий статус</small>
          </div>
          <div className="row">
            <Button block onClick={() => setWizardOpen(true)}>Мастер проекта</Button>
            <Button block variant="secondary" onClick={() => setCreateOpen(true)}>+ Проект</Button>
          </div>
        </div>
      )}

      <SiteOrdersEntry />

      <div className="planning-controls">
        <div className="planning-view-switch planning-archive-switch" aria-label="Раздел Planning">
          <button className={archiveMode === "work" ? "is-active" : ""} aria-label="Рабочий журнал" aria-pressed={archiveMode === "work"} onClick={() => { setArchiveMode("work"); setStatusFilters([]); }}><WSGlyph type="rows" size={20} /><span className="workspace-tab-label" aria-hidden="true">В работе</span></button>
          <button className={archiveMode === "archive" ? "is-active" : ""} aria-label="Завершённые и отменённые" aria-pressed={archiveMode === "archive"} onClick={() => { setArchiveMode("archive"); setStatusFilters([]); }}><span className="workspace-tab-symbol" aria-hidden="true">✓</span><span className="workspace-tab-label" aria-hidden="true">Архив</span></button>
        </div>
        {archiveMode === "work" && <div className="row planning-status-filters">
          <button
            className={`chip ${statusFilters.length === 0 ? "chip--accent chip--solid" : "chip--neutral"}`}
            aria-pressed={statusFilters.length === 0}
            onClick={() => setStatusFilters([])}
          >
            Все
          </button>
          {filters.map((status) => (
            <button
              key={status}
              className={`chip ${statusFilters.includes(status) ? "chip--accent chip--solid" : "chip--neutral"}`}
              aria-pressed={statusFilters.includes(status)}
              onClick={() => toggleStatusFilter(status)}
            >
              {projectStatusLabel[status]}
            </button>
          ))}
        </div>}
      </div>

      <div className="planning-search-row">
        <ProjectSearch alwaysOpen open={search.isOpen} query={search.query} onToggle={search.toggle} onQueryChange={search.setQuery} />
        <details className="planning-view-menu">
          <summary aria-label="Выбрать представление">▦</summary>
          <div>{([ ["journal", "Список"], ["agenda", "Расписание"], ["calendar", "Календарь"] ] as const).map(([value, label]) => <button key={value} className={view === value ? "is-active" : ""} onClick={(event) => { setView(value); event.currentTarget.closest("details")?.removeAttribute("open"); }}>{label}</button>)}</div>
        </details>
      </div>

      {list.length === 0 ? (
        <EmptyState title={search.query ? "Ничего не найдено" : "Нет проектов"} hint={!search.query && !canCreate ? "Вам пока не назначены проекты" : undefined} />
      ) : view === "agenda" ? (
        <PlanningAgendaView projects={list} clientName={clientName} onOpen={(id) => navigate(`/projects/${id}`)} />
      ) : view === "calendar" ? (
        <PlanningCalendarView projects={list} clientName={clientName} onOpen={(id) => navigate(`/projects/${id}`)} />
      ) : (
        <>
        <div className="stack mobile-project-list">
          {journalProjects.map((project) => (
            <ProjectCard
              key={project.id}
              project={project}
              clientName={clientName}
              onOpen={() => navigate(`/projects/${project.id}`)}
              canViewNote={canViewNote}
              venueName={project.venueId ? (venues.data ?? []).find((venue) => venue.id === project.venueId)?.name ?? null : null}
            />
          ))}
        </div>
        <div className="data-table-wrap desktop-project-table">
          <table className="data-table">
            <thead>
              <tr>
                <th>Проект</th>
                <th>Клиент</th>
                <th>Начало</th>
                <th>Окончание</th>
                <th>Складской оборот</th>
                <th>Статус</th>
                <th aria-label="Открыть" />
              </tr>
            </thead>
            <tbody>
              {mobileProjects.active.map((p) => (
                <tr key={p.id} onClick={() => navigate(`/projects/${p.id}`)}>
                  <td><strong>{p.name}</strong><small>{p.venueId ? `📍 ${(venues.data ?? []).find((venue) => venue.id === p.venueId)?.name ?? "—"}` : p.seriesId ? `↻ Регулярный · #${p.id.slice(0, 8)}` : canViewNote && p.note ? `📝 ${p.note}` : `#${p.id.slice(0, 8)}`}</small></td>
                  <td>{clientName(p.clientId)}</td>
                  <td className="data-table__mono">{p.startsAt ? configuredDate(p.startsAt) : "—"}</td>
                  <td className="data-table__mono">{p.endsAt ? configuredDate(p.endsAt) : "—"}</td>
                  <td><ProjectStageProgress stage={p.operationStage} complete={!!p.warehouseTurnoverCompletedAt} serviceMode={p.serviceMode} compact /></td>
                  <td><StatusBadge tone={projectStatusTone[p.status]}>{projectStatusLabel[p.status]}</StatusBadge></td>
                  <td className="data-table__arrow">→</td>
                </tr>
              ))}
            </tbody>
          </table>
          {mobileProjects.archived.length > 0 && (
            <details className="mobile-project-archive">
              <summary><span>Проведённые и отменённые</span><span className="mobile-project-archive__count">{mobileProjects.archived.length}</span></summary>
              <table className="data-table">
                <tbody>
                  {mobileProjects.archived.map((p) => (
                    <tr key={p.id} onClick={() => navigate(`/projects/${p.id}`)}>
                      <td><strong>{p.name}</strong><small>{p.venueId ? `📍 ${(venues.data ?? []).find((venue) => venue.id === p.venueId)?.name ?? "—"}` : canViewNote && p.note ? `📝 ${p.note}` : `#${p.id.slice(0, 8)}`}</small></td>
                      <td>{clientName(p.clientId)}</td>
                      <td className="data-table__mono">{p.startsAt ? configuredDate(p.startsAt) : "—"}</td>
                      <td className="data-table__mono">{p.endsAt ? configuredDate(p.endsAt) : "—"}</td>
                      <td><ProjectStageProgress stage={p.operationStage} complete={!!p.warehouseTurnoverCompletedAt} serviceMode={p.serviceMode} compact /></td>
                      <td><StatusBadge tone={projectStatusTone[p.status]}>{projectStatusLabel[p.status]}</StatusBadge></td>
                      <td className="data-table__arrow">→</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
        </div>
        </>
      )}

      {canCreate && <CreateProjectSheet open={createOpen} onClose={() => setCreateOpen(false)} />}
      {canCreate && <ProjectWizardSheet open={wizardOpen} onClose={() => setWizardOpen(false)} />}
    </div>
  );
}
