import { Route, Routes, useSearchParams } from "react-router-dom";
import { FinancePage, type FinanceTab } from "../../features/finance/FinancePage.tsx";
import { CrewPage, type CrewTab } from "../../features/crew/CrewPage.tsx";
import { VenuesPage } from "../../features/venues/VenuesPage.tsx";
import { ContractorsPage } from "../../features/contractors/ContractorsPage.tsx";
import { SettingsPage } from "../../features/settings/SettingsPage.tsx";
import { SiteOrdersPage } from "../../features/siteOrders/SiteOrdersPage.tsx";
import { SuppliesPage, type Tab as SuppliesTab } from "../../features/supplies/SuppliesPage.tsx";
import { WarehousePage, type WarehouseTab } from "../../features/warehouse/WarehousePage.tsx";
import { UnitDetailPage } from "../../features/warehouse/UnitDetailPage.tsx";
import { LegacyApp } from "../ui/LegacyApp.tsx";
import { FinanceSummaryPage } from "./FinanceSummaryPage.tsx";
import { FinanceOperationsPage } from "./FinanceOperationsPage.tsx";
import { WarehouseOverviewSummary } from "./WarehouseOverviewSummary.tsx";
import "./hosted-screens.css";

/** Finished working screens hosted in the v2 shell; the side menu tab picks their starting tab. */
const FINANCE: Record<string, FinanceTab> = { summary: "summary", operations: "transactions", debts: "debts", accounts: "accounts", payback: "payback", invoices: "summary" };
const SUPPLIES: Record<string, SuppliesTab> = { stock: "stock", buy: "reorder", history: "history", thresholds: "settings" };
const WAREHOUSE: Record<string, WarehouseTab> = { overview: "dashboard", repair: "repair", installations: "installed", cables: "cables", inventory: "stocklist" };

export const FinanceScreen = ({ tab }: { tab?: string }) => tab === "summary" || !tab ? <FinanceSummaryPage /> : tab === "operations" ? <FinanceOperationsPage /> : <div className="bo2-host bo2-host--finance"><LegacyApp><FinancePage key={tab} initialTab={FINANCE[tab] ?? "summary"} /></LegacyApp></div>;
export const SuppliesScreen = ({ tab }: { tab?: string }) => <div className="bo2-host bo2-host--supplies"><LegacyApp><SuppliesPage key={tab} initialTab={SUPPLIES[tab ?? ""] ?? "stock"} /></LegacyApp></div>;
export const WarehouseScreen = ({ tab }: { tab?: string }) => <div className={`bo2-host bo2-host--warehouse${tab === "overview" || !tab ? " bo2-host--warehouse-overview" : ""}`}>{(tab === "overview" || !tab) && <WarehouseOverviewSummary />}<LegacyApp><WarehousePage key={tab} initialTab={WAREHOUSE[tab ?? ""] ?? "dashboard"} /></LegacyApp></div>;
export const PeopleScreen = ({ tab }: { tab?: string }) => <div className="bo2-host bo2-host--people"><LegacyApp><CrewPage key={tab} initialTab={(["people", "applications", "deleted"].includes(tab ?? "") ? tab : "people") as CrewTab} /></LegacyApp></div>;
export const VenuesScreen = () => {
  const [params] = useSearchParams();
  const tab = params.get("tab");
  return <div className="bo2-host bo2-host--venues"><LegacyApp><VenuesPage key={tab} tab={tab === "fleet" || tab === "archive" ? tab : "places"} /></LegacyApp></div>;
};
export const ContractorsScreen = () => <div className="bo2-host bo2-host--contractors"><LegacyApp><ContractorsPage /></LegacyApp></div>;
export const SettingsScreen = () => <div className="bo2-host bo2-host--settings"><LegacyApp><SettingsPage /></LegacyApp></div>;
export const SiteOrdersScreen = () => {
  const [params, setParams] = useSearchParams();
  return <div className="bo2-host"><LegacyApp><SiteOrdersPage orderId={params.get("order")} onOpen={id => setParams(id ? { tab: "requests", order: id } : { tab: "requests" })} /></LegacyApp></div>;
};
export const UnitScreen =() => <LegacyApp><Routes><Route path="warehouse/units/:id" element={<UnitDetailPage />} /></Routes></LegacyApp>;
