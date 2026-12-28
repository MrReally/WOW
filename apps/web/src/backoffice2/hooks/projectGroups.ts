import { Projects } from "@sever/contracts";

export const projectGroups = [
  { id: "all", label: "bo2.allProjects" },
  { id: "active", label: "bo2.activeProjects" },
  { id: "confirmed", label: "bo2.confirmedProjects" },
  { id: "drafts", label: "bo2.drafts" },
  { id: "payment", label: "bo2.awaitingPayment" },
  { id: "archive", label: "bo2.archive" },
] as const;

export type ProjectGroup = typeof projectGroups[number]["id"];

export const statusGroups: Record<ProjectGroup, Projects.ProjectStatus[]> = {
  all: Projects.PROJECT_STATUSES.filter(status => status !== "cancelled"),
  active: Projects.PROJECT_STATUSES.filter(status => status !== "completed" && status !== "cancelled"),
  confirmed: ["confirmed", "in_progress"],
  drafts: ["draft"],
  payment: ["awaiting_payment"],
  archive: ["completed", "cancelled"],
};
