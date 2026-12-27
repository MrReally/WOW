import type { Equipment, Projects } from "@sever/contracts";
import { NotFound } from "../../core/errors.js";
import { peakBookedQuantity } from "./reservationAvailability.js";
import { selectionAvailability } from "./selectionAvailability.js";

type Dependencies = {
  availability: (modelId: string, from: string, to: string) => Promise<Projects.ReservationAvailabilityDTO>;
  overlaps: (modelId: string, from: string, to: string) => Promise<Projects.ReservationDTO[]>;
  stock: (modelId: string) => Promise<{ catalog: number; repair: number | null; onProjects?: number; reservedUnits?: number; availableNow?: number; trackingMode?: "serial" | "quantity" | "cable" }>;
  project: (projectId: string) => Promise<{ status: Projects.ProjectStatus; assigned: boolean; name: string } | null>;
};
const formatter = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Belgrade", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
function parts(at: number) {
  const result: Record<string, number> = {};
  for (const part of formatter.formatToParts(at)) if (part.type !== "literal") result[part.type] = Number(part.value);
  return result;
}
function nextBelgradeMidnight(at: number) {
  const p = parts(at);
  const target = Date.UTC(p.year!, p.month! - 1, p.day! + 1);
  let guess = target;
  for (let i = 0; i < 3; i++) {
    const local = parts(guess);
    const represented = Date.UTC(local.year!, local.month! - 1, local.day!, local.hour!, local.minute!, local.second!);
    guess += target - represented;
  }
  return guess;
}
function perDay(from: string, to: string, total: number, reservations: Projects.ReservationDTO[]) {
  const result: Projects.AvailabilityModelSelectionDTO["byDay"] = [];
  const end = Date.parse(to);
  for (let start = Date.parse(from); start < end;) {
    const next = Math.min(end, nextBelgradeMidnight(start));
    if (next <= start) throw new Error("Invalid day boundary");
    const intervals = reservations.flatMap(row => {
      if (!row.startsAt || !row.endsAt) return [];
      const a = Math.max(start, Date.parse(row.startsAt));
      const b = Math.min(next, Date.parse(row.endsAt));
      return a < b ? [{ starts_at: new Date(a), ends_at: new Date(b), qty: row.qty }] : [];
    });
    result.push({ from: new Date(start).toISOString(), to: new Date(next).toISOString(), promisable: Math.max(0, total - peakBookedQuantity(intervals)) });
    start = next;
  }
  return result;
}
export async function queryAvailability(input: Projects.AvailabilitySelectionInput, deps: Dependencies, seesAllProjects: boolean): Promise<Projects.AvailabilitySelectionResultDTO> {
  const ids = [...new Set(input.lines.flatMap(line => line.models.map(model => model.modelId)))];
  const details = new Map<string, Projects.AvailabilityModelSelectionDTO>();
  const projectCache = new Map<string, Promise<{ status: Projects.ProjectStatus; assigned: boolean; name: string } | null>>();
  const projectFor = (id: string) => {
    let result = projectCache.get(id);
    if (!result) { result = deps.project(id); projectCache.set(id, result); }
    return result;
  };
  for (const id of ids) {
    const [availability, reservations, stock] = await Promise.all([deps.availability(id, input.from, input.to), deps.overlaps(id, input.from, input.to), deps.stock(id)]);
    const bookingRows = await Promise.all(reservations.map(async reservation => {
      const project = await projectFor(reservation.projectId);
      const visible = seesAllProjects || project?.assigned === true;
      const row: Projects.AvailabilityBookingDTO = { projectId: visible ? reservation.projectId : null, projectName: visible ? project?.name ?? null : null, startsAt: reservation.startsAt!, endsAt: reservation.endsAt!, qty: reservation.qty };
      return { row, isReserve: reservation.isReserve, tentative: project?.status === "draft" };
    }));
    // A physical unit can remain out or reserved after its booking ended, or
    // be issued without a matching booking. Until unit state is reconciled
    // against the requested interval, do not promise a quantity for the model.
    const plannedAvailable = availability.free;
    // A serial unit still out on a project is not a hard zero for a future
    // interval: its planned return may or may not happen. Keep that state
    // unknown, while preserving a real physical zero for confirmed stock.
    const futureSerialReturnUnknown = stock.trackingMode === "serial" && ((stock.onProjects ?? 0) > 0 || (stock.reservedUnits ?? 0) > 0);
    const availableNow = futureSerialReturnUnknown ? null : stock.availableNow ?? (stock.repair === null || (stock.onProjects ?? 0) > 0 || (stock.reservedUnits ?? 0) > 0 ? null : Math.max(0, stock.catalog - (stock.repair ?? 0)));
    const guaranteedAvailable = availableNow === null ? null : Math.min(plannedAvailable, availableNow);
    const requestedQty = input.lines.flatMap(line => line.models.filter(model => model.modelId === id).map(model => model.qty ?? line.qty ?? 1)).reduce((sum, qty) => sum + qty, 0);
    const uncertain = guaranteedAvailable === null;
    const reasons = [
      stock.repair === null ? "количественный остаток не подтверждён" : null,
      (stock.onProjects ?? 0) > 0 ? `на проектах: ${stock.onProjects} (возврат не подтверждён)` : null,
      (stock.reservedUnits ?? 0) > 0 ? `зарезервировано: ${stock.reservedUnits} (плановое наличие)` : null,
      availableNow !== null && plannedAvailable > availableNow ? `сейчас свободно: ${availableNow}, планово: ${plannedAvailable}` : null,
      availability.shortage > 0 ? `не хватает по пересекающимся броням: ${availability.shortage}` : null,
    ].filter((value): value is string => Boolean(value));
    const breakdown = { catalog: stock.catalog, repair: stock.repair, onProjects: stock.onProjects, reservedUnits: stock.reservedUnits, availableNow: availableNow ?? undefined, plannedAvailable, guaranteed: !uncertain && guaranteedAvailable === plannedAvailable, reason: reasons.length ? reasons.join("; ") : null, availableBeforeRequest: guaranteedAvailable, availableAfterRequest: guaranteedAvailable === null ? null : Math.max(0, guaranteedAvailable - requestedQty), reserves: bookingRows.filter(value => value.isReserve).map(value => value.row), bookings: bookingRows.filter(value => !value.isReserve && !value.tentative).map(value => value.row), tentative: bookingRows.filter(value => !value.isReserve && value.tentative).map(value => value.row) };
    details.set(id, { modelId: id, promisable: guaranteedAvailable, breakdown, byDay: perDay(input.from, input.to, availability.total, reservations).map(day => ({ ...day, promisable: guaranteedAvailable === null || day.promisable === null ? null : Math.min(day.promisable, availableNow ?? day.promisable) })) });
  }
  return { lines: input.lines.map(line => {
    const models = line.models.map(model => details.get(model.modelId)!);
    const match = selectionAvailability(line.mode, line.qty ?? 1, line.mixAllowed ?? false, line.models.map(model => ({ modelId: model.modelId, available: details.get(model.modelId)!.promisable, required: model.qty })));
    return { ...match, models };
  }) };
}
export type StockBreakdownLoader = (modelId: string) => Promise<{ catalog: number; repair: number | null; onProjects?: number; reservedUnits?: number; availableNow?: number; trackingMode?: "serial" | "quantity" | "cable" }>;
export function stockBreakdownLoader(equipment: Equipment.EquipmentService): StockBreakdownLoader {
  return async modelId => {
    const model = await equipment.getModel(modelId);
    if (!model || model.archivedAt) throw NotFound("model", modelId);
    if (model.trackingMode === "serial") {
      const units = await equipment.listUnits({ modelId });
      return { catalog: units.length, trackingMode: model.trackingMode, repair: units.filter(unit => unit.status === "in_repair").length, onProjects: units.filter(unit => ["on_project", "installed", "at_contractor"].includes(unit.status)).length, reservedUnits: units.filter(unit => unit.status === "reserved").length, availableNow: units.filter(unit => unit.status === "in_stock").length };
    }
    const stock = await equipment.modelStock(modelId);
    return { catalog: stock.total, trackingMode: model.trackingMode, repair: stock.inRepair, availableNow: stock.inStock };
  };
}

