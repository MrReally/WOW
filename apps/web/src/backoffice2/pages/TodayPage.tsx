import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { ActivityItemDTO, TodayDirectionKey, TodayEventDTO, TodayItemDTO, TodayQuickActionDTO, TodayReadinessDTO } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { uiNow } from "../../lib/fixtureMode.ts";
import { todayRefLink, useActivity, useProfitPeriod, useQuickActions, useTodaySummary } from "../hooks/today.ts";
import {
  MODE_HINT, addMonths, bucketLabel, bucketRange, calendarMonth, chartGeometry, dayLabel, monthStartOf, resolvePeriod, rub, shiftPeriod, todayDay, viewOf,
  type PfMode, type PfState,
} from "../hooks/profitPeriod.ts";
import { HERO_CASE_SVG } from "./HeroCaseSvg.ts";
import "./today.css";

const DIRECTIONS: TodayDirectionKey[] = ["projects", "warehouse", "people", "money"];
const TZ = "Europe/Belgrade";
const MODES: PfMode[] = ["d", "w", "m", "y", "p"];
const fmt = (options: Intl.DateTimeFormatOptions, at: number) => new Intl.DateTimeFormat("ru-RU", { timeZone: TZ, ...options }).format(new Date(at));
const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const weekdayShort = (date: string) => cap(new Intl.DateTimeFormat("ru-RU", { weekday: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`)).replace(".", ""));
const dayNumber = (date: string) => Number(date.slice(8, 10));
const clock = (iso: string) => fmt({ hour: "2-digit", minute: "2-digit" }, Date.parse(iso));
/** Same day: the time; yesterday: "вчера"; older: the date. */
const stamp = (iso: string, now: number) => { const day = (at: number) => todayDay(at), when = Date.parse(iso); return day(when) === day(now) ? clock(iso) : day(when) === day(now) - 1 ? "вчера" : dayLabel(day(when)); };
const markOf = (severity: string) => (severity === "risk" ? "" : severity === "ok" ? " is-ok" : " is-none");

const Check = ({ size = 12 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="6.5" fill="#3FBF9B" /><path d="M4 7.2l2 2 4-4.4" stroke="#0B0D12" strokeWidth="1.6" fill="none" /></svg>;
const Warn = () => <svg width="12" height="12" viewBox="0 0 14 14" aria-hidden="true"><path d="M7 1L13.5 12.5H.5Z" fill="#F08A4B" /><path d="M7 5v3.4M7 10.1v.1" stroke="#0B0D12" strokeWidth="1.6" strokeLinecap="round" /></svg>;

const QA_ICONS: Record<string, JSX.Element> = {
  availability: <path d="M2 4h7M5 8h9M2 12h6" />,
  project: <><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M2 6.5h12M6 6.5V13" /></>,
  warehouse: <><path d="M2 5.2L8 2l6 3.2v5.6L8 14l-6-3.2z" /><path d="M2 5.2L8 8.4l6-3.2M8 8.4V14" /></>,
  document: <><path d="M4 2h5l3 3v9H4z" /><path d="M9 2v3h3M6 9h4M6 11.5h4" /></>,
};
function QuickCard({ to, icon, title, subtitle, primary, context }: { to: string; icon: string; title: string; subtitle: string; primary?: boolean; context?: boolean }) {
  return <Link to={to} className={`bo2-qa${primary ? " is-primary" : ""}`}><span>
    <svg width="20" height="20" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">{QA_ICONS[icon]}</svg>
    <span className="bo2-qa-title"><b>{title}</b><span aria-hidden="true">→</span></span>
    <span className={`bo2-qa-sub${context ? " is-context" : ""}`}>{subtitle}</span>
  </span></Link>;
}

function Direction({ id, label, aria, state, count, items, open, onOpen, onClose, linkOf, linkWord }: {
  id: string; label: string; aria: string; state: "risk" | "ok" | "none"; count: number; items: TodayItemDTO[]; open: boolean; onOpen: () => void; onClose: () => void; linkOf: (item: TodayItemDTO) => string; linkWord: (item: TodayItemDTO) => string;
}) {
  const first = items[0];
  return <div className="bo2-dir-wrap" onMouseEnter={onOpen} onMouseLeave={onClose} onFocus={onOpen} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) onClose(); }}>
    {/* The tile itself leads to the first item's reference (spec: click goes by items[0].ref). */}
    <Link to={first ? linkOf(first) : "#"} data-direction={id} aria-label={aria} aria-expanded={open} className={`bo2-dir is-${state}${open ? " is-open" : ""}`} onClick={event => { if (!first) event.preventDefault(); }}>
      <span className="bo2-dir-value">{state === "ok" || count === 0 ? <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 10.5l3.6 3.6 7.4-8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg> : <b className="num">{count}</b>}</span>
      <span className="bo2-dir-label">{label}</span>
    </Link>
    {open && items.length > 0 && <div className="bo2-card bo2-dir-pop rise" role="dialog" aria-label={aria}>
      {items.map((item, index) => <Link key={`${item.title}-${index}`} to={linkOf(item)}><span className={`bo2-dir-mark${markOf(item.severity)}`} /><span className="bo2-dir-text"><b>{item.title}</b><br /><span>{item.detail}</span></span><span className="bo2-dir-go">{linkWord(item)} →</span></Link>)}
    </div>}
  </div>;
}

function Readiness({ chip }: { chip: TodayReadinessDTO }) {
  return <span title={chip.tip} className={`bo2-chip ${chip.ok ? "is-ok" : "is-risk"}`}>{chip.ok ? <Check /> : <Warn />}<span>{chip.label}</span><b className="num">{chip.value}</b></span>;
}

function Event({ event, to, today }: { event: TodayEventDTO; to: string; today: string }) {
  const risk = event.lines.some(line => line.kind === "risk");
  return <Link to={to} className="bo2-event" data-today={event.date === today || undefined}>
    <span className={`bo2-event-date${risk ? " is-risk" : ""}`}><small>{weekdayShort(event.date)}</small><b className="num">{dayNumber(event.date)}</b></span>
    <span className="bo2-event-body">
      <span className="bo2-event-title">{event.title}</span>
      <span className="bo2-event-place num">{event.time} · {event.place}</span>
      {event.lines.map((line, index) => <span key={index} className={`bo2-event-line is-${line.kind}`}><i /><span>{line.text}</span></span>)}
    </span>
  </Link>;
}

function ActivityRow({ item, now }: { item: ActivityItemDTO; now: number }) {
  return <div className="bo2-act">
    <span className={`bo2-act-avatar${item.kind === "info" ? "" : ` is-${item.kind}`}`}>{item.actor?.initials ?? "—"}</span>
    <span className="bo2-act-body"><b>{item.title}</b><br /><span>{item.context}</span></span>
    <span className="bo2-act-meta"><span className="num">{stamp(item.at, now)}</span><span>{item.actor?.name ?? ""}</span></span>
  </div>;
}

function ProfitCard({ canView }: { canView: boolean }) {
  const { t } = useI18n();
  const today = todayDay(uiNow());
  const first = monthStartOf(addMonths(today, -12));
  const [state, setState] = useState<PfState>({ mode: "m", start: null, end: null });
  const [hover, setHover] = useState<number | null>(null);
  const [calendar, setCalendar] = useState(false);
  const [calMonth, setCalMonth] = useState(() => monthStartOf(today));
  const [pick, setPick] = useState<number | null>(null);
  const [version, setVersion] = useState(0);
  const period = useMemo(() => resolvePeriod(state, today), [state, today]);
  const query = useProfitPeriod(period, canView);
  const series = query.data && Array.isArray(query.data.points) && query.data.total ? query.data : undefined;
  const view = useMemo(() => (series ? viewOf(period, series) : null), [period, series]);
  const wrapper = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!calendar) return;
    const close = (event: MouseEvent) => { if (!wrapper.current?.contains(event.target as Node)) { setCalendar(false); setPick(null); } };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [calendar]);
  const buckets = view?.buckets ?? [];
  const geometry = chartGeometry(buckets);
  const suffix = version % 2 ? "B" : "A";
  const step = Math.max(1, Math.ceil(geometry.n / 8));
  const big = geometry.n <= 16;
  const highlight = period.mode === "d" ? buckets.length - 1 : -1;
  const titleKey = period.mode === "d" ? "bo2.today.profit.forDay" : period.granularity === "day" ? "bo2.today.profit.byDay" : period.granularity === "week" ? "bo2.today.profit.byWeek" : "bo2.today.profit.byMonth";
  const move = (direction: 1 | -1) => { const next = shiftPeriod(state, period, direction, today); if (next) { setState(next); setHover(null); setVersion(v => v + 1); } };
  const setMode = (mode: PfMode) => { setState({ mode, start: null, end: null }); setHover(null); setCalendar(false); setPick(null); setVersion(v => v + 1); };
  const openCalendar = () => { setCalMonth(monthStartOf(period.start)); setCalendar(open => !open); setPick(null); };
  const chooseDay = (day: number) => {
    if (day > today || day < first) return;
    if (state.mode === "p") {
      if (pick === null) { setPick(day); return; }
      setState({ mode: "p", start: Math.min(pick, day), end: Math.max(pick, day) });
    } else setState({ mode: state.mode, start: day, end: null });
    setCalendar(false); setPick(null); setHover(null); setVersion(v => v + 1);
  };
  const month = calendarMonth(calMonth);
  const rangeA = state.mode === "p" && pick !== null ? pick : period.start, rangeB = state.mode === "p" && pick !== null ? pick : period.end;
  const atEnd = period.end >= today;
  const hovered = hover !== null ? buckets[hover] : undefined;
  const tipX = hovered ? geometry.x(hover!) / 9 : 0;
  const total = view?.total ?? 0;

  return <section className="bo2-card bo2-profit">
    <div className="bo2-profit-head">
      <h2>{t(titleKey)}</h2>
      <div className="bo2-profit-nav">
        <button type="button" className="bo2-t-btn is-ghost is-small" aria-label={t("bo2.today.profit.back")} style={{ padding: "0 8px" }} onClick={() => move(-1)}>‹</button>
        <span ref={wrapper} style={{ position: "relative" }}>
          <button type="button" className="bo2-pfrange num" aria-label={t("bo2.today.profit.pick")} aria-expanded={calendar} onClick={openCalendar}>{period.label}<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" style={{ opacity: .6 }}><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg></button>
          {calendar && <div className="bo2-pfcal" role="dialog" aria-label={t("bo2.today.cal.title")}>
            <div className="bo2-pfcal-head">
              <button type="button" className="bo2-t-btn is-ghost is-small" aria-label={t("bo2.today.cal.prev")} style={{ padding: "0 8px", opacity: addMonths(calMonth, 0) <= first ? .3 : 1 }} onClick={() => setCalMonth(addMonths(calMonth, -1))}>‹</button>
              <b>{month.title}</b>
              <button type="button" className="bo2-t-btn is-ghost is-small" aria-label={t("bo2.today.cal.next")} style={{ padding: "0 8px", opacity: addMonths(calMonth, 1) > today ? .3 : 1 }} onClick={() => setCalMonth(addMonths(calMonth, 1))}>›</button>
            </div>
            <div className="bo2-pfgrid">
              {["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map(name => <span key={name}>{name}</span>)}
              {Array.from({ length: month.lead }, (_, index) => <button key={`e${index}`} type="button" className="bo2-pfc empty" tabIndex={-1}><span /></button>)}
              {Array.from({ length: month.days }, (_, index) => {
                const day = calMonth + index, disabled = day > today || day < first;
                return <button key={day} type="button" className={`bo2-pfc${disabled ? " dis" : ""}${day >= rangeA && day <= rangeB ? " in" : ""}${day === rangeA || day === rangeB ? " edge" : ""}${day === today ? " today" : ""}`} onClick={() => chooseDay(day)}>{index + 1}</button>;
              })}
            </div>
            <div className="bo2-pfcal-hint">{state.mode === "p" ? (pick !== null ? t("bo2.today.cal.end") : t("bo2.today.cal.start")) : `${t("bo2.today.cal.start")} · ${MODE_HINT[state.mode]}`}</div>
          </div>}
        </span>
        <button type="button" className="bo2-t-btn is-ghost is-small" aria-label={t("bo2.today.profit.forward")} disabled={atEnd} style={{ padding: "0 8px", opacity: atEnd ? .3 : 1 }} onClick={() => move(1)}>›</button>
        <div className="bo2-seg">{MODES.map(mode => <button key={mode} type="button" className={state.mode === mode ? "on" : ""} title={t(`bo2.today.profit.mode.${mode}`)} aria-label={t(`bo2.today.profit.mode.${mode}`)} aria-pressed={state.mode === mode} onClick={() => setMode(mode)}>{t(`bo2.today.profit.short.${mode}`)}</button>)}</div>
      </div>
      <div style={{ flex: "1 1 0" }} />
      <div className="bo2-profit-total">
        <span>{t("bo2.today.profit.forPeriod")}</span><b className="num">{rub(total)}&nbsp;€</b>
        {view?.delta && <span className={`bo2-profit-delta num${view.deltaGood ? "" : " is-down"}`}>{view.delta}</span>}
      </div>
    </div>
    <div className="bo2-chart" onMouseLeave={() => setHover(null)}>
      <svg viewBox="0 0 900 176" preserveAspectRatio="none" width="100%" height="176" aria-hidden="true">
        <defs><linearGradient id="bo2-pffill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#9D8CFF" stopOpacity=".32" /><stop offset="1" stopColor="#9D8CFF" stopOpacity="0" /></linearGradient></defs>
        <g stroke="#9D8CFF" strokeWidth="1" fill="none" opacity=".10"><path d="M0 34H900M0 74H900M0 114H900M0 150H900" /></g>
        {geometry.n > 0 && !view?.empty && <>
          <polygon key={`a${version}`} className={`pfF${suffix}`} points={geometry.area} fill="url(#bo2-pffill)" />
          <path key={`d${version}`} className={`pfF${suffix}`} d={geometry.drops} stroke="#B4A6FF" strokeWidth="1" strokeDasharray="3 4" fill="none" opacity=".5" />
          <polyline key={`s${version}`} className={`pfL${suffix}`} points={geometry.shadow} fill="none" stroke="#5B4BD6" strokeWidth="1" opacity=".6" />
          <polyline key={`l${version}`} className={`pfL${suffix}`} points={geometry.line} fill="none" stroke="#E4DEFF" strokeWidth="1.8" strokeLinejoin="round" style={{ filter: "drop-shadow(0 0 5px #9D8CFF)" }} />
        </>}
      </svg>
      {view?.empty && <div className="bo2-chart-empty">{t("bo2.today.profit.empty")}</div>}
      {!canView && <div className="bo2-chart-empty">{t("bo2.today.profit.noAccess")}</div>}
      {!view?.empty && buckets.map((bucket, index) => {
        const on = hover === index, hl = index === highlight, showLabel = (geometry.n - 1 - index) % step === 0;
        const size = on ? 12 : hl ? 11 : big ? 8 : 5, half = on ? 6 : hl ? 5.5 : big ? 4 : 2.5;
        const left = (geometry.x(index) - geometry.cellWidth / 2) / 9;
        return <span key={`${bucket.start}-${version}`}>
          <button type="button" className="bo2-chart-cell" aria-label={`${bucketRange(bucket)}: прибыль ${rub(bucket.profitEUR)} €`} style={{ left: `${left}%`, width: `${geometry.cellWidth / 9}%`, background: on ? "rgba(157,140,255,.06)" : hl ? "rgba(157,140,255,.08)" : "transparent" }} onMouseEnter={() => setHover(index)} onFocus={() => setHover(index)} onClick={() => setHover(index)} />
          <span className={`bo2-chart-dot pfD${suffix}`} style={{ left: `${geometry.x(index) / 9}%`, top: geometry.y(bucket.profitEUR), width: size, height: size, margin: `-${half}px 0 0 -${half}px`, background: on || hl ? "#FFFFFF" : "#D8D0FF", boxShadow: `0 0 ${on || hl ? 16 : big ? 8 : 4}px #9D8CFF`, animationDelay: `${(0.25 + index * (big ? 0.12 : 0.03)).toFixed(2)}s` }} />
          <span className="bo2-chart-label num" style={{ left: `${geometry.x(index) / 9}%`, color: on || hl ? "#ECEDF1" : showLabel ? "#7D8391" : "transparent" }}>{bucketLabel(bucket, period.granularity, period.mode)}{bucket.partial && showLabel ? ` · ${t("bo2.today.profit.partial")}` : ""}</span>
        </span>;
      })}
      {hovered && <div className="bo2-pftip" style={{ left: `${tipX}%`, transform: `translateX(${tipX > 70 ? "calc(-100% - 14px)" : "14px"})` }}>
        <div className="num">{bucketRange(hovered)}{hovered.partial ? " · ещё идёт" : ""}</div>
        <div>
          <span>{t("bo2.today.tip.projects")}</span><span className="num">{hovered.projects}</span>
          <span>{t("bo2.today.tip.revenue")}</span><span className="num">{rub(hovered.revenueEUR)} €</span>
          <span>{t("bo2.today.tip.profit")}</span><b className="num">{hovered.profitEUR < 0 ? "−" : ""}{rub(Math.abs(hovered.profitEUR))} €</b>
          <span>{t("bo2.today.tip.margin")}</span><span className="num">{hovered.revenueEUR ? `${Math.round(hovered.profitEUR / hovered.revenueEUR * 100)}%` : "—"}</span>
        </div>
      </div>}
    </div>
  </section>;
}

