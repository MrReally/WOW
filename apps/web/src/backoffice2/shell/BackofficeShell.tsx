import { useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import type { Permission } from "@sever/contracts";
import { NavIcon } from "./NavIcon.tsx";
import { useI18n } from "../../app/i18n.tsx";
import { SettingsSummaryPage } from "../pages/SettingsSummaryPage.tsx";
import { EquipmentPage } from "../pages/EquipmentPage.tsx";
import { SuppliesPage } from "../pages/SuppliesPage.tsx";
import { ContractorsDirectory, PeopleDirectory, VenuesDirectory } from "../pages/Directories.tsx";
import { FinanceTransactionsPage } from "../pages/FinanceTransactionsPage.tsx";
import { FinanceAccountsPage } from "../pages/FinanceAccountsPage.tsx";
import { OperationsPage } from "../pages/OperationsPage.tsx";
import { TodayPage } from "../pages/TodayPage.tsx";
import { ProjectsPage } from "../pages/ProjectsPage.tsx";
import { ProjectSchedulePage } from "../pages/ProjectSchedulePage.tsx";
import { ProjectProblemsPage } from "../pages/ProjectProblemsPage.tsx";
import { DocumentsPage } from "../pages/DocumentsPage.tsx";
import { ResourcesPage } from "../pages/ResourcesPage.tsx";
import { NotificationsBell } from "../../features/notifications/NotificationsBell.tsx";
import { GlobalSearch } from "../../features/search/GlobalSearch.tsx";
import { useSession } from "../../app/session.ts";
import "../theme/fonts-v2.css";
import "../theme/tokens-v2.css";
import "./shell.css";

type Key = Parameters<ReturnType<typeof useI18n>["t"]>[0];
type Item = { id: string; label: Key; icon: string; permissions: Permission[]; tabs?: { id: string; label: Key }[] };
const item = (id: string, label: Key, icon: string, permissions: Permission[], tabs?: [string, Key][]): Item => ({ id, label, icon, permissions, tabs: tabs?.map(([id, label]) => ({ id, label })) });
const groups: { label: Key; items: Item[] }[] = [
  { label: "bo2.work", items: [item("", "bo2.today", "◷", ["apex.view"]), item("resources", "bo2.resources", "☷", ["projects.view"]), item("projects", "bo2.projects", "▤", ["projects.view"], [["list","bo2.list"],["schedule","bo2.schedule"],["calendar","bo2.calendar"],["problems","bo2.problems"]]), item("operations", "bo2.operations", "☷", ["operations.view"])] },
  { label: "bo2.accounting", items: [item("warehouse", "bo2.warehouse", "◇", ["warehouse.view"], [["overview","bo2.overview"],["equipment","bo2.equipment"],["repair","bo2.repair"],["installations","bo2.installations"],["cables","bo2.cables"],["inventory","bo2.inventory"],["documents","bo2.documents"]]), item("supplies", "bo2.supplies", "♧", ["supplies.view"], [["stock","bo2.stock"],["buy","bo2.buy"],["history","bo2.history"],["thresholds","bo2.thresholds"]]), item("finance", "bo2.finance", "▣", ["finance.view"], [["summary","bo2.summary"],["operations","bo2.operations"],["debts","bo2.debts"],["accounts","bo2.accounts"],["payback","bo2.payback"],["invoices","bo2.invoices"]])] },
  { label: "bo2.directories", items: [item("venues", "bo2.venues", "⌖", ["venues.view","venues.manage","venues.archive","venues.delete"], [["places","bo2.places"],["fleet","bo2.fleet"],["archive","bo2.archive"]]), item("contractors", "bo2.contractors", "▢", ["projects.reservation.manage","finance.view"]), item("people", "bo2.people", "♙", ["people.view"], [["people","bo2.people"],["applications","bo2.applications"],["deleted","bo2.deleted"]]), item("settings", "bo2.settings", "⚙", ["people.view","people.manage","roles.manage","telegram.inbox.manage","finance.manage","projects.manage"])] },
];
const all = groups.flatMap(group => group.items);

export function BackofficeShell() {
  const { can, user } = useSession();
  const { t } = useI18n();
  const { pathname } = useLocation();
  const [searchParams] = useSearchParams();
  const [searchOpen, setSearchOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), 60_000); return () => window.clearInterval(timer); }, []);
  useEffect(() => { const onKey = (event: KeyboardEvent) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); setSearchOpen(true); } }; window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey); }, []);
  const section = pathname.slice("/backoffice-v2".length).split("/").filter(Boolean)[0] ?? "";
  const active = all.find(entry => entry.id === section);
  const [expanded, setExpanded] = useState<string | null>(active?.tabs ? active.id : null);
  useEffect(() => { if (active?.tabs) setExpanded(active.id); }, [active?.id]);
  const tab = searchParams.get("tab") ?? active?.tabs?.[0]?.id;
  const permitted = active && can(...active.permissions);
  return <div className="bo2 bo2-shell" data-theme="dark">
    <aside className="bo2-nav"><div className="bo2-brand"><svg aria-hidden="true" viewBox="0 0 1033 1050" width="25" height="25"><path fill="currentColor" fillRule="evenodd" d="M517 28L600 375L737 310L665 440L1015 522L665 605L737 743L600 680L517 1022L434 680L297 743L369 605L18 522L369 440L297 310L434 375ZM517 362L545 498L682 527L545 553L517 692L489 553L352 527L489 498Z" /></svg><span className="bo2-brand-text"><strong>SEVER</strong><small>TECHNICAL PRODUCTION</small></span></div>
      <nav>{groups.map(group => <section key={group.label}><h2>{t(group.label)}</h2>{group.items.filter(entry => can(...entry.permissions)).map(entry => {
        const href = `/backoffice-v2${entry.id ? `/${entry.id}` : ""}`;
        const selected = entry.id === section;
        return <div key={entry.id || "today"}><div className={`bo2-navrow${selected ? " is-active" : ""}`}><Link to={href} onClick={() => { if (entry.tabs) setExpanded(expanded === entry.id ? null : entry.id); }}><NavIcon id={entry.id} />{t(entry.label)}</Link>{entry.tabs && <button type="button" aria-expanded={expanded === entry.id} aria-label={t(entry.label)} onClick={() => setExpanded(expanded === entry.id ? null : entry.id)}>›</button>}</div>
          {entry.tabs && expanded === entry.id && <div className="bo2-subnav">{entry.tabs.filter(sub => !(entry.id === "projects" && sub.id === "problems") || can("apex.view")).map(sub => <Link key={sub.id} className={selected && tab === sub.id ? "is-active" : ""} to={`${href}?tab=${sub.id}`}>{t(sub.label)}</Link>)}</div>}</div>;
      })}</section>)}</nav>
      <div className="bo2-nav-footer"><Link to="/backoffice-old">{t("bo2.old")}</Link><span>{user?.displayName ?? ""}</span></div>
    </aside>
    <div className="bo2-main"><header className="bo2-top"><strong>{active ? t(active.label) : "SEVER"}</strong><button className="bo2-search" type="button" onClick={() => setSearchOpen(true)}>{t("bo2.search")}</button><span>⌘K</span><NotificationsBell /><time>{new Intl.DateTimeFormat("ru-RU", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(now)}</time></header><main className="bo2-content">{permitted && (section === "" ? <TodayPage /> : section === "settings" ? <SettingsSummaryPage /> : section === "supplies" && tab === "stock" ? <SuppliesPage /> : section === "venues" && tab === "places" ? <VenuesDirectory /> : section === "contractors" ? <ContractorsDirectory /> : section === "people" && tab === "people" ? <PeopleDirectory /> : section === "finance" && tab === "operations" ? <FinanceTransactionsPage /> : section === "finance" && tab === "accounts" ? <FinanceAccountsPage /> : section === "operations" ? <OperationsPage /> : section === "resources" ? <ResourcesPage /> : section === "projects" && tab === "problems" ? can("apex.view") ? <ProjectProblemsPage /> : <p>{t("bo2.pending")}</p> : section === "projects" && (tab === "schedule" || tab === "calendar") ? <ProjectSchedulePage view={tab} /> : section === "projects" && (tab === "list" || pathname.startsWith("/backoffice-v2/projects/")) ? <ProjectsPage id={pathname.split("/")[3]} /> : section === "warehouse" && tab === "equipment" ? <EquipmentPage /> : section === "warehouse" && (tab === "documents" || pathname.startsWith("/backoffice-v2/warehouse/documents/")) ? <DocumentsPage id={pathname.split("/")[4]} /> : <p>{t("bo2.pending")}</p>)}</main></div>
    <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
  </div>;
}


















