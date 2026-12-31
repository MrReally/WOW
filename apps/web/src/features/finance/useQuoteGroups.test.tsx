// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import type { Finance } from "@sever/contracts";
import { useQuoteGroups } from "./useQuoteGroups.ts";

const row = (id: string, priceEUR: number): Finance.EstimatePdfLineDTO => ({ id, section: "Свет", name: id, count: "1", priceEUR, originalPriceEUR: priceEUR, discountType: "percent", discountValue: 0, costEUR: 1, comment: "" });
const text = { name: "Комплект", section: "Услуги", comment: "" };

it("adds, blocks after a change, confirms again and restores the rows on undo", () => {
  const lines = [row("a", 10), row("b", 20)];
  const { result, rerender } = renderHook(({ current }) => useQuoteGroups(current, 0.0085), { initialProps: { current: lines } });
  let problem = "";
  act(() => { problem = result.current.add(["a"], text); });
  expect(problem).toContain("не меньше двух");
  expect(result.current.groups).toEqual([]);

  act(() => { problem = result.current.add(["a", "b"], text); });
  expect(problem).toBe("");
  expect(result.current.lines).toMatchObject([{ name: "Комплект", priceEUR: 30 }]);

  const changed = [row("a", 12), row("b", 20)];
  rerender({ current: changed });
  const id = result.current.groups[0]!.id;
  expect(result.current.issues).toMatchObject([{ groupId: id, kind: "changed" }]);
  expect(result.current.lines).toEqual(changed);
  act(() => result.current.confirm(id));
  expect(result.current.issues).toEqual([]);
  expect(result.current.lines).toMatchObject([{ priceEUR: 32 }]);

  act(() => result.current.undo(id));
  expect(result.current.lines).toEqual(changed);
});

it("cannot confirm a group whose row disappeared", () => {
  const { result, rerender } = renderHook(({ current }) => useQuoteGroups(current, 0), { initialProps: { current: [row("a", 10), row("b", 20)] } });
  act(() => { result.current.add(["a", "b"], text); });
  rerender({ current: [row("a", 10)] });
  act(() => result.current.confirm(result.current.groups[0]!.id));
  expect(result.current.issues).toMatchObject([{ kind: "invalid" }]);
});
