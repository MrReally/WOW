import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { useResolveProblem } from "../../features/apex/hooks.ts";
import { useReadOnlyToday } from "../hooks/today.ts";
import { Button, Pill } from "../ui/index.tsx";
import { StageBar } from "../ui/StageBar.tsx";
import "./today.css";

export function TodayPage() {
  const { t, dateRange, eur, problemKindLabel, projectStatusLabel } = useI18n();
  const { can } = useSession();
  const data = useReadOnlyToday();
  const resolve = useResolveProblem();
  const qc = useQueryClient();
  if (data.isLoading) return <p>{t("bo2.loading")}…</p>;
  if (data.isError || !data.data) return <p>{t("bo2.requestFailed")} <button type="button" onClick={() => void data.refetch()}>{t("bo2.retry")}</button></p>;
  const { upcoming } = data.data;
  const current = data.data.current ?? [], debts = data.data.debts ?? [];
  const financeSummary = data.data.financeSummary ?? { revenueEUR: 0, recordedCostEUR: 0, profitAfterRecordedCostEUR: 0, contractorDebtEUR: 0, accountBalances: [] };
  const problems = data.data.problems.filter(problem => !problem.resolved);
  const totalDebt = debts.reduce((sum, debt) => sum + debt.debtEUR, 0);
  const projectLink = (id: string) => can("operations.view") ? `/backoffice-v2/operations/projects/${id}` : `/backoffice-v2/projects/${id}`;
  return <div className="bo2-today">
    <div className="bo2-today-main">
      <section><h1>{t("bo2.today")}</h1>
        <div className="bo2-today-stats"><span><b>{current.length}</b>{t("bo2.today.current")}</span><span><b>{upcoming.length}</b>{t("bo2.today.soon")}</span><span><b className={problems.length ? "is-risk" : ""}>{problems.length}</b>{t("bo2.problems")}</span></div>
        <h2>{t("bo2.problems")}</h2>
        {problems.length ? <ul>{problems.map(problem => {
          const projectId = problem.refs?.projectId;
          return <li key={problem.id}><span><Pill tone={problem.severity === "critical" ? "risk" : "warn"}>{problemKindLabel[problem.kind] ?? problem.kind}</Pill> <strong>{problem.title}</strong></span><span>{problem.detail}</span>
            <span className="bo2-today-actions">{projectId && <Link to={`/backoffice-v2/projects/${projectId}`}>{t("bo2.projects")}</Link>}{problem.kind === "unit_lost" && <Button small disabled={resolve.isPending} onClick={() => resolve.mutate({ id: problem.id, scope: "equipment" }, { onSuccess: () => void qc.invalidateQueries({ queryKey: ["bo2", "today"] }) })}>{t("bo2.today.resolve")}</Button>}</span></li>;
        })}</ul> : <p>{t("bo2.noProblems")}</p>}
      </section>
      <section><h2>{t("bo2.today.current")}</h2>{current.length ? <ul>{current.map(({ project, clientName, unitsOnProject }) => <li key={project.id}><Link to={projectLink(project.id)}>{project.name}</Link><span>{clientName} · {dateRange(project.startsAt, project.endsAt)} · {projectStatusLabel[project.status]} · {unitsOnProject} {t("bo2.today.units")}</span><StageBar stage={project.operationStage} draft={project.status === "draft"} /></li>)}</ul> : <p>{t("bo2.today.noCurrent")}</p>}</section>
      <section><h2>{t("bo2.upcoming")}</h2>{upcoming.length ? <ul>{upcoming.map(({ project, clientName, unitsOnProject }) => <li key={project.id}><Link to={`/backoffice-v2/projects/${project.id}`}>{project.name}</Link><span>{clientName} · {dateRange(project.startsAt, project.endsAt)} · {unitsOnProject} {t("bo2.today.units")}</span></li>)}</ul> : <p>{t("bo2.noUpcoming")}</p>}</section>
    </div>
    {can("finance.view") && <div className="bo2-today-side">
      <section><h2>{t("bo2.today.finance")}</h2><dl>
        <dt>{t("bo2.today.revenue")}</dt><dd>{eur(financeSummary.revenueEUR)}</dd>
        <dt>{t("bo2.today.cost")}</dt><dd>{eur(financeSummary.recordedCostEUR)}</dd>
        <dt>{t("bo2.today.profit")}</dt><dd>{eur(financeSummary.profitAfterRecordedCostEUR)}</dd>
        <dt>{t("bo2.today.clientDebt")}</dt><dd>{eur(totalDebt)}</dd>
        <dt>{t("bo2.today.contractorDebt")}</dt><dd>{eur(financeSummary.contractorDebtEUR)}</dd>
        <dt>{t("bo2.today.balances")}</dt><dd>{financeSummary.accountBalances.map(account => `${account.balance.toLocaleString("ru-RU")} ${account.currency}`).join(" · ") || eur(0)}</dd></dl></section>
      <section><h2>{t("bo2.today.debts")}</h2>{debts.length ? <ul>{debts.map(debt => <li key={debt.projectId}><Link to={`/backoffice-v2/projects/${debt.projectId}`}>{debt.projectName}</Link><span>{debt.clientName} · {eur(debt.debtEUR)}</span></li>)}</ul> : <p>{t("bo2.today.noDebts")}</p>}</section>
    </div>}
  </div>;
}
