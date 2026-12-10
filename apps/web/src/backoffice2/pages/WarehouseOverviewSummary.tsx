import { Link } from "react-router-dom";
import type { TodayRef } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useUnits } from "../../features/warehouse/hooks.ts";
import { todayRefLink, useTodaySummary } from "../hooks/today.ts";
import { FIXTURE_MODE, uiNow } from "../../lib/fixtureMode.ts";
import warehouseFixture from "../fixtures/30-warehouse-overview.json";
import "./warehouse-overview.css";

const statuses = [
  { key: "in_stock", label: "bo2.wh.inStock", tone: "ok" },
  { key: "reserved", label: "bo2.wh.reserved", tone: "accent" },
  { key: "on_project", label: "bo2.wh.onProject", tone: "warn" },
  { key: "in_repair", label: "bo2.wh.inRepair", tone: "risk" },
  { key: "installed", label: "bo2.wh.installed", tone: "mute" },
  { key: "lost", label: "bo2.wh.lost", tone: "risk" },
] as const;
const belgradeDate = (at: string | number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Belgrade" }).format(new Date(at));

export function WarehouseOverviewSummary() {
  const { t, dateTime } = useI18n();
  const units = useUnits();
  const today = useTodaySummary();
  const rows = units.data ?? [];
  const total = rows.length;
  const currentDay = belgradeDate(uiNow());
  const tomorrow = belgradeDate(uiNow() + 86_400_000);
  const events = FIXTURE_MODE ? warehouseFixture.events : (today.data?.events ?? []).filter(event => [currentDay, tomorrow].includes(event.date)).slice(0, 4);
  const attention = FIXTURE_MODE ? warehouseFixture.attention : (today.data?.directions.warehouse.items ?? []);
  return <div className="bo2-wh-overview-summary">
    <div className="bo2-wh-stats" aria-label={t("bo2.wh.summary")}>{statuses.map(status => {
      const count = FIXTURE_MODE ? warehouseFixture.statusCounts[status.key] : rows.filter(unit => unit.status === status.key).length;
      return <div key={status.key} className={`bo2-wh-stat is-${status.tone}`}><strong>{units.isLoading ? "—" : count}</strong><span>{t(status.label)}</span><i aria-hidden="true"><b style={{ width: `${total ? Math.max(2, count / total * 100) : 0}%` }} /></i></div>;
    })}</div>
    <div className="bo2-wh-overview-panels">
      <section><h2>{t("bo2.wh.nextOperations")}</h2>{today.isError ? <p>{t("bo2.wh.loadError")} <button type="button" onClick={() => void today.refetch()}>{t("bo2.retry")}</button></p> : events.length ? <ul>{events.map((event, index) => <li key={`${event.date}-${index}`}><time>{event.date.slice(8)}.{event.date.slice(5, 7)} {event.time}</time><Link to={todayRefLink(event.ref as TodayRef, true)}><strong>{event.title}</strong><small>{"detail" in event ? event.detail : event.lines.find(line => line.kind === "risk")?.text ?? t("bo2.wh.noProblem")}</small></Link></li>)}</ul> : <p className="bo2-wh-empty">{t("bo2.wh.noOperations")}</p>}</section>
      <section><h2>{t("bo2.wh.attention")}</h2>{today.isError ? <p>{t("bo2.wh.loadError")}</p> : attention.length ? <ul>{attention.map((item, index) => <li key={`${item.ref.id}-${index}`}><span className="bo2-wh-alert-mark" aria-hidden="true" /><Link to={todayRefLink(item.ref as TodayRef, true)}><strong>{item.title}</strong><small>{item.detail}</small></Link></li>)}</ul> : <p className="bo2-wh-empty">{t("bo2.wh.noAttention")}</p>}</section>
    </div>
  </div>;
}
