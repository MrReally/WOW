// `?fixture=demo`: a read-only demo mode shared by every backoffice screen (spec/08-parity-method.md, step 3).
// Read once per page load, like the older `?demo` switch: following links inside the app keeps it on, a reload without
// the parameter turns it off. Nothing is ever sent to the server in this mode, and "now" is frozen at the reference time.
import type { Finance } from "@sever/contracts";
import { buildProfitSeries } from "@sever/contracts";
import warehouseFixture from "../backoffice2/fixtures/30-warehouse-overview.json";

export const FIXTURE_MODE = new URLSearchParams(window.location.search).get("fixture") === "demo";
/** 10 June 2026, 10:40 Europe/Belgrade: the moment every reference screenshot was taken at. */
export const FIXTURE_NOW = Date.parse("2026-06-10T10:40:00+02:00");
/** Current time of the UI: real time normally, frozen in the demo mode. */
export const uiNow = () => (FIXTURE_MODE ? FIXTURE_NOW : Date.now());

class FixtureError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const ME = {
  user: { id: "fixture-user", email: null, telegramId: null, telegramUsername: null, displayName: "Максим Белов", roleId: null, roleName: "менеджер проектов", firstName: "Максим", lastName: "Белов", patronymic: null, nickname: null, phone: null, hourlyRateEUR: null, mustChangePassword: false, active: true, usePhotoAsAvatar: false, photoUrl: null },
  permissions: ["apex.view", "operations.view", "warehouse.view", "supplies.view", "venues.view", "venues.manage", "venues.archive", "projects.view", "projects.manage", "people.view", "finance.view", "backoffice.access"],
  isOwner: false,
};
/** Shell counters that are not part of the Today answers. */
const SUPPLIES_STOCK = [{ itemId: "fog", warehouseId: "w", needsReorder: true }, { itemId: "bat", warehouseId: "w", needsReorder: true }, { itemId: "tape", warehouseId: "w", needsReorder: false }];

type Fixtures = { today: Record<string, unknown>; daily: Finance.ProfitDayDTO[]; venues: { venues: unknown[]; projectCounts: Record<string, number> }; fleet: { vehicles: unknown[] }; finance: { accounts: unknown[]; fx: unknown[]; debts: unknown[]; transactions: unknown[]; series: Finance.ProfitSeriesDTO }; warehouse: { units: unknown[]; warehouses: unknown[]; zones: unknown[] } };
let loaded: Promise<Fixtures> | null = null;
const load = () => (loaded ??= Promise.all([import("../backoffice2/fixtures/today.json"), import("../backoffice2/fixtures/profit-daily.json"), import("../backoffice2/fixtures/60-venues.json"), import("../backoffice2/fixtures/61-venues-fleet.json"), import("../backoffice2/fixtures/50-finance-summary.json")]).then(([today, daily, venues, fleet, finance]) => ({ today: today.default as Record<string, unknown>, daily: daily.default as Finance.ProfitDayDTO[], venues: venues.default, fleet: fleet.default, finance: finance.default as FinanceSummaryFixture, warehouse: warehouseFixture })));
type FinanceSummaryFixture = Fixtures["finance"];

export async function fixtureRequest<T>(method: string, path: string): Promise<T> {
  if (method !== "GET") throw new FixtureError(403, "Демо-режим только читает");
  const url = new URL(path, "https://fixture.local");
  const { today, daily, venues, fleet, finance, warehouse } = await load();
  switch (url.pathname) {
    case "/api/people/me": return ME as T;
    case "/api/notifications/unread-count": return { count: 3 } as T;
    case "/api/notifications": return [] as T;
    case "/api/supplies/stock": return SUPPLIES_STOCK as T;
    case "/api/equipment/units": return (warehouse.units as unknown[]).concat([]) as T;
    case "/api/equipment/warehouses": return warehouse.warehouses as T;
    case "/api/equipment/storage-zones": return warehouse.zones as T;
    case "/api/equipment/models": return [] as T;
    case "/api/equipment/types": return [] as T;
    case "/api/equipment/categories": return [] as T;
    case "/api/equipment/repairs/open": return [] as T;
    case "/api/equipment/handovers/open": return [] as T;
    case "/api/equipment/cable-settings": return { diameterMm: 0, defaultLengthM: 0 } as T;
    case "/api/equipment/cable-connectors": return [] as T;
    case "/api/venues": return venues.venues as T;
    case "/api/transport/vehicles": return fleet.vehicles as T;
    case "/api/finance/accounts": return finance.accounts as T;
    case "/api/finance/fx": return finance.fx as T;
    case "/api/billing/client-debts": return finance.debts as T;
    case "/api/finance/transactions": return finance.transactions as T;
    case "/api/projects": return Object.entries(venues.projectCounts).flatMap(([venueId, count]) => Array.from({ length: count }, (_, index) => ({ id: `${venueId}-${index}`, venueId }))) as T;
    case "/api/app-settings/date-time": return { dateFormat: "DD.MM.YYYY", timeFormat: "24h" } as T;
    case "/api/today": return today["GET /api/today"] as T;
    case "/api/today/quick-actions": return today["GET /api/today/quick-actions"] as T;
    case "/api/activity": return today["GET /api/activity?limit=10"] as T;
    case "/api/finance/profit-series": {
      if (window.location.pathname.startsWith("/backoffice-v2/finance") && new Date(url.searchParams.get("to")!).getTime() - new Date(url.searchParams.get("from")!).getTime() > 28 * 86_400_000 && new Date(url.searchParams.get("to")!).getTime() - new Date(url.searchParams.get("from")!).getTime() < 32 * 86_400_000) return finance.series as T;
      const bucket = (url.searchParams.get("bucket") ?? "day") as Finance.ProfitBucket;
      return buildProfitSeries(daily, { from: url.searchParams.get("from")!, to: url.searchParams.get("to")!, bucket, now: FIXTURE_NOW }) as T;
    }
    default: throw new FixtureError(404, `Нет демо-данных для ${url.pathname}`);
  }
}
