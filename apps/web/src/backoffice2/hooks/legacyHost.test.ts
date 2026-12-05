import { describe, expect, it } from "vitest";
import { operationsProjectId } from "../pages/OperationsPage.tsx";
import { legacyPath } from "../ui/LegacyApp.tsx";

describe("legacy screens inside v2", () => {
  it("keeps legacy paths in the v2 shell and sends project links to the v2 card tabs", () => {
    expect(legacyPath("/operations")).toBe("/backoffice-v2/operations");
    expect(legacyPath("/operations/projects/p1")).toBe("/backoffice-v2/operations/projects/p1");
    expect(legacyPath("/projects/p1")).toBe("/backoffice-v2/projects/p1");
    expect(legacyPath("/projects/p1/plan")).toBe("/backoffice-v2/projects/p1?tab=stage");
    expect(legacyPath("/projects/p1/invoice")).toBe("/backoffice-v2/projects/p1?tab=proposal");
    expect(legacyPath("/projects")).toBe("/backoffice-v2/projects");
    expect(legacyPath("/warehouse/units/u1")).toBe("/backoffice-v2/warehouse/units/u1");
  });
  it("reads the project id from the operations URL", () => {
    expect(operationsProjectId("/backoffice-v2/operations/projects/abc")).toBe("abc");
    expect(operationsProjectId("/backoffice-v2/operations")).toBeNull();
  });
});
