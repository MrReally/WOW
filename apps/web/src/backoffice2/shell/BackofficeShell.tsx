import { useEffect, useState } from "react";
import { Link, Navigate, useLocation, useSearchParams } from "react-router-dom";
import type { Permission } from "@sever/contracts";
import { NavIcon } from "./NavIcon.tsx";
import { useI18n } from "../../app/i18n.tsx";
import { EquipmentPage } from "../pages/EquipmentPage.tsx";
import { OperationsPage } from "../pages/OperationsPage.tsx";
import { TodayPage } from "../pages/TodayPage.tsx";
import { ContractorsScreen, FinanceScreen, PeopleScreen, SettingsScreen, SiteOrdersScreen, SuppliesScreen, UnitScreen, VenuesScreen, WarehouseScreen } from "../pages/LegacyScreens.tsx";
import { ProjectsPage } from "../pages/ProjectsPage.tsx";
import { ProjectSchedulePage } from "../pages/ProjectSchedulePage.tsx";
import { ProjectProblemsPage } from "../pages/ProjectProblemsPage.tsx";
import { DocumentsPage } from "../pages/DocumentsPage.tsx";
import { ResourcesPage } from "../pages/ResourcesPage.tsx";
import { NotificationsBell } from "../../features/notifications/NotificationsBell.tsx";
import { GlobalSearch } from "../../features/search/GlobalSearch.tsx";
import { useSession } from "../../app/session.ts";
import { FIXTURE_MODE, uiNow } from "../../lib/fixtureMode.ts";
import { useSupplyStock } from "../../features/supplies/hooks.ts";
import { useSiteOrderQueue } from "../../features/siteOrders/hooks.ts";
import { useTodaySummary } from "../hooks/today.ts";
import "../theme/fonts-v2.css";
import "../theme/tokens-v2.css";
import "./shell.css";

type Key = Parameters<ReturnType<typeof useI18n>["t"]>[0];
type Item = { id: string; label: Key; icon: string; permissions: Permission[]; tabs?: { id: string; label: Key }[] };
const item = (id: string, label: Key, icon: string, permissions: Permission[], tabs?: [string, Key][]): Item => ({ id, label, icon, permissions, tabs: tabs?.map(([id, label]) => ({ id, label })) });
const groups: { label: Key; items: Item[] }[] = [
  { label: "bo2.work", items: [item("", "bo2.today", "◷", ["apex.view"]), item("resources", "bo2.resources", "☷", ["projects.view"]), item("projects", "bo2.projects", "▤", ["projects.view"], [["list","bo2.list"],["schedule","bo2.schedule"],["calendar","bo2.calendar"],["problems","bo2.problems"],["requests","bo2.requests"]]), item("operations", "bo2.operations", "☷", ["operations.view"])] },
  { label: "bo2.accounting", items: [item("warehouse", "bo2.warehouse", "◇", ["warehouse.view"], [["overview","bo2.overview"],["equipment","bo2.equipment"],["repair","bo2.repair"],["installations","bo2.installations"],["cables","bo2.cables"],["inventory","bo2.inventory"],["documents","bo2.documents"]]), item("supplies", "bo2.supplies", "♧", ["supplies.view"], [["stock","bo2.stock"],["buy","bo2.buy"],["history","bo2.history"],["thresholds","bo2.thresholds"]]), item("finance", "bo2.finance", "▣", ["finance.view"], [["summary","bo2.summary"],["operations","bo2.operations"],["debts","bo2.debts"],["accounts","bo2.accounts"],["payback","bo2.payback"],["invoices","bo2.invoices"]])] },
  { label: "bo2.directories", items: [item("venues", "bo2.venues", "⌖", ["venues.view","venues.manage","venues.archive","venues.delete"], [["places","bo2.places"],["fleet","bo2.fleet"],["archive","bo2.archive"]]), item("contractors", "bo2.contractors", "▢", ["projects.reservation.manage","finance.view"]), item("people", "bo2.people", "♙", ["people.view"], [["people","bo2.people"],["applications","bo2.applications"],["deleted","bo2.deleted"]]), item("settings", "bo2.settings", "⚙", ["people.view","people.manage","roles.manage","telegram.inbox.manage","finance.manage","projects.manage"])] },
];
const all = groups.flatMap(group => group.items);

const stamp = (at: number) => { const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Belgrade", ...o }).format(new Date(at)); const day = f({ weekday: "short" }).replace(".", ""); return `${day.charAt(0).toUpperCase()}${day.slice(1)} ${f({ day: "numeric", month: "short" }).replace(".", "")} · ${f({ hour: "2-digit", minute: "2-digit" })}`; };
const initialsOf = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]!.toUpperCase()).join("");

