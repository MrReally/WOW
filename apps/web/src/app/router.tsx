import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { lazy, Suspense, useSyncExternalStore, type ReactNode } from "react";
import type { Permission } from "@sever/contracts";
import { useSession } from "./session.ts";
import { workspacesFor } from "./workspaces.ts";
import { ApexPage } from "../features/apex/ApexPage.tsx";
import { OperationsPage } from "../features/operations/OperationsPage.tsx";
import { OperationsProjectPage } from "../features/operations/OperationsProjectPage.tsx";
import { WarehousePage } from "../features/warehouse/WarehousePage.tsx";
import { UnitDetailPage } from "../features/warehouse/UnitDetailPage.tsx";
import { ProjectsPage } from "../features/projects/ProjectsPage.tsx";
import { SiteOrdersRoute } from "../features/siteOrders/SiteOrdersPage.tsx";
import { ContractorsPage } from "../features/contractors/ContractorsPage.tsx";
import { CrewPage } from "../features/crew/CrewPage.tsx";
import { MySettingsPage } from "../features/settings/MySettingsPage.tsx";
import { VenuesPage } from "../features/venues/VenuesPage.tsx";
import { SuppliesPage } from "../features/supplies/SuppliesPage.tsx";

import { Loading } from "../ui-kit/index.ts";

// Keep heavier workspaces in route-local assets, each within the PWA precache budget.
const BackofficeShell = lazy(() => import("../backoffice2/shell/BackofficeShell.tsx").then(module => ({ default: module.BackofficeShell })));
const BackofficePage = lazy(() => import("../features/backoffice/BackofficePage.tsx").then(module => ({ default: module.BackofficePage })));
const StagePlanPage = lazy(() => import("../features/plans/StagePlanPage.tsx").then(module => ({ default: module.StagePlanPage })));
const FinancePage = lazy(() => import("../features/finance/FinancePage.tsx").then(module => ({ default: module.FinancePage })));
const InvoicePage = lazy(() => import("../features/finance/InvoicePage.tsx").then(module => ({ default: module.InvoicePage })));
const ProjectDetailPage = lazy(() => import("../features/projects/ProjectDetailPage.tsx").then(module => ({ default: module.ProjectDetailPage })));
const SettingsPage = lazy(() => import("../features/settings/SettingsPage.tsx").then(module => ({ default: module.SettingsPage })));

const desktopMedia = "(min-width: 1200px)";
function subscribeViewport(callback: () => void) { const media = window.matchMedia(desktopMedia); media.addEventListener("change", callback); return () => media.removeEventListener("change", callback); }
function BackofficeRedirect() {
  const { pathname, search, hash } = useLocation();
  const params = new URLSearchParams(search);
  // V1 workspace links can target records with no standalone v2 page.
  const legacy = params.has("domain") || params.has("id");
  const target = legacy ? "/backoffice-old" : pathname.replace(/^\/backoffice/i, "/backoffice-v2");
  return <Navigate replace to={{ pathname: target, search, hash }} />;
}

function BackofficeEntry() {
  const desktop = useSyncExternalStore(subscribeViewport, () => window.matchMedia(desktopMedia).matches, () => false);
  return desktop ? <BackofficeShell /> : <BackofficePage />;
}

export function AppRouter() {
  const { can } = useSession();
  const home = workspacesFor(can)[0]?.route ?? "/apex";

  // Client-side permission gate: typing a URL must not reveal an off-limits
  // screen. (The API also enforces this — this just avoids a forbidden page.)
  function Guard({ allow, children }: { allow: Permission[]; children: ReactNode }) {
    if (!can(...allow)) return <Navigate to={home} replace />;
    return <>{children}</>;
  }

  return (
    <Suspense fallback={<Loading />}><Routes>
      <Route path="/" element={<Navigate to={home} replace />} />
      <Route path="/backoffice-old" element={<Guard allow={["backoffice.access"]}><BackofficePage /></Guard>} />
      <Route path="/backoffice/*" element={<Guard allow={["backoffice.access"]}><BackofficeRedirect /></Guard>} />
      <Route path="/backoffice-v2/*" element={<Guard allow={["backoffice.access"]}><BackofficeEntry /></Guard>} />
      <Route path="/apex" element={<Guard allow={["apex.view"]}><ApexPage /></Guard>} />
      <Route path="/operations" element={<Guard allow={["operations.view"]}><OperationsPage /></Guard>} />
      <Route path="/operations/projects/:id" element={<Guard allow={["operations.view"]}><OperationsProjectPage /></Guard>} />
      <Route path="/warehouse" element={<Guard allow={["warehouse.view"]}><WarehousePage /></Guard>} />
      <Route path="/warehouse/units/:id" element={<Guard allow={["warehouse.view"]}><UnitDetailPage /></Guard>} />
      <Route path="/supplies" element={<Guard allow={["supplies.view"]}><SuppliesPage /></Guard>} />
      <Route path="/venues" element={<Guard allow={["venues.view", "venues.manage", "venues.archive", "venues.delete"]}><VenuesPage /></Guard>} />
      <Route path="/projects" element={<Guard allow={["projects.view"]}><ProjectsPage /></Guard>} />
      <Route path="/site-orders/:id?" element={<Guard allow={["siteOrders.view"]}><SiteOrdersRoute /></Guard>} />
      <Route path="/projects/:id" element={<Guard allow={["projects.view"]}><ProjectDetailPage /></Guard>} />
      <Route path="/projects/:id/plan" element={<Guard allow={["plans.view", "plans.manage", "operations.view"]}><StagePlanPage /></Guard>} />
      <Route path="/projects/:id/invoice" element={<Guard allow={["finance.view"]}><InvoicePage /></Guard>} />
      <Route path="/contractors" element={<Guard allow={["projects.reservation.manage", "finance.view"]}><ContractorsPage /></Guard>} />
      <Route path="/crew" element={<Guard allow={["people.view"]}><CrewPage /></Guard>} />
      <Route path="/finance" element={<Guard allow={["finance.view"]}><FinancePage /></Guard>} />
      {/* Personal settings — every signed-in user, no permission gate. */}
      <Route path="/me" element={<MySettingsPage />} />
      <Route
        path="/settings"
        element={<Guard allow={["people.view", "people.manage", "roles.manage", "telegram.inbox.manage", "finance.manage", "projects.manage"]}><SettingsPage /></Guard>}
      />
      <Route path="*" element={<Navigate to={home} replace />} />
    </Routes></Suspense>
  );
}



