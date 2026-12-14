import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { Projects } from "@sever/contracts";
import { ProjectDaysZonesTab } from "./ProjectDaysZonesTab.tsx";

const mutate = vi.fn();
vi.mock("../../app/i18n.tsx", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock("../../app/session.ts", () => ({ useSession: () => ({ can: () => true }) }));
vi.mock("../../features/projects/hooks.ts", () => ({ useTimings: () => ({ data: [] }) }));
vi.mock("../../features/finance/hooks.ts", () => ({
  useProjectEstimateLines: () => ({ data: [{
    id: "line", name: "Led bar", qty: 4, section: "Light", isShared: true, zone: "Stage",
    dayKeys: ["2026-12-19", "2026-12-21"],
  }] }),
  useUpdateEstimateLineSchedule: () => ({ mutate }),
}));

it("shows formerly shared lines on their saved days and allows editing", () => {
  const project = { id: "project", startsAt: "2026-12-19T12:00Z", endsAt: "2026-12-21T12:00Z" } as Projects.ProjectDTO;
  render(<ProjectDaysZonesTab project={project} />);
  const cells = screen.getAllByRole("button", { name: /Led bar/ });
  expect(cells).toHaveLength(2);
  fireEvent.click(cells[0]!);
  const panel = within(screen.getByRole("complementary"));
  expect(panel.queryByRole("checkbox")).toBeNull();
  expect(panel.getByDisplayValue("Stage")).toBeTruthy();
  expect(mutate).not.toHaveBeenCalled();
  fireEvent.click(panel.getByRole("button", { name: "20.12" }));
  expect(mutate).toHaveBeenCalledWith({ lineId: "line", dayKeys: null });
});
