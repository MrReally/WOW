// `?fixture=demo`: a read-only demo mode shared by every backoffice screen (spec/08-parity-method.md, step 3).
// Read once per page load, like the older `?demo` switch: following links inside the app keeps it on, a reload without
// the parameter turns it off. Nothing is ever sent to the server in this mode, and "now" is frozen at the reference time.
import type { Finance } from "@sever/contracts";
import { buildProfitSeries } from "@sever/contracts";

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
  permissions: ["apex.view", "operations.view", "warehouse.view", "supplies.view", "venues.view", "venues.manage", "venues.archive", "projects.view", "projects.manage", "projects.reservation.manage", "projects.timing.manage", "projects.assignment.manage", "people.view", "finance.view", "backoffice.access"],
  isOwner: false,
};
/** Shell counters that are not part of the Today answers. */
const SUPPLIES_STOCK = [{ itemId: "fog", warehouseId: "w", needsReorder: true }, { itemId: "bat", warehouseId: "w", needsReorder: true }, { itemId: "tape", warehouseId: "w", needsReorder: false }];

type Fixtures = { today: Record<string, unknown>; daily: Finance.ProfitDayDTO[]; venues: { venues: unknown[]; projectCounts: Record<string, number> }; fleet: { vehicles: unknown[] }; finance: { accounts: unknown[]; fx: unknown[]; debts: unknown[]; transactions: unknown[]; series: Finance.ProfitSeriesDTO } };
let loaded: Promise<Fixtures> | null = null;
const load = () => (loaded ??= Promise.all([import("../backoffice2/fixtures/today.json"), import("../backoffice2/fixtures/profit-daily.json"), import("../backoffice2/fixtures/60-venues.json"), import("../backoffice2/fixtures/61-venues-fleet.json"), import("../backoffice2/fixtures/50-finance-summary.json")]).then(([today, daily, venues, fleet, finance]) => ({ today: today.default as Record<string, unknown>, daily: daily.default as Finance.ProfitDayDTO[], venues: venues.default, fleet: fleet.default, finance: finance.default as FinanceSummaryFixture })));
type FinanceSummaryFixture = Fixtures["finance"];

