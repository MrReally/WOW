// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Projects } from "@sever/contracts";
import { StageProgressCard } from "./OperationsProjectPage.tsx";
import { contractorProgress, warehouseProgress } from "./equipmentProgress.ts";

it("includes counted items packed in prep without treating them as issued", () => {
  const quantity = { modelId: "terminator", qty: 5, packedQty: 2 };
  expect(warehouseProgress("prep", [], 0, [quantity], [], [quantity])).toEqual({ done: 2, total: 5 });
  expect(warehouseProgress("pickup", [], 0, [quantity], [], [quantity])).toEqual({ done: 0, total: 5 });
});

afterEach(cleanup);

const stamp = "2026-12-18T12:00:00Z";
const line = (qty: number, receivedAt: string | null, returnedAt: string | null = null): Projects.ContractorOrderLineDTO => ({
  id: "line", orderId: "order", catalogItemId: "catalog", name: "PAR", note: null, qty, receivedAt, returnedAt,
});

describe("operations equipment progress", () => {
  it("adds warehouses and contractors without counting a packed or unmarked unit as picked", () => {
    const owned = warehouseProgress("pickup", [
      { id: "first", isReserve: false, statuses: ["picked"] },
      { id: "first", isReserve: false, statuses: ["picked"] },
      { id: "second", isReserve: false, statuses: ["packed"] },
    ], 14, [], []);
    const supplier = contractorProgress("pickup", [
      { fulfillmentMode: "dry_rental", lines: [line(8, stamp)] },
      { fulfillmentMode: "contractor_delivery", lines: [line(4, null)] },
    ], []);
    expect(owned).toEqual({ done: 1, total: 14 });
    expect(supplier).toEqual({ done: 8, total: 8 });
    render(<StageProgressCard stage="pickup" owned={owned} supplier={supplier} supplierUnavailable={false} onOpenContractors={() => {}} />);
    expect(screen.getByText("9 из 22")).toBeTruthy();
    expect(screen.getByText("Свой склад: забрано 1 из 14")).toBeTruthy();
    expect(screen.getByText("Подряд: принято 8 из 8")).toBeTruthy();
  });

  it("counts contractor quantities on the appropriate stage, never counting commercial lines twice", () => {
    const orders = [
      { fulfillmentMode: "dry_rental" as const, lines: [line(8, stamp)] },
      { fulfillmentMode: "contractor_delivery" as const, lines: [line(4, stamp, stamp), line(2, null)] },
    ];
    const legacy = [
      { orderId: "order", kind: "equipment" as const, qty: 8, receivedAt: stamp, returnedAt: null },
      { orderId: null, kind: "equipment" as const, qty: 5, receivedAt: stamp, returnedAt: stamp },
      { orderId: null, kind: "setup" as const, qty: 20, receivedAt: null, returnedAt: null },
    ];
    expect(contractorProgress("prep", orders, legacy)).toBeNull();
    expect(contractorProgress("pickup", orders, legacy)).toEqual({ done: 13, total: 13 });
    expect(contractorProgress("delivery", orders, legacy)).toEqual({ done: 4, total: 6 });
    expect(contractorProgress("pickup", orders, legacy, false)).toEqual({ done: 17, total: 19 });
    expect(contractorProgress("return", orders, legacy)).toEqual({ done: 9, total: 17 });
  });

  it("does not include quantity-tracked cables where no marks exist, and does not count an incomplete return as returned", () => {
    const quantities = [{ modelId: "cable", qty: 5 }];
    const journal = [
      { modelId: "cable", qty: 3, action: "issued" as const },
      { modelId: "cable", qty: 1, action: "returned" as const },
      { modelId: "cable", qty: 1, action: "return_incomplete" as const },
    ];
    expect(warehouseProgress("prep", [], 0, quantities, journal)).toEqual({ done: 0, total: 0 });
    expect(warehouseProgress("pickup", [], 0, quantities, journal)).toEqual({ done: 1, total: 5 });
    expect(warehouseProgress("return", [], 0, quantities, journal)).toEqual({ done: 1, total: 3 });
  });

  it("accepts a deliberate held-in-reserve mark at mount only for reserves", () => {
    const rows = [
      { id: "spare", isReserve: true, statuses: ["held_in_reserve"] as const },
      { id: "active", isReserve: false, statuses: ["held_in_reserve"] as const },
    ];
    expect(warehouseProgress("mount", rows, 2, [], [])).toEqual({ done: 1, total: 2 });
  });

  it("suppresses combined totals if data is missing and links to pending contractor work", () => {
    const open = vi.fn();
    const view = render(<StageProgressCard stage="return" owned={{ done: 14, total: 14 }} supplier={null} supplierUnavailable={true} onOpenContractors={open} />);
    expect(screen.queryByRole("progressbar")).toBeNull();
    view.rerender(<StageProgressCard stage="return" owned={{ done: 14, total: 14 }} supplier={{ done: 0, total: 8 }} supplierUnavailable={false} onOpenContractors={open} />);
    expect(screen.getByText("14 из 22")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Открыть подряд" }));
    expect(open).toHaveBeenCalledOnce();
  });
});
