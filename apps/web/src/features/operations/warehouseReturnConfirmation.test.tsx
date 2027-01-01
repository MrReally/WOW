// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Equipment } from "@sever/contracts";
import { confirmedWarehouseReturn } from "./warehouseReturnConfirmation.ts";
import { WarehouseTurnoverPrompt } from "./WarehouseTurnoverPrompt.tsx";

const project = "project";
const unit = { id: "par", status: "in_stock" as const, currentProjectId: null };
const marked = { unitId: unit.id, stage: "return" as const, status: "returned" as const };
const event = (id: string, action: Equipment.JournalAction, serial: boolean, qty: number | null, second: number, toStatus: Equipment.UnitStatus | null = null) => ({ id, action, unitId: serial ? unit.id : null, modelId: serial ? null : "cable", qty, at: `2026-12-31T10:00:${String(second).padStart(2, "0")}Z`, toStatus });
const issue = event("issue", "issued", true, null, 1, "on_project");
const returned = event("return", "returned", true, null, 2, "in_stock");
const issueCable = event("ci", "issued", false, 4, 3);
const returnCable = event("cr", "returned", false, 4, 4);

afterEach(() => { cleanup(); localStorage.clear(); });

it("requires physical serial returns and every quantity issue including unplanned models", () => {
  expect(confirmedWarehouseReturn(project, [unit.id], [unit], [marked], [issue, returned, issueCable])).toBe(false);
  expect(confirmedWarehouseReturn(project, [unit.id], [unit], [marked], [issue, returned, issueCable, returnCable])).toBe("ci,cr,issue,return");
  expect(confirmedWarehouseReturn(project, [], [], [], [issueCable, returnCable])).toBe("ci,cr");
  expect(confirmedWarehouseReturn(project, [unit.id], [unit], [], [issue, returned])).toBe(false);
  expect(confirmedWarehouseReturn(project, [unit.id], [unit], [marked], [issue])).toBe(false);
});

it("excludes only an explicit, latest detached repair from the active return, never fakes a return", () => {
  const old = { id: "old", status: "in_repair" as const, currentProjectId: null };
  const oldIssue = { ...event("old-issue", "issued", true, null, 1, "on_project"), unitId: old.id };
  const detach = { ...event("detach", "replacement_detached", true, null, 2, "in_repair"), unitId: old.id };
  const laterIssue = { ...event("reissue", "issued", true, null, 5, "on_project"), unitId: old.id };
  const base = [oldIssue, detach, issue, returned];
  expect(confirmedWarehouseReturn(project, [unit.id], [unit, old], [marked], base)).toBe("detach,issue,old-issue,return");
  expect(confirmedWarehouseReturn(project, [unit.id], [unit, old], [marked], [oldIssue, detach, issue])).toBe(false);
  expect(confirmedWarehouseReturn(project, [unit.id, old.id], [unit, old], [marked], base)).toBe(false);
  expect(confirmedWarehouseReturn(project, [unit.id], [unit, {...old, currentProjectId: project}], [marked], base)).toBe(false);
  expect(confirmedWarehouseReturn(project, [unit.id], [unit, old], [marked], [...base, laterIssue])).toBe(false);
  expect(confirmedWarehouseReturn(project, [unit.id], [unit], [marked], base)).toBeNull();
  expect(confirmedWarehouseReturn(project, [unit.id], [unit, old], [marked, {...marked, unitId: old.id}], base)).toBe(false);
});
it("rejects stale marks, reversed or incomplete returns, unknown and empty ledgers", () => {
  expect(confirmedWarehouseReturn(project, [unit.id], [{ ...unit, status: "on_project", currentProjectId: project }], [marked], [issue, returned])).toBe(false);
  expect(confirmedWarehouseReturn(project, [unit.id], [unit], [marked], [issue, returned, event("reverse", "return_reversed", true, null, 3)])).toBe(false);
  expect(confirmedWarehouseReturn(project, [unit.id], [unit], [marked], [issue, event("missing", "return_incomplete", true, null, 3)])).toBe(false);
  expect(confirmedWarehouseReturn(project, [unit.id], [unit], [marked], [issue, event("partial", "return_incomplete", true, null, 3, "in_stock")])).toBe("issue,partial");
  expect(confirmedWarehouseReturn(project, [], [], [], [issueCable, event("missing", "return_incomplete", false, 4, 5)])).toBe(false);
  expect(confirmedWarehouseReturn(project, [], [], [], [])).toBe(false);
  expect(confirmedWarehouseReturn(project, [unit.id], [], [], [issue])).toBeNull();
  expect(confirmedWarehouseReturn(project, [], [], [], new Array(2000).fill(issueCable))).toBeNull();
});

it("shows only on transition, dismissal survives remount and the same completion signature, new cycle allows a prompt", () => {
  const props = { projectId: "prompt-cancel", userId: "operator", pending: false, error: null, onComplete: vi.fn() };
  const view = render(<WarehouseTurnoverPrompt {...props} completion={false} />);
  expect(screen.queryByRole("dialog")).toBeNull();
  view.rerender(<WarehouseTurnoverPrompt {...props} completion={null} />);
  expect(screen.queryByRole("dialog")).toBeNull();
  view.rerender(<WarehouseTurnoverPrompt {...props} completion="return-cycle-1" />);
  expect(screen.getByRole("dialog", { name: "Всё оборудование возвращено. Завершить складской оборот?" })).toBeTruthy();
  expect(props.onComplete).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(props.onComplete).not.toHaveBeenCalled();
  view.unmount();
  const next = render(<WarehouseTurnoverPrompt {...props} completion="return-cycle-1" />);
  expect(screen.queryByRole("dialog")).toBeNull();
  next.rerender(<WarehouseTurnoverPrompt {...props} completion={false} />);
  next.rerender(<WarehouseTurnoverPrompt {...props} completion="return-cycle-1" />);
  expect(screen.queryByRole("dialog")).toBeNull();
  next.rerender(<WarehouseTurnoverPrompt {...props} completion={false} />);
  next.rerender(<WarehouseTurnoverPrompt {...props} completion="return-cycle-2" />);
  fireEvent.click(screen.getByRole("button", { name: /^Завершить$/ }));
  expect(props.onComplete).toHaveBeenCalledOnce();
});

it("does not prompt when entering an already returned project or after unverified transition", () => {
  const props = { projectId: "already-complete", userId: "operator", pending: false, error: null, onComplete: vi.fn() };
  const view = render(<WarehouseTurnoverPrompt {...props} completion={null} />);
  view.rerender(<WarehouseTurnoverPrompt {...props} completion="return-cycle-1" />);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(props.onComplete).not.toHaveBeenCalled();
});