const scheduledProjects = [
  { id: "p-forum", name: "Форум «Север-Энерго»", baseName: "Форум «Север-Энерго»", clientId: "c-elektro", status: "in_progress", operationStage: "pickup", warehouseTurnoverCompletedAt: null, financeTracked: true, serviceMode: "full_service", dryRental: false, venueId: "v-belex", dressCodeOptionId: null, dressCodeLabel: null, dressCodeUniform: false, note: null, startsAt: "2026-06-11T09:00:00+02:00", endsAt: "2026-06-13T18:00:00+02:00", seriesId: null, seriesOccurrenceKey: null, seriesTemplateVersion: null, createdAt: "2026-05-01T10:00:00Z" },
  { id: "p-white", name: "Концерт «Белые ночи»", baseName: "Концерт «Белые ночи»", clientId: "c-white", status: "in_progress", operationStage: "pickup", warehouseTurnoverCompletedAt: null, financeTracked: true, serviceMode: "full_service", dryRental: false, venueId: "v-ada", dressCodeOptionId: null, dressCodeLabel: null, dressCodeUniform: false, note: null, startsAt: "2026-06-13T12:00:00+02:00", endsAt: "2026-06-15T22:00:00+02:00", seriesId: null, seriesOccurrenceKey: null, seriesTemplateVersion: null, createdAt: "2026-05-02T10:00:00Z" },
  { id: "p-logistics", name: "Корпоратив «Т-Логистик»", baseName: "Корпоратив «Т-Логистик»", clientId: "c-logistics", status: "confirmed", operationStage: "prep", warehouseTurnoverCompletedAt: null, financeTracked: true, serviceMode: "full_service", dryRental: false, venueId: "v-avala", dressCodeOptionId: null, dressCodeLabel: null, dressCodeUniform: false, note: null, startsAt: "2026-06-14T09:00:00+02:00", endsAt: "2026-06-15T18:00:00+02:00", seriesId: null, seriesOccurrenceKey: null, seriesTemplateVersion: null, createdAt: "2026-05-03T10:00:00Z" },
  { id: "p-jazz-3", name: "Джаз по четвергам · клуб", baseName: "Джаз по четвергам · клуб", clientId: "c-dom", status: "confirmed", operationStage: "prep", warehouseTurnoverCompletedAt: null, financeTracked: true, serviceMode: "dry_rental_delivery", dryRental: true, venueId: "v-dom", dressCodeOptionId: null, dressCodeLabel: null, dressCodeUniform: false, note: null, startsAt: "2026-06-11T18:00:00+02:00", endsAt: "2026-06-11T23:00:00+02:00", seriesId: "s-jazz", seriesOccurrenceKey: "3", seriesTemplateVersion: 1, createdAt: "2026-05-04T10:00:00Z" },
  { id: "p-jazz-4", name: "Джаз по четвергам · клуб", baseName: "Джаз по четвергам · клуб", clientId: "c-dom", status: "confirmed", operationStage: "prep", warehouseTurnoverCompletedAt: null, financeTracked: true, serviceMode: "dry_rental_delivery", dryRental: true, venueId: "v-dom", dressCodeOptionId: null, dressCodeLabel: null, dressCodeUniform: false, note: null, startsAt: "2026-06-18T18:00:00+02:00", endsAt: "2026-06-18T23:00:00+02:00", seriesId: "s-jazz", seriesOccurrenceKey: "4", seriesTemplateVersion: 1, createdAt: "2026-05-04T10:00:00Z" },
  { id: "p-graduation", name: "Выпускной университета", baseName: "Выпускной университета", clientId: "c-university", status: "confirmed", operationStage: "prep", warehouseTurnoverCompletedAt: null, financeTracked: true, serviceMode: "full_service", dryRental: false, venueId: "v-sava", dressCodeOptionId: null, dressCodeLabel: null, dressCodeUniform: false, note: null, startsAt: "2026-06-19T09:00:00+02:00", endsAt: "2026-06-20T23:00:00+02:00", seriesId: null, seriesOccurrenceKey: null, seriesTemplateVersion: null, createdAt: "2026-05-05T10:00:00Z" },
  { id: "p-medtech", name: "Выставка «Медтех»", baseName: "Выставка «Медтех»", clientId: "c-medtech", status: "awaiting_payment", operationStage: "return", warehouseTurnoverCompletedAt: null, financeTracked: true, serviceMode: "full_service", dryRental: false, venueId: "v-sava", dressCodeOptionId: null, dressCodeLabel: null, dressCodeUniform: false, note: null, startsAt: "2026-06-05T09:00:00+02:00", endsAt: "2026-06-09T18:00:00+02:00", seriesId: null, seriesOccurrenceKey: null, seriesTemplateVersion: null, createdAt: "2026-05-06T10:00:00Z" },
];
const PROJECT_FIXTURE = [
  ...scheduledProjects,
  ...([
    ["draft", "Черновик проекта"],
    ["completed", "Завершённый проект"],
    ["cancelled", "Отменённый проект"],
  ] as const).map(([status, name]) => ({
    ...scheduledProjects[0]!, id: `p-${status}`, status, name, baseName: name, startsAt: null, endsAt: null,
  })),
];
const PROJECT_CLIENTS = ["Elektro Sever d.o.o.", "Фонд «Белые ночи»", "T-Logistik a.d.", "Дом омладине", "Дом омладине", "Универзитет у Београду", "Medtech Expo"].map((name, index) => ({ id: ["c-elektro", "c-white", "c-logistics", "c-dom", "c-dom", "c-university", "c-medtech"][index], name }));
const PROJECT_VENUES = [{ id: "v-belex", name: "Belexpocentar" }, { id: "v-ada", name: "Летняя сцена «Ада»" }, { id: "v-avala", name: "вилла «Авала»" }, { id: "v-dom", name: "Дом омладине" }, { id: "v-sava", name: "Сава Центар" }];
const PROJECT_PEOPLE = [{ id: "u-anna", displayName: "Анна Ремизова" }, { id: "u-max", displayName: "Максим Белов" }, { id: "u-marko", displayName: "Марко Јовановић" }];
const PROJECT_OWNER: Record<string, string> = { "p-forum": "u-anna", "p-white": "u-max", "p-logistics": "u-max", "p-jazz-3": "u-marko", "p-jazz-4": "u-marko", "p-graduation": "u-anna", "p-medtech": "u-max" };
const PROJECT_TOTALS: Record<string, number> = { "p-forum": 10527, "p-white": 4200, "p-logistics": 2800, "p-jazz-3": 380, "p-jazz-4": 380, "p-graduation": 7900, "p-medtech": 3900 };

