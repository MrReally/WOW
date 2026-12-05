import { describe, expect, it } from "vitest";
import { emptyDraft, extraEstimateLines, firstBlockedStep, stepIssue, wizardTotals } from "./wizard.ts";

describe("project wizard rules", () => {
  it("requires a name and a client, and a valid range once any date is typed", () => {
    const draft = emptyDraft();
    expect(firstBlockedStep(draft)).toBe("client");
    draft.name = "Форум"; draft.clientName = "Клиент";
    expect(firstBlockedStep(draft)).toBeNull();
    draft.starts = "2026-06-11T10:00";
    expect(stepIssue("time", draft)).toContain("конец");
    draft.ends = "2026-06-11T09:00";
    expect(firstBlockedStep(draft)).toBe("time");
    draft.ends = "2026-06-12T09:00";
    expect(firstBlockedStep(draft)).toBeNull();
  });
  it("rejects fractional or zero quantities only on filled rows", () => {
    const draft = emptyDraft();
    draft.reservations = [{ modelId: "m", qty: "1.5" }];
    expect(stepIssue("reservations", draft)).not.toBeNull();
    draft.reservations = [{ modelId: "", qty: "0" }];
    expect(stepIssue("reservations", draft)).toBeNull();
    draft.crew = [{ title: "Шеф", comment: "", count: "0", rate: "", startsAt: null, endsAt: null }];
    expect(stepIssue("crew", draft)).not.toBeNull();
  });
  it("sums client money and cost from filled rows only", () => {
    const draft = emptyDraft();
    draft.crew = [{ title: "Шеф", comment: "", count: "2", rate: "100", startsAt: null, endsAt: null }, { title: "", comment: "", count: "9", rate: "999", startsAt: null, endsAt: null }];
    draft.contractors = [{ contractorId: "c", kind: "equipment", name: "Прожекторы", qty: "2", price: "50", cost: "30" }, { contractorId: "", kind: "equipment", name: "", qty: "1", price: "70", cost: "70" }];
    draft.extras = [{ name: "Доставка", client: "40", cost: "10" }];
    expect(wizardTotals(draft)).toMatchObject({ client: 140, cost: 270, margin: -130, crewCost: 200 });
    expect(extraEstimateLines(draft.extras)).toHaveLength(1);
  });
});
