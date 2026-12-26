import { describe, expect, it } from "vitest";
import type { Projects } from "@sever/contracts";
import { queryAvailability } from "../src/modules/projects/availabilityQuery.js";

const model = "model-1";
const reservation = { id: "r1", projectId: "private-project", modelId: model, qty: 2, isReserve: false, startsAt: "2026-03-28T22:00:00Z", endsAt: "2026-03-29T04:00:00Z", resolvedUnitIds: [], createdAt: "2026-01-01T00:00:00Z" } satisfies Projects.ReservationDTO;
const input: Projects.AvailabilitySelectionInput = { from: "2026-03-28T22:00:00Z", to: "2026-03-30T00:00:00Z", lines: [{ mode: "any", qty: 3, models: [{ modelId: model }] }] };

describe("availability selection query", () => {
  it("redacts inaccessible projects and respects Belgrade midnight across DST", async () => {
    const result = await queryAvailability(input, {
      availability: async () => ({ modelId: model, startsAt: input.from, endsAt: input.to, total: 5, booked: 2, free: 3, shortage: 0 }),
      overlaps: async () => [reservation],
      stock: async () => ({ catalog: 6, repair: 1 }),
      project: async () => ({ status: "draft", assigned: false, name: "Секретный проект" }),
    }, false);
    const line = result.lines[0]!;
    expect(line.ok).toBe(true);
    expect(line.models[0]!.breakdown.tentative[0]!.projectId).toBeNull();
    expect(line.models[0]!.breakdown.tentative[0]!.projectName).toBeNull();
    expect(line.models[0]!.byDay.map(day => [day.from, day.to, day.promisable])).toEqual([
      ["2026-03-28T22:00:00.000Z", "2026-03-28T23:00:00.000Z", 3],
      ["2026-03-28T23:00:00.000Z", "2026-03-29T22:00:00.000Z", 3],
      ["2026-03-29T22:00:00.000Z", "2026-03-30T00:00:00.000Z", 5],
    ]);
  });
});

it("does not promise counted stock when repair quantities are unknown", async () => {
  const result = await queryAvailability(input, {
    availability: async () => ({ modelId: model, startsAt: input.from, endsAt: input.to, total: 5, booked: 2, free: 3, shortage: 0 }),
    overlaps: async () => [reservation],
    stock: async () => ({ catalog: 5, repair: null }),
    project: async () => ({ status: "confirmed", assigned: false, name: "Проект" }),
  }, true);
  expect(result.lines[0]!.ok).toBeNull();
  expect(result.lines[0]!.models[0]!.promisable).toBeNull();
  expect(result.lines[0]!.models[0]!.breakdown.bookings[0]!.projectName).toBe("Проект");
  expect(result.lines[0]!.models[0]!.byDay.every(day => day.promisable === null)).toBe(true);
});

it("does not promise serial stock while issued units are not reconciled with returns", async () => {
  const result = await queryAvailability(input, {
    availability: async () => ({ modelId: model, startsAt: input.from, endsAt: input.to, total: 5, booked: 0, free: 5, shortage: 0 }),
    overlaps: async () => [],
    stock: async () => ({ catalog: 5, repair: 0, onProjects: 1 }),
    project: async () => null,
  }, true);
  expect(result.lines[0]!.ok).toBeNull();
  expect(result.lines[0]!.models[0]).toMatchObject({ promisable: null, breakdown: { onProjects: 1, repair: 0 } });
  expect(result.lines[0]!.models[0]!.byDay.every(day => day.promisable === null)).toBe(true);
});

it("does not promise serial stock when physical reserved units are not reconciled", async () => {
  const result = await queryAvailability(input, {
    availability: async () => ({ modelId: model, startsAt: input.from, endsAt: input.to, total: 5, booked: 0, free: 5, shortage: 0 }),
    overlaps: async () => [],
    stock: async () => ({ catalog: 5, repair: 0, onProjects: 0, reservedUnits: 1 }),
    project: async () => null,
  }, true);
  expect(result.lines[0]!.models[0]).toMatchObject({ promisable: null, breakdown: { reservedUnits: 1 } });
});

it("caps a planned serial availability by the physically free units and calculates after-request without double subtraction", async () => {
  const result = await queryAvailability(input, {
    availability: async () => ({ modelId: model, startsAt: input.from, endsAt: input.to, total: 5, booked: 0, free: 5, shortage: 0 }),
    overlaps: async () => [],
    stock: async () => ({ catalog: 5, repair: 0, onProjects: 3, reservedUnits: 0, availableNow: 2 }),
    project: async () => null,
  }, true);
  const selected = result.lines[0]!.models[0]!;
  expect(result.lines[0]!.ok).toBe(false);
  expect(selected.promisable).toBe(2);
  expect(selected.breakdown.availableBeforeRequest).toBe(2);
  expect(selected.breakdown.availableAfterRequest).toBe(0);
  expect(selected.breakdown.reason).toContain("сейчас свободно: 2");
});