export async function fixtureRequest<T>(method: string, path: string): Promise<T> {
  if (method !== "GET") throw new FixtureError(403, "Демо-режим только читает");
  const url = new URL(path, "https://fixture.local");
  const { today, daily, venues, fleet, finance } = await load();
  switch (url.pathname) {
    case "/api/people/me": return ME as T;
    case "/api/notifications/unread-count": return { count: 3 } as T;
    case "/api/notifications": return [] as T;
    case "/api/supplies/stock": return SUPPLIES_STOCK as T;
    case "/api/transport/vehicles": return fleet.vehicles as T;
    case "/api/finance/accounts": return finance.accounts as T;
    case "/api/finance/fx": return finance.fx as T;
    case "/api/billing/client-debts": return finance.debts as T;
    case "/api/finance/transactions": return finance.transactions as T;
    case "/api/projects": return Object.entries(venues.projectCounts).flatMap(([venueId, count]) => Array.from({ length: count }, (_, index) => ({ id: `${venueId}-${index}`, venueId }))) as T;
    case "/api/clients": return PROJECT_CLIENTS as T;
    case "/api/people": return PROJECT_PEOPLE as T;
    case "/api/equipment/models": return Array.from({ length: 9 }, (_, index) => ({ id: `model-${index + 1}`, name: ["Chauvet COLORado Batten 72X", "Astera AX1 PixelTube", "Robe Pointe", "Yamaha CL5", "Shure ULXD2/B58", "Samsung QM65 на стойке", "d&b Y10P — комплект", "LED-экран P2.6", "XLR-M → XLR-F · 10 м"][index], trackingMode: "serial", effectiveReservationAssignmentMode: "planning", unitLabel: "шт" })) as T;
    case "/api/equipment/units": return [{ id: "unit-dby-01", modelId: "model-7", assetTag: "DBY-01", status: "on_project", currentProjectId: "p-forum", archivedAt: null }, { id: "unit-batten-01", modelId: "model-1", assetTag: "B72-0401", status: "on_project", currentProjectId: "p-forum", archivedAt: null }] as T;
    case "/api/equipment/contractors": return [] as T;
    case "/api/app-settings/dress-codes": return [] as T;
    case "/api/backoffice/projects/page": {
      const q = (url.searchParams.get("q") ?? "").toLocaleLowerCase();
      const statuses = (url.searchParams.get("statuses") ?? "").split(",").filter(Boolean);
      const items = PROJECT_FIXTURE.filter(project => (!statuses.length || statuses.includes(project.status)) && (!q || `${project.name} ${project.clientId}`.toLocaleLowerCase().includes(q)));
      return { items, nextCursor: null, total: items.length } as T;
    }
    case "/api/backoffice/projects": return PROJECT_FIXTURE as T;
    case "/api/venues": return PROJECT_VENUES as T;
    case "/api/app-settings/date-time": return { dateFormat: "DD.MM.YYYY", timeFormat: "24h" } as T;
    case "/api/today": return today["GET /api/today"] as T;
    case "/api/today/quick-actions": return today["GET /api/today/quick-actions"] as T;
    case "/api/activity": return today["GET /api/activity?limit=10"] as T;
    case "/api/finance/profit-series": {
      if (window.location.pathname.startsWith("/backoffice-v2/finance") && new Date(url.searchParams.get("to")!).getTime() - new Date(url.searchParams.get("from")!).getTime() > 28 * 86_400_000 && new Date(url.searchParams.get("to")!).getTime() - new Date(url.searchParams.get("from")!).getTime() < 32 * 86_400_000) return finance.series as T;
      const bucket = (url.searchParams.get("bucket") ?? "day") as Finance.ProfitBucket;
      return buildProfitSeries(daily, { from: url.searchParams.get("from")!, to: url.searchParams.get("to")!, bucket, now: FIXTURE_NOW }) as T;
    }
    default: {
      const backofficeProjectMatch = url.pathname.match(/^\/api\/backoffice\/projects\/([^/]+)$/);
      if (backofficeProjectMatch?.[1]) return (PROJECT_FIXTURE.find(project => project.id === backofficeProjectMatch[1]) ?? null) as T;
      if (url.pathname === "/api/projects/p-forum/reservations") return Array.from({ length: 9 }, (_, index) => ({ id: `reservation-${index + 1}`, projectId: "p-forum", modelId: `model-${index + 1}`, qty: [6, 8, 4, 1, 6, 2, 1, 10, 24][index], startsAt: "2026-06-11T07:00:00+02:00", endsAt: "2026-06-13T23:30:00+02:00", isReserve: index === 4, resolvedUnitIds: [], note: null, createdAt: "2026-06-01T10:00:00Z" })) as T;
      if (url.pathname === "/api/projects/p-forum/timings") return Array.from({ length: 7 }, (_, index) => ({ id: `timing-${index + 1}`, projectId: "p-forum", title: ["Монтаж сцены", "Свет", "Звук", "Проверка", "Открытие", "Событие", "Демонтаж"][index], startsAt: "2026-06-11T07:00:00+02:00", endsAt: "2026-06-11T09:00:00+02:00", note: null, createdAt: "2026-06-01T10:00:00Z" })) as T;
      if (url.pathname === "/api/projects/p-forum/contractor-items") return [{ id: "contractor-item-1" }, { id: "contractor-item-2" }] as T;
      if (url.pathname === "/api/projects/p-forum/plan") return { id: "plan-v2", projectId: "p-forum", venueId: "v-belex", name: "Сцена и зал · v2", version: 2, isCurrent: true, stageW: 14, stageH: 8, createdAt: "2026-06-02T10:00:00Z", elements: [{ id: "plan-el-1", planId: "plan-v2", layer: "sound", kind: "fixture", label: "Колонка Y10P L", x: 0.3, y: 6.3, rotation: -15, w: 1.3, h: 0.9, fromId: null, toId: null, modelId: "model-7", unitId: "unit-dby-01", attrs: null, createdAt: "2026-06-02T10:00:00Z" }] } as T;
      if (url.pathname === "/api/projects/p-forum/plans") return [{ id: "plan-v1", projectId: "p-forum", name: "Сцена и зал", version: 1, isCurrent: false, elementCount: 4, createdAt: "2026-06-02T09:00:00Z" }, { id: "plan-v2", projectId: "p-forum", name: "Сцена и зал", version: 2, isCurrent: true, elementCount: 8, createdAt: "2026-06-02T10:00:00Z" }] as T;
      if (url.pathname === "/api/projects/p-forum/estimate-settings") return { projectId: "p-forum", totalDiscountType: "percent", totalDiscountValue: 0 } as T;
      if (url.pathname === "/api/projects/p-forum/estimate-lines") return [
        ["e-1", "Свет", "Chauvet COLORado Batten 72X", 6, 24, 432, 130, "Главная сцена"], ["e-2", "Свет", "Astera AX1 PixelTube", 8, 18, 432, 130, "Главная сцена"], ["e-3", "Свет", "Robe Pointe", 4, 45, 540, 162, "Главная сцена"], ["e-4", "Звук", "Пульт Yamaha CL5 — сцена и пленарный зал", 1, 450, 450, 113, ""], ["e-5", "Звук", "Shure ULXD2/B58", 6, 15, 270, 81, "Пленарный зал B"], ["e-6", "Видео", "LED-экран P2.6, 4 × 2,5 м", 1, 960, 960, 288, "Главная сцена"], ["e-7", "Перевод", "Кабина синхронного перевода", 1, 160, 160, 128, "Переговорная 1"], ["e-8", "Персонал", "Монтажники", 6, 65, 390, 234, ""], ["e-9", "Логистика", "Доставка и вывоз, 5 т", 1, 340, 340, 187, ""], ["e-10", "Площадка", "Технический райдер и согласование с площадкой", 1, 150, 150, 30, ""]
      ].map(([id, section, name, qty, price, sum, cost, zone], index) => ({ id, projectId: "p-forum", source: "manual", sourceRefId: null, section, zone: zone || null, dayKeys: null, isShared: false, name, qty, priceEUR: price, costEUR: cost, discountType: "percent", discountValue: 0, comment: "", hidden: false, sortOrder: index, createdAt: "2026-06-01T10:00:00Z", updatedAt: "2026-06-01T10:00:00Z" })) as T;
      if (url.pathname.startsWith("/api/finance/invoice-company")) return { name: "SEVER Production", requisites: "PIB 109876543 · MB 20876543", phone: "+381 11 123 456", email: "office@sever.example", telegram: "@severproduction", website: "sever.example", logoDataUrl: null } as T;
      if (url.pathname.startsWith("/api/projects/p-forum/invoice/versions")) return [{ id: "invoice-v3", projectId: "p-forum", number: "v3", documentTitle: "Технический и событийный продакшн", date: "5 июня 2026", place: "Belexpocentar", clientName: "ООО «Север-Энерго»", totalEUR: 10527, rateToEUR: null, currency: "EUR", lang: "RU", lines: [{ id: "pdf-1", section: "Главная сцена", name: "Chauvet COLORado Batten 72X", count: "6 шт · 3 сут", priceEUR: 432, costEUR: 130, comment: "" }, { id: "pdf-2", section: "Главная сцена", name: "Astera AX1 PixelTube", count: "8 шт", priceEUR: 432, costEUR: 130, comment: "" }, { id: "pdf-3", section: "Площадка, персонал и логистика", name: "Доставка и вывоз, 5 т", count: "4 рейс", priceEUR: 340, costEUR: 187, comment: "" }], totalDiscountType: "percent", totalDiscountValue: 0, note: "Три дня конференции: главная сцена с трансляцией, пленарная сессия с синхронным переводом EN, две переговорные во второй день и одна в третий.", rentalPeriodDays: 3, templateId: "sever_a4", templateVersion: 1, createdAt: "2026-06-05T10:00:00Z" }, { id: "invoice-v4", projectId: "p-forum", number: "v4", documentTitle: "Технический и событийный продакшн", date: "6 июня 2026", place: "Belexpocentar", clientName: "ООО «Север-Энерго»", totalEUR: 10527, rateToEUR: null, currency: "EUR", lang: "RU", lines: [], totalDiscountType: "percent", totalDiscountValue: 0, note: "", rentalPeriodDays: 3, templateId: "sever_a4", templateVersion: 1, createdAt: "2026-06-06T10:00:00Z" }] as T;
      if (/^\/api\/projects\/[^/]+\/(reservations|timings|contractor-items)$/.test(url.pathname)) return [] as T;
      const roleMatch = url.pathname.match(/^\/api\/projects\/([^/]+)\/roles$/);
      const assignmentMatch = url.pathname.match(/^\/api\/projects\/([^/]+)\/assignments$/);
      const invoiceMatch = url.pathname.match(/^\/api\/projects\/([^/]+)\/invoice$/);
      if (roleMatch?.[1]) { const projectId = roleMatch[1]; if (projectId === "p-forum") return Array.from({ length: 11 }, (_, index) => ({ id: `${projectId}-role-${index + 1}`, projectId, title: index === 0 ? "Продюсер" : `Роль ${index + 1}`, comment: null, requiredCount: 1, rateEUR: null, startsAt: null, endsAt: null, effectiveStartsAt: null, effectiveEndsAt: null, timingSource: "project", dressCodeEnabled: false, createdAt: "2026-05-01T10:00:00Z" })) as T; return [{ id: `${projectId}-role`, projectId, title: "Продюсер", comment: null, requiredCount: 1, rateEUR: null, startsAt: null, endsAt: null, effectiveStartsAt: null, effectiveEndsAt: null, timingSource: "project", dressCodeEnabled: false, createdAt: "2026-05-01T10:00:00Z" }] as T; }
      if (assignmentMatch?.[1]) { const projectId = assignmentMatch[1]; const userId = PROJECT_OWNER[projectId]; if (projectId === "p-forum") return Array.from({ length: 9 }, (_, index) => ({ id: `${projectId}-assignment-${index + 1}`, projectId, roleId: `${projectId}-role-${index + 1}`, userId: index === 0 ? "u-anna" : "u-max", roleNote: null, status: "added", rateEUR: null, dressCodeEnabled: false, paidEUR: 0, telegramChatId: null, telegramMessageId: null, invitedByUserId: null, respondedAt: null, createdAt: "2026-05-01T10:00:00Z" })) as T; return userId ? [{ id: `${projectId}-assignment`, projectId, roleId: `${projectId}-role`, userId, roleNote: null, status: "added", rateEUR: null, dressCodeEnabled: false, paidEUR: 0, telegramChatId: null, telegramMessageId: null, invitedByUserId: null, respondedAt: null, createdAt: "2026-05-01T10:00:00Z" }] as T : [] as T; }
      if (invoiceMatch?.[1]) { const projectId = invoiceMatch[1]; const total = PROJECT_TOTALS[projectId] ?? 0; const cost = projectId === "p-forum" ? 4870 : 0; return { projectId, days: 3, rentalLines: [], subtotalEUR: total, discountEUR: 0, rentalEUR: total, laborLines: [], laborEUR: 0, contractorCostEUR: projectId === "p-forum" ? 1178 : 0, recordedExpenseEUR: cost, recordedIncomeEUR: 0, paidEUR: projectId === "p-forum" ? 5264 : 0, writtenOffEUR: 0, invoiceEUR: total, costEUR: cost, profitEUR: total - cost, dueEUR: projectId === "p-forum" ? 5263 : total } as T; }
      throw new FixtureError(404, `Нет демо-данных для ${url.pathname}`);
    }
  }
}
