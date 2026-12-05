import { Route, Routes } from "react-router-dom";
import { FinancePage, type FinanceTab } from "../../features/finance/FinancePage.tsx";
import { CrewPage, type CrewTab } from "../../features/crew/CrewPage.tsx";
import { VenuesPage } from "../../features/venues/VenuesPage.tsx";
import { ContractorsPage } from "../../features/contractors/ContractorsPage.tsx";
import { SettingsPage } from "../../features/settings/SettingsPage.tsx";
import { SuppliesPage, type Tab as SuppliesTab } from "../../features/supplies/SuppliesPage.tsx";
import { WarehousePage, type WarehouseTab } from "../../features/warehouse/WarehousePage.tsx";
import { UnitDetailPage } from "../../features/warehouse/UnitDetailPage.tsx";
import { LegacyApp } from "../ui/LegacyApp.tsx";

/** Finished working screens hosted in the v2 shell; the side menu tab picks their starting tab. */
const FINANCE: Record<string, FinanceTab> = { summary: "summary", operations: "transactions", debts: "debts", accounts: "accounts", payback: "payback", invoices: "summary" };
const SUPPLIES: Record<string, SuppliesTab> = { stock: "stock", buy: "reorder", history: "history", thresholds: "settings" };
const WAREHOUSE: Record<string, WarehouseTab> = { overview: "dashboard", repair: "repair", installations: "installed", cables: "cables", inventory: "stocklist" };

export const FinanceScreen = ({ tab }: { tab?: string }) => <LegacyApp><FinancePage key={tab} initialTab={FINANCE[tab ?? ""] ?? "summary"} /></LegacyApp>;
export const SuppliesScreen = ({ tab }: { tab?: string }) => <LegacyApp><SuppliesPage key={tab} initialTab={SUPPLIES[tab ?? ""] ?? "stock"} /></LegacyApp>;
export const WarehouseScreen = ({ tab }: { tab?: string }) => <LegacyApp><WarehousePage key={tab} initialTab={WAREHOUSE[tab ?? ""] ?? "dashboard"} /></LegacyApp>;
export const PeopleScreen = ({ tab }: { tab?: string }) => <LegacyApp><CrewPage key={tab} initialTab={(["people", "applications", "deleted"].includes(tab ?? "") ? tab : "people") as CrewTab} /></LegacyApp>;
export const VenuesScreen = () => <LegacyApp><VenuesPage /></LegacyApp>;
export const ContractorsScreen = () => <LegacyApp><ContractorsPage /></LegacyApp>;
export const SettingsScreen = () => <LegacyApp><SettingsPage /></LegacyApp>;
export const UnitScreen = () => <LegacyApp><Routes><Route path="warehouse/units/:id" element={<UnitDetailPage />} /></Routes></LegacyApp>;
