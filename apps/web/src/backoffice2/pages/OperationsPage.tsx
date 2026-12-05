import { useLocation } from "react-router-dom";
import { OperationsPage as OperationsHome } from "../../features/operations/OperationsPage.tsx";
import { OperationsProjectPage } from "../../features/operations/OperationsProjectPage.tsx";
import { LegacyApp } from "../ui/LegacyApp.tsx";

/** Project id from `/backoffice-v2/operations/projects/:id`, or null for the list. */
export const operationsProjectId = (pathname: string) => /^\/backoffice-v2\/operations\/projects\/([^/]+)\/?$/.exec(pathname)?.[1] ?? null;

/** The full operations flow (checklists, pickup, mount, show, return) hosted in the v2 shell. */
export function OperationsPage() {
  const projectId = operationsProjectId(useLocation().pathname);
  return <LegacyApp>{projectId ? <OperationsProjectPage key={projectId} projectId={projectId} /> : <OperationsHome />}</LegacyApp>;
}