export function BackofficeShell() {
  const { can, user } = useSession();
  const { t } = useI18n();
  const { pathname, search, hash } = useLocation();
  const [searchParams] = useSearchParams();
  const [searchOpen, setSearchOpen] = useState(false);
  const [now, setNow] = useState(() => uiNow());
  const siteOrders = useSiteOrderQueue();
  const summary = useTodaySummary();
  const stock = useSupplyStock();
  useEffect(() => { const timer = window.setInterval(() => setNow(uiNow()), 60_000); return () => window.clearInterval(timer); }, []);
  useEffect(() => { const onKey = (event: KeyboardEvent) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); setSearchOpen(true); } }; window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey); }, []);
  const section = pathname.slice("/backoffice-v2".length).split("/").filter(Boolean)[0] ?? "";
  const active = all.find(entry => entry.id === section);
  const [expanded, setExpanded] = useState<string | null>(active?.tabs ? active.id : null);
  useEffect(() => { if (active?.tabs) setExpanded(active.id); }, [active?.id]);
  const tab = searchParams.get("tab") ?? active?.tabs?.[0]?.id;
  const permitted = active && can(...active.permissions);
  const today = summary.data && summary.data.directions && Array.isArray(summary.data.readiness) ? summary.data : undefined;
  const badges: Record<string, number> = { "": today ? today.readiness.filter(chip => !chip.ok).length : 0, warehouse: today?.directions.warehouse?.count ?? 0, people: today?.directions.people?.count ?? 0, supplies: Array.isArray(stock.data) ? stock.data.filter(row => row.needsReorder).length : 0 };
  const name = user?.displayName ?? "";
  const title = section === "" ? t("bo2.today.heading") : active ? t(active.label) : "SEVER";
  if (!section && !permitted) {
    const first = all.find(entry => can(...entry.permissions));
    if (first) return <Navigate replace to={{ pathname: "/backoffice-v2/" + first.id, search, hash }} />;
  }
  return <div className="bo2 bo2-shell" data-theme="dark">
    <aside className="bo2-nav"><div className="bo2-brand"><svg className="bo2-logo" aria-label="SEVER" role="img" viewBox="0 0 1034 1034" width="26" height="26"><path fill="#fff" fillRule="evenodd" d="M517 28L600 375L737 310L665 440L1015 522L665 605L737 743L600 680L517 1022L434 680L297 743L369 605L18 522L369 440L297 310L434 375ZM517 362L545 498L682 527L545 553L517 692L489 553L352 527L489 498Z" /></svg><span className="bo2-brand-text"><strong>SEVER</strong><small>TECHNICAL PRODUCTION</small></span></div>
      <nav>{groups.map(group => <section key={group.label}><h2>{t(group.label)}</h2>{group.items.filter(entry => can(...entry.permissions)).map(entry => {
        const href = `/backoffice-v2${entry.id ? `/${entry.id}` : ""}`;
        const selected = entry.id === section;
        const badge = badges[entry.id] ?? 0;
        return <div key={entry.id || "today"}><div className={`bo2-navrow${selected ? " is-active" : ""}`}><Link to={href} title={t(entry.label)} onClick={() => { if (entry.tabs) setExpanded(expanded === entry.id ? null : entry.id); }}><NavIcon id={entry.id} /><span className="bo2-navrow-label">{t(entry.label)}</span>{badge > 0 && <span className="bo2-badge num">{badge}</span>}</Link>{entry.tabs && <button type="button" aria-expanded={expanded === entry.id} aria-label={t(entry.label)} onClick={() => setExpanded(expanded === entry.id ? null : entry.id)}><svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M3.5 2l3 3-3 3" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg></button>}</div>
          {entry.tabs && expanded === entry.id && <div className="bo2-subnav">{entry.tabs.filter(sub => entry.id !== "projects" || (sub.id === "problems" ? can("apex.view") : sub.id === "requests" ? siteOrders.enabled : true)).map(sub => <Link key={sub.id} className={selected && tab === sub.id ? "is-active" : ""} to={`${href}?tab=${sub.id}`}>{t(sub.label)}{sub.id === "requests" && siteOrders.needsAttention > 0 ? ` · ${siteOrders.needsAttention}` : ""}</Link>)}</div>}</div>;
      })}</section>)}</nav>
      <div className="bo2-nav-footer">{!FIXTURE_MODE && <Link className="bo2-old-link" to="/backoffice-old">{t("bo2.old")}</Link>}<div className="bo2-user"><span className="bo2-avatar">{initialsOf(name)}</span><span><b>{name}</b><br />{user?.roleName ?? ""}</span></div></div>
    </aside>
    <div className="bo2-main"><header className="bo2-top"><strong>{title}</strong><span className="bo2-top-gap" /><button className="bo2-search" type="button" onClick={() => setSearchOpen(true)}><svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" /></svg><input readOnly placeholder={t("bo2.search")} aria-label={t("bo2.search")} tabIndex={-1} /><kbd>⌘K</kbd></button><NotificationsBell /><time className="num">{stamp(now)}</time></header><main className={`bo2-content${section === "" ? " is-flush" : ""}`}>{!permitted && <p>{t("bo2.est.noAccess")}</p>}{permitted && (section === "" ? <TodayPage /> : section === "settings" ? <SettingsScreen /> : section === "supplies" ? <SuppliesScreen tab={tab} /> : section === "venues" ? <VenuesScreen /> : section === "contractors" ? <ContractorsScreen /> : section === "people" ? <PeopleScreen tab={tab} /> : section === "finance" ? <FinanceScreen tab={tab} /> : pathname.startsWith("/backoffice-v2/warehouse/units/") ? <UnitScreen /> : section === "operations" ? <OperationsPage /> : section === "resources" ? <ResourcesPage /> : section === "projects" && tab === "problems" ? can("apex.view") ? <ProjectProblemsPage /> : <p>{t("bo2.pending")}</p> : section === "projects" && tab === "requests" ? <SiteOrdersScreen /> : section === "projects" && (tab === "schedule" || tab === "calendar") ? <ProjectSchedulePage view={tab} /> : section === "projects" && (tab === "list" || pathname.startsWith("/backoffice-v2/projects/")) ? <ProjectsPage id={pathname.split("/")[3]} /> : section === "warehouse" && tab === "equipment" ? <EquipmentPage /> : section === "warehouse" && (tab === "documents" || pathname.startsWith("/backoffice-v2/warehouse/documents/")) ? <DocumentsPage id={pathname.split("/")[4]} /> : section === "warehouse" ? <WarehouseScreen tab={tab} /> : <p>{t("bo2.pending")}</p>)}</main></div>
    <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
  </div>;
}


















