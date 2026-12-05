import { describe, expect, it } from "vitest";
import { reservationStatus } from "../pages/ProjectBookingsTab.tsx";
import { assignmentRank, isActiveAssignment, openSeats } from "../pages/ProjectCrewTab.tsx";
import { validTimingRange } from "../pages/ProjectTimingTab.tsx";
import { canConfirmCompletion } from "../ui/ProjectOverviewActions.tsx";

describe("project card rules", () => {
  it("ranks a reservation status: shortage, issued, resolved, model-level", () => {
    expect(reservationStatus({ shortage: true, issued: true, resolved: true }).label).toBe("дефицит");
    expect(reservationStatus({ shortage: false, issued: true, resolved: true }).label).toBe("выдано");
    expect(reservationStatus({ shortage: false, issued: false, resolved: true }).label).toBe("распределено");
    expect(reservationStatus({ shortage: false, issued: false, resolved: false }).label).toBe("по модели");
  });
  it("counts open crew seats without going negative and orders confirmed people first", () => {
    expect(openSeats(3, 1)).toBe(2);
    expect(openSeats(1, 4)).toBe(0);
    expect(isActiveAssignment("accepted")).toBe(true);
    expect(isActiveAssignment("invited")).toBe(false);
    expect((["cancelled", "invited", "added", "declined"] as const).slice().sort((a, b) => assignmentRank(a) - assignmentRank(b))).toEqual(["added", "invited", "declined", "cancelled"]);
  });
  it("accepts a timing range only when the end is later", () => {
    expect(validTimingRange("2026-06-11T07:00", "2026-06-11T08:00")).toBe(true);
    expect(validTimingRange("2026-06-11T07:00", "2026-06-11T07:00")).toBe(false);
    expect(validTimingRange("", "2026-06-11T07:00")).toBe(false);
  });
  it("allows manual completion only with the override right, auto-resolvable facts and an account when money is open", () => {
    const check = (codes: [string, boolean][]) => ({ canComplete: false, canAutoResolve: true, issues: codes.map(([code, autoResolvable]) => ({ code, title: code, detail: "", autoResolvable })) });
    expect(canConfirmCompletion(check([["client_debt", true]]), true, "")).toBe(false);
    expect(canConfirmCompletion(check([["client_debt", true]]), true, "acc")).toBe(true);
    expect(canConfirmCompletion(check([["client_debt", true]]), false, "acc")).toBe(false);
    expect(canConfirmCompletion(check([["other", false]]), true, "acc")).toBe(false);
  });
});
