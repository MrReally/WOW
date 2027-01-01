import { describe, expect, it } from "vitest";
import { createBillingService, type BillingDeps } from "../src/modules/billing/service.js";

describe("billing reserve equipment", () => {
  it("uses the explicit commercial period even when operational dates cross midnight or change", async () => {
    const billing = createBillingService({
      projects: {
        getProject: async () => ({ id: "project", startsAt: "2026-12-23T22:00:00.000Z", endsAt: "2026-12-26T02:00:00.000Z", rentalDays: 1 }),
        listReservations: async () => [{ id: "fixture", modelId: "model", qty: 1, isReserve: false }],
        listAssignments: async () => [], listProjectRoles: async () => [], listProjects: async () => [], listContractorItems: async () => [],
      },
      equipment: { listModels: async () => [{ id: "model", typeId: "type", name: "Follow Spot", dailyPriceEUR: 150 }], listTypes: async () => [{ id: "type", name: "Light" }] },
      finance: { listTransactions: async () => [], listProjectEstimateExclusions: async () => [], listProjectEstimateLines: async () => [], getProjectEstimateSettings: async () => ({ projectId: "project", totalDiscountType: "percent", totalDiscountValue: 0 }), listFxRates: async () => [], projectWriteoffEUR: async () => 0 },
      people: {},
    } as unknown as BillingDeps);
    const invoice = await billing.projectInvoice("project");
    expect(invoice.days).toBe(1);
    expect(invoice.rentalEUR).toBe(150);
  });

  it("excludes projects explicitly disabled from legacy debt tracking", async () => {
    const start = "2026-07-17T10:00:00.000Z", end = "2026-07-18T10:00:00.000Z";
    const project = { id: "legacy", status: "completed", financeTracked: false, startsAt: start, endsAt: end };
    const billing = createBillingService({
      projects: { getProject: async () => project, listProjects: async () => [project], listReservations: async () => [], listAssignments: async () => [], listProjectRoles: async () => [], listContractorItems: async () => [] },
      equipment: { listModels: async () => [], listTypes: async () => [] },
      finance: { listTransactions: async () => [], listProjectEstimateExclusions: async () => [], listProjectEstimateLines: async () => [], getProjectEstimateSettings: async () => ({ projectId: "legacy", totalDiscountType: "percent", totalDiscountValue: 0 }), listFxRates: async () => [], projectWriteoffEUR: async () => 0 },
      people: {},
    } as unknown as BillingDeps);
    expect(await billing.outstandingClientDebts()).toEqual([]);
  });

  it("keeps reserve reservations out of the client invoice", async () => {
    const start = "2026-07-17T10:00:00.000Z";
    const end = "2026-07-19T10:00:00.000Z";
    const billing = createBillingService({
      projects: {
        getProject: async () => ({ id: "project", startsAt: start, endsAt: end }),
        listReservations: async () => [
          { id: "billed", modelId: "model", qty: 2, isReserve: false, startsAt: start, endsAt: end },
          { id: "reserve", modelId: "model", qty: 1, isReserve: true, startsAt: start, endsAt: end },
        ],
        listAssignments: async () => [],
        listProjectRoles: async () => [],
        listContractorItems: async () => [],
        listProjects: async () => [],
      },
      equipment: {
        listModels: async () => [{ id: "model", typeId: "type", name: "Fixture", dailyPriceEUR: 100 }],
        listTypes: async () => [{ id: "type", name: "Light" }],
        listContractors: async () => [],
      },
      finance: {
        listTransactions: async () => [],
        listProjectEstimateExclusions: async () => [], listProjectEstimateLines: async () => [],
        getProjectEstimateSettings: async () => ({ projectId: "project", totalDiscountType: "percent", totalDiscountValue: 0 }),
        listFxRates: async () => [], projectWriteoffEUR: async () => 0,
      },
      people: {},
    } as unknown as BillingDeps);

    const invoice = await billing.projectInvoice("project");

    expect(invoice.rentalLines.map((line) => line.refId)).toEqual(["billed"]);
    expect(invoice.rentalEUR).toBe(400);
    expect(invoice.invoiceEUR).toBe(400);
  });

  it("shows equipment subtype and multiplies per-day contractor positions", async () => {
    const start = "2026-07-17T10:00:00.000Z";
    const end = "2026-07-20T10:00:00.000Z";
    const billing = createBillingService({
      projects: {
        getProject: async () => ({ id: "project", startsAt: start, endsAt: end }),
        listReservations: async () => [{ id: "own", modelId: "model", qty: 1, isReserve: false }],
        listAssignments: async () => [], listProjectRoles: async () => [], listProjects: async () => [],
        listContractorItems: async () => [{ id: "vendor", contractorId: "contractor", kind: "equipment", name: "Beam", qty: 2, priceEUR: 20, costEUR: 10, pricingMode: "per_day" }],
      },
      equipment: { listModels: async () => [{ id: "model", typeId: "type", subtype: "Цифровой микшер", name: "Flow 8", dailyPriceEUR: 5 }], listTypes: async () => [{ id: "type", name: "Звук" }] },
      finance: { listTransactions: async () => [], listProjectEstimateExclusions: async () => [], listProjectEstimateLines: async () => [], getProjectEstimateSettings: async () => ({ projectId: "project", totalDiscountType: "percent", totalDiscountValue: 0 }), listFxRates: async () => [], projectWriteoffEUR: async () => 0 },
      people: {},
    } as unknown as BillingDeps);

    const invoice = await billing.projectInvoice("project");
    expect(invoice.rentalLines).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "Цифровой микшер Flow 8", amountEUR: 15 }),
      expect.objectContaining({ label: "Beam", periods: 3, amountEUR: 120, costEUR: 60 }),
    ]));
    expect(invoice.contractorCostEUR).toBe(60);
  });

  it("does not expose an internal project-role comment in the client invoice", async () => {
    const start = "2026-07-17T10:00:00.000Z";
    const end = "2026-07-18T10:00:00.000Z";
    const billing = createBillingService({
      projects: {
        getProject: async () => ({ id: "project", startsAt: start, endsAt: end }),
        listReservations: async () => [],
        listAssignments: async () => [],
        listProjectRoles: async () => [{ id: "role", title: "Монтажник", comment: "Позвонить координатору у ворот", requiredCount: 2, rateEUR: 100 }],
        listContractorItems: async () => [],
        listProjects: async () => [],
      },
      equipment: { listModels: async () => [], listTypes: async () => [] },
      finance: {
        listTransactions: async () => [],
        listProjectEstimateExclusions: async () => [], listProjectEstimateLines: async () => [],
        getProjectEstimateSettings: async () => ({ projectId: "project", totalDiscountType: "percent", totalDiscountValue: 0 }),
        listFxRates: async () => [], projectWriteoffEUR: async () => 0,
      },
      people: {},
    } as unknown as BillingDeps);

    const invoice = await billing.projectInvoice("project");

    expect(invoice.laborLines).toEqual([expect.objectContaining({ label: "Монтажник", detail: "" })]);
    expect(JSON.stringify(invoice)).not.toContain("Позвонить координатору");
  });

  it("marks a quote role title only for structured project roles", async () => {
    const invoiceFor = (roles: unknown[], assignments: unknown[]) => createBillingService({
      projects: {
        getProject: async () => ({ id: "project", startsAt: "2026-07-17T10:00:00.000Z", endsAt: "2026-07-18T10:00:00.000Z" }),
        listReservations: async () => [], listContractorItems: async () => [], listProjects: async () => [],
        listAssignments: async () => assignments, listProjectRoles: async () => roles,
      },
      equipment: { listModels: async () => [], listTypes: async () => [] },
      finance: { listTransactions: async () => [], listProjectEstimateExclusions: async () => [], listProjectEstimateLines: async () => [], getProjectEstimateSettings: async () => ({ projectId: "project", totalDiscountType: "percent", totalDiscountValue: 0 }), listFxRates: async () => [], projectWriteoffEUR: async () => 0 },
      people: {},
    } as unknown as BillingDeps).projectInvoice("project");
    const assignment = { id: "assignment", status: "accepted", roleNote: "Free text", rateEUR: 50 };
    expect((await invoiceFor([{ id: "role", title: "Монтажник", requiredCount: 1, rateEUR: 50 }], [assignment])).laborLines).toEqual([expect.objectContaining({ refId: "role", quoteRoleTitle: "Монтажник" })]);
    const legacy = await invoiceFor([], [assignment]);
    expect(legacy.laborLines).toEqual([expect.objectContaining({ refId: "assignment", label: "Free text", amountEUR: 50 })]);
    expect(legacy.laborLines[0]).not.toHaveProperty("quoteRoleTitle");
  });

  it("replaces hidden source positions with one combined manual position", async () => {
    const start = "2026-07-17T10:00:00.000Z";
    const end = "2026-07-18T10:00:00.000Z";
    const now = new Date().toISOString();
    const billing = createBillingService({
      projects: {
        getProject: async () => ({ id: "project", startsAt: start, endsAt: end }),
        listReservations: async () => [
          { id: "courier", modelId: "courier-model", qty: 1, isReserve: false, startsAt: start, endsAt: end },
          { id: "installer", modelId: "installer-model", qty: 1, isReserve: false, startsAt: start, endsAt: end },
        ],
        listAssignments: async () => [],
        listProjectRoles: async () => [],
        listContractorItems: async () => [],
        listProjects: async () => [],
      },
      equipment: {
        listModels: async () => [
          { id: "courier-model", typeId: "type", name: "Курьер", dailyPriceEUR: 20 },
          { id: "installer-model", typeId: "type", name: "Монтажник", dailyPriceEUR: 40 },
        ],
        listTypes: async () => [{ id: "type", name: "Услуги" }],
        listContractors: async () => [],
      },
      finance: {
        listTransactions: async () => [],
        getProjectEstimateSettings: async () => ({ projectId: "project", totalDiscountType: "percent", totalDiscountValue: 0 }),
        listFxRates: async () => [], projectWriteoffEUR: async () => 0,
        listProjectEstimateExclusions: async () => [], listProjectEstimateLines: async () => [
          { id: "saved-courier", projectId: "project", source: "equipment", sourceRefId: "courier", section: "Услуги", name: "Курьер", qty: 1, priceEUR: 20, costEUR: 20, discountType: "percent", discountValue: 0, comment: "", hidden: true, sortOrder: 0, createdAt: now, updatedAt: now },
          { id: "saved-installer", projectId: "project", source: "equipment", sourceRefId: "installer", section: "Услуги", name: "Монтажник", qty: 1, priceEUR: 40, costEUR: 40, discountType: "percent", discountValue: 0, comment: "", hidden: true, sortOrder: 1, createdAt: now, updatedAt: now },
          { id: "combined", projectId: "project", source: "manual", sourceRefId: null, section: "Услуги", name: "Монтаж + доставка", qty: 1, priceEUR: 60, costEUR: 60, discountType: "percent", discountValue: 0, comment: "", hidden: false, sortOrder: 2, createdAt: now, updatedAt: now },
        ],
      },
      people: {},
    } as unknown as BillingDeps);

    const invoice = await billing.projectInvoice("project");

    expect(invoice.rentalLines.map((line) => line.label)).toEqual(["Монтаж + доставка"]);
    expect(invoice.invoiceEUR).toBe(60);
    expect(invoice.costEUR).toBe(60);
    expect(invoice.profitEUR).toBe(0);
  });
});
