import { useState } from "react";
import { Link } from "react-router-dom";
import type { Problem } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useReadOnlyToday } from "../hooks/today.ts";
import { useReadOnlyProjects } from "../hooks/projects.ts";
import { ProjectCreationActions } from "../ui/ProjectCreationActions.tsx";
import "./project-problems.css";

const categories = [
  { id: "all", label: "Все", kinds: [] },
  { id: "conflicts", label: "Конфликты", kinds: ["reservation_conflict"] },
  { id: "repair", label: "Ремонт", kinds: ["unit_repair"] },
  { id: "lost", label: "Утеря", kinds: ["unit_lost"] },
  { id: "overdue", label: "Просрочка", kinds: ["incomplete_return", "contractor_return_due", "overdue_debt"] },
  { id: "missing", label: "Нет данных", kinds: ["kit_incomplete"] },
] as const;

function kindLabel(problem: Problem) {
  return categories.find(category => category.id !== "all" && (category.kinds as readonly string[]).includes(problem.kind))?.label ?? problem.title;
}

export function ProjectProblemsPage() {
  const { t } = useI18n();
  const today = useReadOnlyToday();
  const projects = useReadOnlyProjects();
  const [category, setCategory] = useState("all");
  const [search, setSearch] = useState("");
  if (today.isLoading || projects.isLoading) return <p>{t("bo2.loading")}…</p>;
  if (today.isError || projects.isError || !today.data) return <p>{t("bo2.requestFailed")} <button type="button" onClick={() => { void today.refetch(); void projects.refetch(); }}>{t("bo2.retry")}</button></p>;
  const problems = today.data.problems.filter(problem => !problem.resolved);
  const projectName = (problem: Problem) => (projects.data ?? []).find(project => project.id === problem.refs.projectId)?.name ?? "Без проекта";
  const selected = categories.find(item => item.id === category) ?? categories[0];
  const query = search.trim().toLocaleLowerCase();
  const rows = problems.filter(problem => (category === "all" || (selected.kinds as readonly string[]).includes(problem.kind)) && (!query || `${problem.title} ${problem.detail} ${projectName(problem)}`.toLocaleLowerCase().includes(query)));
  return <section className="bo2-problems">
    <div className="bo2-problems-toolbar"><div className="bo2-schedule-segment">{(["list", "schedule", "calendar", "problems"] as const).map(item => <Link key={item} className={item === "problems" ? "is-active" : ""} to={`/backoffice-v2/projects?tab=${item}`}>{t(`bo2.${item}`)}{item === "problems" ? ` · ${problems.length}` : ""}</Link>)}</div><input type="search" aria-label={t("bo2.search")} placeholder="Название, клиент, площадка, дата" value={search} onChange={event => setSearch(event.target.value)} /><ProjectCreationActions /></div>
    <div className="bo2-problems-categories" role="group" aria-label="Тип проблемы">{categories.map(item => <button key={item.id} type="button" aria-pressed={category === item.id} onClick={() => setCategory(item.id)}>{item.label} · {item.id === "all" ? problems.length : problems.filter(problem => (item.kinds as readonly string[]).includes(problem.kind)).length}</button>)}</div>
    <table><thead><tr><th>Тип</th><th>Проект</th><th>Что случилось</th><th>Срок</th></tr></thead><tbody>{rows.map(problem => {
      const project = (projects.data ?? []).find(item => item.id === problem.refs.projectId);
      return <tr key={problem.id}><td><span className={`bo2-problem-kind bo2-problem-kind--${problem.severity}`}>{kindLabel(problem)}</span></td><td>{project ? <Link to={`/backoffice-v2/projects/${project.id}`}>{project.name}</Link> : "Без проекта"}</td><td>{problem.detail}</td><td>—</td></tr>;
    })}</tbody></table>
    {rows.length === 0 && <p className="bo2-problems-empty">{t("bo2.noProblems")}</p>}
  </section>;
}
