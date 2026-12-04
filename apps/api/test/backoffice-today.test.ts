import { describe, expect, it, vi } from "vitest";
import type { Equipment, Finance, People, Projects } from "@sever/contracts";
import { createApexService } from "../src/modules/apex/service.js";

describe("read-only backoffice dashboard", () => {
  it("uses read-only project and problem readers, never synchronizing mutations", async () => {
    const listProjects = vi.fn(async () => { throw new Error("mutating list called"); });
    const listProblems = vi.fn(async () => { throw new Error("synchronizing list called"); });
    const projects = { listProjects, listProblems, listProjectsReadOnly: async () => [], listProblemsReadOnly: async () => [], listClients: async () => [], listOpenContractorItems: async () => [], contractorDebts: async () => [] } as unknown as Projects.ProjectsService;
    const equipment = { listProblems: async () => [] } as unknown as Equipment.EquipmentService;
    const finance = { outstandingDebts: async () => [], listAccounts: async () => [] } as unknown as Finance.FinanceService;
    const result = await createApexService({ projects, equipment, finance, people: {} as People.PeopleService }).dashboard(true);
    expect(result.problems).toEqual([]);
    expect(listProjects).not.toHaveBeenCalled();
    expect(listProblems).not.toHaveBeenCalled();
  });
});
