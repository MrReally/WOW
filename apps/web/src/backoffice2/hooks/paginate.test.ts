import { describe, expect, it } from "vitest";
import { paginate, type PrintBlock } from "./paginate.ts";

const row = (id: string, height = 20): PrintBlock => ({ id, kind: "row", height });
const group = (id: string, height = 24): PrintBlock => ({ id, kind: "group", height });

describe("paginate", () => {
  it("keeps everything on one page when it fits together with the total", () => {
    expect(paginate([group("g"), row("a"), row("b")], 200, 300, 40).map(page => page.ids)).toEqual([["g", "a", "b"]]);
  });
  it("never splits a row and marks later pages as continued", () => {
    const pages = paginate([row("a", 60), row("b", 60), row("c", 60)], 130, 130, 10);
    expect(pages.map(page => page.ids)).toEqual([["a", "b"], ["c"]]);
    expect(pages.map(page => page.continued)).toEqual([false, true]);
  });
  it("moves a group heading together with its first row", () => {
    const pages = paginate([row("a", 80), group("g", 24), row("b", 40)], 110, 200, 10);
    expect(pages.map(page => page.ids)).toEqual([["a"], ["g", "b"]]);
  });
  it("opens a new page when the total does not fit after the last row", () => {
    expect(paginate([row("a", 90)], 100, 100, 30).map(page => page.ids)).toEqual([["a"], []]);
  });
  it("lets an oversized single block stand alone instead of looping", () => {
    expect(paginate([row("a", 500), row("b", 20)], 100, 100, 10).map(page => page.ids)).toEqual([["a"], ["b"]]);
  });
});
