import { describe, expect, it } from "vitest";
import { projectGroups, statusGroups } from "./projectGroups";

describe("Backoffice project groups", () => {
  it("keeps drafts, confirmed, in-progress, customer debt and payout debt active", () => {
    expect(projectGroups.map(group => group.id)).toContain("active");
    expect(statusGroups.active).toEqual(["draft", "confirmed", "in_progress", "awaiting_payment", "awaiting_payouts"]);
    expect(statusGroups.all).toContain("completed");
    expect(statusGroups.archive).toEqual(["completed", "cancelled"]);
    expect(statusGroups.payment).toEqual(["awaiting_payment"]);
  });
});
