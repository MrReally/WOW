import { Link } from "react-router-dom";
import { useI18n } from "../../app/i18n.tsx";
import { useApexDashboard } from "../../features/apex/hooks.ts";
import "./today.css";

export function TodayPage() {
  const { t, dateRange } = useI18n();
  const data = useApexDashboard();
  if (data.isLoading) return <p>{t("bo2.loading")}…</p>;
  if (data.isError || !data.data) return <p>{t("bo2.requestFailed")} <button type="button" onClick={() => void data.refetch()}>{t("bo2.retry")}</button></p>;
  const problems = data.data.problems.filter(problem => !problem.resolved);
  return <div className="bo2-today"><section><h1>{t("bo2.today")}</h1><h2>{t("bo2.problems")}</h2>{problems.length ? <ul>{problems.map(problem => <li key={problem.id}><strong>{problem.title}</strong><span>{problem.detail}</span></li>)}</ul> : <p>{t("bo2.noProblems")}</p>}</section><section><h2>{t("bo2.upcoming")}</h2>{data.data.upcoming.length ? <ul>{data.data.upcoming.map(({ project, clientName }) => <li key={project.id}><Link to={`/backoffice/projects/${project.id}`}>{project.name}</Link><span>{clientName} · {dateRange(project.startsAt, project.endsAt)}</span></li>)}</ul> : <p>{t("bo2.noUpcoming")}</p>}</section></div>;
}