export function TodayPage() {
  const { t } = useI18n();
  const { can } = useSession();
  const summary = useTodaySummary();
  const quick = useQuickActions();
  const activity = useActivity(10);
  const [open, setOpen] = useState<TodayDirectionKey | null>(null);
  const now = uiNow();
  const canOperate = can("operations.view");
  const sums = summary.data && summary.data.directions && Array.isArray(summary.data.events) && Array.isArray(summary.data.readiness) ? summary.data : undefined;
  const linkOf = (item: TodayItemDTO) => todayRefLink(item.ref, canOperate);
  const linkWord = (item: TodayItemDTO) => ({ project: t("bo2.today.link.project"), venues: t("bo2.today.link.venue"), warehouse: t("bo2.today.link.document") } as Record<string, string>)[item.ref.kind] ?? t("bo2.today.link.open");
  const today = fmt({ year: "numeric", month: "2-digit", day: "2-digit" }, now).split(".").reverse().join("-");
  const eyebrow = `SEVER / OPS · ${fmt({ weekday: "short", day: "numeric", month: "short" }, now).replace(/[.,]/g, "").toUpperCase()} · ${fmt({ hour: "2-digit", minute: "2-digit" }, now)}`;
  const rangeLabel = `${dayLabel(todayDay(now)).split(" ")[0]}–${dayLabel(todayDay(now) + 9)}`;
  const next = sums?.nextProject ?? null;
  const quickCards: (TodayQuickActionDTO & { icon: string })[] = (Array.isArray(quick.data) ? quick.data : []).map(action => ({ ...action, icon: action.ref.kind === "warehouse" ? "warehouse" : "document" }));
  const events = sums?.events ?? [];
  const items = Array.isArray(activity.data) ? activity.data : [];

  return <div className="bo2-today">
    <div className="bo2-today-main">
      <section className="bo2-hero">
        <div className="bo2-hero-clip"><div className="bo2-hero-scan" /></div>
        <span className="bo2-hero-corner" style={{ left: 10, top: 10, borderWidth: "1px 0 0 1px" }} /><span className="bo2-hero-corner" style={{ right: 10, top: 10, borderWidth: "1px 1px 0 0" }} />
        <span className="bo2-hero-corner" style={{ left: 10, bottom: 10, borderWidth: "0 0 1px 1px" }} /><span className="bo2-hero-corner" style={{ right: 10, bottom: 10, borderWidth: "0 1px 1px 0" }} />
        <div className="bo2-hero-body">
          <span className="bo2-hero-eyebrow"><span className="bo2-live" />{eyebrow}</span>
          <div className="bo2-dirs">{sums && DIRECTIONS.map(key => {
            const direction = sums.directions[key];
            return <Direction key={key} id={key} label={t(`bo2.today.dir.${key}`)} aria={`${t(`bo2.today.dir.${key}`)}: ${t(`bo2.today.dir.aria.${direction.state}`)}`} state={direction.state} count={direction.count} items={direction.items} open={open === key} onOpen={() => setOpen(key)} onClose={() => setOpen(current => (current === key ? null : current))} linkOf={linkOf} linkWord={linkWord} />;
          })}</div>
          {next && <span className="bo2-hero-next num">{next.title} · {next.when}</span>}
          {sums && <div className="bo2-chips">{sums.readiness.map(chip => <Readiness key={chip.label} chip={chip} />)}</div>}
          <div className="bo2-hero-actions">
            {next && <Link className="bo2-t-btn is-primary" to={todayRefLink(next.primaryAction.ref, canOperate)}>{next.primaryAction.label}</Link>}
            <Link className="bo2-t-btn" to="/backoffice-v2/resources">{t("bo2.today.checkAvailability")}</Link>
          </div>
        </div>
        <div className="bo2-hero-art"><span className="bo2-hero-tag">{t("bo2.today.techProd")}</span><div dangerouslySetInnerHTML={{ __html: HERO_CASE_SVG }} style={{ position: "absolute", inset: 0 }} /></div>
      </section>
      <div className="bo2-qas">
        <QuickCard primary icon="availability" to="/backoffice-v2/resources" title={t("bo2.today.qa.availabilityTitle")} subtitle={t("bo2.today.qa.availabilityHint")} />
        <QuickCard icon="project" to="/backoffice-v2/projects?tab=list" title={t("bo2.today.qa.newProject")} subtitle={t("bo2.today.qa.newProjectHint")} />
        {quickCards.slice(0, 2).map(card => <QuickCard key={`${card.ref.kind}-${card.ref.id ?? ""}-${card.ref.tab ?? ""}`} context icon={card.icon} to={todayRefLink(card.ref, canOperate)} title={card.title} subtitle={card.subtitle} />)}
      </div>
      <ProfitCard canView={can("finance.view")} />
    </div>
    <aside className="bo2-today-side">
      <div className="bo2-side-head"><h2>{t("bo2.today.events")}</h2><span>{rangeLabel}</span></div>
      {events.length ? events.map((event, index) => <Event key={`${event.date}-${index}`} event={event} to={todayRefLink(event.ref, canOperate)} today={today} />) : <p className="bo2-empty">{summary.isError ? t("bo2.today.loadFailed") : t("bo2.today.eventsEmpty")}</p>}
      <div className="bo2-side-head is-second"><h2>{t("bo2.today.activity")}</h2></div>
      {items.length ? items.map((item, index) => <ActivityRow key={`${item.at}-${index}`} item={item} now={now} />) : <p className="bo2-empty">{activity.isError ? t("bo2.today.loadFailed") : t("bo2.today.activityEmpty")}</p>}
    </aside>
  </div>;
}
