import { describe, expect, it } from "vitest";
import { selectionDelta } from "./DocumentEditor.tsx";

describe("document revision preview", () => {
  it("names only units that appear or disappear", () => {
    expect(selectionDelta(["a", "b"], ["b", "c"])).toEqual({ added: ["c"], removed: ["a"] });
    expect(selectionDelta(["a"], ["a"])).toEqual({ added: [], removed: [] });
    expect(selectionDelta([], ["x", "y"])).toEqual({ added: ["x", "y"], removed: [] });
  });
});
