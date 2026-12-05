import { useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import type { TodayDirectionKey, TodayItemDTO } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { useResolveProblem } from "../../features/apex/hooks.ts";
import { todayRefLink, useActivity, useProfitSeries, useQuickActions, useReadOnlyToday, useTodaySummary } from "../hooks/today.ts";
import { Button, Pill, Segmented } from "../ui/index.tsx";
import { StageBar } from "../ui/StageBar.tsx";
import "./today.css";

const DIRECTIONS: TodayDirectionKey[] = ["projects", "warehouse", "people", "money"];
const PERIODS = [7, 30, 90] as const;
const LIMIT = 15;

export function TodayPage() {
  const { t, dateRange, dateTime, eur, problemKindLabel, projectStatusLabel } = useI18n();
  const { can } = useSession();
  const data = useReadOnlyToday();
  const summary = useTodaySummary();
  const quick = useQuickActions();
  const activity = useActivity(10);
  const [days, setDays] = useState<number>(30);
  const profit = useProfitSeries(days, can("finance.view"));
  const [openDirection, setOpenDirection] = useState<TodayDirectionKey | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const cap = <T,>(key: string, list: T[]) => expanded[key] ? list : list.slice(0, LIMIT);
  const more = (key: string, total: number) => total > LIMIT && <Button small onClick={() => setExpanded(state => ({ ...state, [key]: !state[key] }))}>{expanded[key] ? t("bo2.today.less") : `${t("bo2.today.more")} (${total - LIMIT})`}</Button>;
  const resolve = useResolveProblem();
  const qc = useQueryClient();
  if (data.isLoading) return <p>{t("bo2.loading")}…</p>;
  if (data.isError || !data.data) return <p>{t("bo2.requestFailed")} <button type="button" onClick={() => void data.refetch()}>{t("bo2.retry")}</button></p>;
  const { upcoming } = data.data;
  const current = data.data.current ?? [], debts = data.data.debts ?? [];
  const financeSummary = data.data.financeSummary ?? { revenueEUR: 0, recordedCostEUR: 0, profitAfterRecordedCostEUR: 0, contractorDebtEUR: 0, accountBalances: [] };
  // Only trust a well-formed summary; otherwise the page falls back to the dashboard data.
  const sums = summary.data && summary.data.directions && Array.isArray(summary.data.events) && Array.isArray(summary.data.problems) && Array.isArray(summary.data.readiness) ? summary.data : undefined;
  const problems = sums?.problems ?? data.data.problems.filter(problem => !problem.resolved).map(problem => ({ ...problem, dueAt: null, closable: problem.kind === "unit_lost" }));
  const totalDebt = debts.reduce((sum, debt) => sum + debt.debtEUR, 0);
  const canOperate = can("operations.view");
  const projectLink = (id: string) => canOperate ? `/backoffice-v2/operations/projects/${id}` : `/backoffice-v2/projects/${id}`;
  const itemLink = (item: TodayItemDTO) => todayRefLink(item.ref, canOperate);
  const series = profit.data && Array.isArray(profit.data.points) && profit.data.total ? profit.data : undefined;
  const maxAbs = Math.max(1, ...(series?.points ?? []).map(point => Math.abs(point.profitEUR)));
  const delta = series?.previousTotal && series.previousTotal.profitEUR !== 0 ? Math.round((series.total.profitEUR - series.previousTotal.profitEUR) / Math.abs(series.previousTotal.profitEUR) * 100) : null;
  const opened = openDirection && sums ? sums.directions[openDirection] : null;
  return <div className="bo2-today">
    <div className="bo2-today-main">
      <section><h1>{t("bo2.today")}</h1>
        {sums && <div className="bo2-today-directions" role="group" aria-label={t("bo2.problems")}>{DIRECTIONS.map(key => { const direction = sums.directions[key]; return <button key={key} type="button" className={`bo2-today-direction is-${direction.state}`} aria-expanded={openDirection === key} onClick={() => setOpenDirection(openDirection === key ? null : key)}><span>{t(`bo2.today.dir.${key}`)}</span><b>{direction.count}</b><small>{t(`bo2.today.state.${direction.state}`)}</small></button>; })}</div>}
        {opened && openDirection && <ul className="bo2-today-direction-items" aria-label={t(`bo2.today.dir.${openDirection}`)}>{opened.items.length ? opened.items.map((item, index) => <li key={`${item.ref.id}-${index}`}><span><Pill tone={item.severity === "critical" ? "risk" : "warn"}>{item.title}</Pill></span><span>{item.detail}{item.dueAt ? ` · ${t("bo2.today.due")} ${dateTime(item.dueAt)}` : ""}</span><span className="bo2-today-actions"><Link to={itemLink(item)}>{t("bo2.today.open")}</Link></span></li>) : <li><span>{t("bo2.today.noItems")}</span></li>}</ul>}
        {sums?.nextProject && <div className="bo2-today-next"><span>{t("bo2.today.nextProject")}</span><Link to={projectLink(sums.nextProject.id)}><strong>{sums.nextProject.name}</strong></Link><span>{sums.nextProject.clientName} · {dateTime(sums.nextProject.startsAt)}</span>
          <div className="bo2-today-ready">{sums.readiness.map(chip => <Pill key={chip.key} tone={chip.total > 0 && chip.done < chip.total ? "warn" : "mute"}>{t(`bo2.today.ready.${chip.key}`)} {chip.done}/{chip.total}</Pill>)}</div></div>}
        <div className="bo2-today-stats"><span><b>{current.length}</b>{t("bo2.today.current")}</span><span><b>{upcoming.length}</b>{t("bo2.today.soon")}</span><span><b className={problems.length ? "is-risk" : ""}>{problems.length}</b>{t("bo2.problems")}</span></div>
      </section>
      <section><h2>{t("bo2.today.quick")}</h2><div className="bo2-today-quick">
        <Link to="/backoffice-v2/resources">{t("bo2.today.qa.availability")}</Link><Link to="/backoffice-v2/projects?tab=list">{t("bo2.today.qa.newProject")}</Link>
        {(Array.isArray(quick.data) ? quick.data : []).map(action => <Link key={`${action.ref.kind}-${action.ref.id}-${action.ref.tab ?? ""}`} to={todayRefLink(action.ref, canOperate)}><strong>{action.title}</strong><span>{action.subtitle}</span></Link>)}</div></section>
      {can("finance.view") && <section aria-label={t("bo2.today.profit")}><div className="bo2-today-profit-head"><h2>{t("bo2.today.profit")}</h2><Segmented label={t("bo2.today.profit")} value={String(days)} onChange={value => setDays(Number(value))} options={PERIODS.map(period => ({ value: String(period), label: t(`bo2.today.period${period}`) }))} /></div>
        {profit.isError || (profit.data && !series) ? <p>{t("bo2.requestFailed")}</p> : !series ? <p>{t("bo2.loading")}…</p> : <>
          <div className="bo2-today-profit-total"><b>{eur(series.total.profitEUR)}</b><span>{t("bo2.today.revenueShort")} {eur(series.total.revenueEUR)}</span>{series.previousTotal ? <span>{delta == null ? "" : `${delta > 0 ? "+" : ""}${delta}% `}{t("bo2.today.vsPrev")}</span> : <span>{t("bo2.today.noPrev")}</span>}</div>
          <div className="bo2-today-bars" role="img" aria-label={t("bo2.today.profit")}>{series.points.map(point => <i key={point.start} className={point.profitEUR < 0 ? "is-neg" : ""} style={{ height: `${Math.max(2, Math.abs(point.profitEUR) / maxAbs * 100)}%` }} title={`${dateRange(point.start, point.end)}: ${eur(point.profitEUR)}`} />)}</div></>}
      </section>}
      <section><h2>{t("bo2.problems")}</h2>
        {problems.length ? <><ul>{cap("problems", problems).map(problem => {
          const projectId = problem.refs?.projectId;
          return <li key={problem.id}><span><Pill tone={problem.severity === "critical" ? "risk" : "warn"}>{problemKindLabel[problem.kind] ?? problem.kind}</Pill> <strong>{problem.title}</strong></span><span>{problem.detail}{problem.dueAt ? ` · ${t("bo2.today.due")} ${dateTime(problem.dueAt)}` : ""}</span>
            <span className="bo2-today-actions">{projectId && <Link to={`/backoffice-v2/projects/${projectId}`}>{t("bo2.projects")}</Link>}{problem.closable && <Button small disabled={resolve.isPending} onClick={() => resolve.mutate({ id: problem.id, scope: "equipment" }, { onSuccess: () => { void qc.invalidateQueries({ queryKey: ["bo2", "today"] }); void qc.invalidateQueries({ queryKey: ["bo2", "today-summary"] }); } })}>{t("bo2.today.resolve")}</Button>}</span></li>;
        })}</ul>{more("problems", problems.length)}</> : <p>{t("bo2.noProblems")}</p>}
      </section>
      <section><h2>{t("bo2.today.current")}</h2>{current.length ? <><ul>{cap("current", current).map(({ project, clientName, unitsOnProject }) => <li key={project.id}><Link to={projectLink(project.id)}>{project.name}</Link><span>{clientName} · {dateRange(project.startsAt, project.endsAt)} · {projectStatusLabel[project.status]} · {unitsOnProject} {t("bo2.today.units")}</span><StageBar stage={project.operationStage} draft={project.status === "draft"} /></li>)}</ul>{more("current", current.length)}</> : <p>{t("bo2.today.noCurrent")}</p>}</section>
      <section><h2>{t("bo2.upcoming")}</h2>{upcoming.length ? <><ul>{cap("upcoming", upcoming).map(({ project, clientName, unitsOnProject }) => <li key={project.id}><Link to={`/backoffice-v2/projects/${project.id}`}>{project.name}</Link><span>{clientName} · {dateRange(project.startsAt, project.endsAt)} · {unitsOnProject} {t("bo2.today.units")}</span></li>)}</ul>{more("upcoming", upcoming.length)}</> : <p>{t("bo2.noUpcoming")}</p>}</section>
    </div>
    <div className="bo2-today-side">
      <section><h2>{t("bo2.today.events")}</h2>{sums?.events.length ? <><ul>{cap("events", sums.events).map(event => <li key={event.projectId}><Link to={`/backoffice-v2/projects/${event.projectId}`}>{event.name}</Link><span>{dateTime(event.startsAt)}</span>{event.problem ? <span className="bo2-today-event-problem">{event.problem}</span> : null}</li>)}</ul>{more("events", sums.events.length)}</> : <p>{t("bo2.today.noEvents")}</p>}</section>
      <section><h2>{t("bo2.today.activity")}</h2>{Array.isArray(activity.data) && activity.data.length ? <ul>{activity.data.map((item, index) => <li key={`${item.at}-${index}`}><strong>{item.title}</strong><span>{item.context}</span><span>{dateTime(item.at)}{item.actor ? ` · ${item.actor}` : ""}</span></li>)}</ul> : <p>{t("bo2.today.noActivity")}</p>}</section>
      {can("finance.view") && <>
        <section><h2>{t("bo2.today.finance")}</h2><dl>
          <dt>{t("bo2.today.revenue")}</dt><dd>{eur(financeSummary.revenueEUR)}</dd>
          <dt>{t("bo2.today.cost")}</dt><dd>{eur(financeSummary.recordedCostEUR)}</dd>
          <dt>{t("bo2.today.profit")}</dt><dd>{eur(financeSummary.profitAfterRecordedCostEUR)}</dd>
          <dt>{t("bo2.today.clientDebt")}</dt><dd>{eur(totalDebt)}</dd>
          <dt>{t("bo2.today.contractorDebt")}</dt><dd>{eur(financeSummary.contractorDebtEUR)}</dd>
          <dt>{t("bo2.today.balances")}</dt><dd>{financeSummary.accountBalances.map(account => `${account.balance.toLocaleString("ru-RU")} ${account.currency}`).join(" · ") || eur(0)}</dd></dl></section>
        <section><h2>{t("bo2.today.debts")}</h2>{debts.length ? <><ul>{cap("debts", debts).map(debt => <li key={debt.projectId}><Link to={`/backoffice-v2/projects/${debt.projectId}`}>{debt.projectName}</Link><span>{debt.clientName} · {eur(debt.debtEUR)}</span></li>)}</ul>{more("debts", debts.length)}</> : <p>{t("bo2.today.noDebts")}</p>}</section></>}
    </div>
  </div>;
}
