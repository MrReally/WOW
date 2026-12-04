import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSession } from "../../app/session.ts";
import { CreateProjectSheet } from "../../features/projects/components/CreateProjectSheet.tsx";
import { ProjectWizardSheet } from "../../features/projects/components/ProjectWizardSheet.tsx";
import "./project-actions.css";

export function ProjectCreationActions() {
  const { can } = useSession();
  const queryClient = useQueryClient();
  const [quickOpen, setQuickOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  if (!can("projects.manage")) return null;
  const closeQuick = () => { setQuickOpen(false); void queryClient.invalidateQueries({ queryKey: ["bo2", "projects"] }); };
  const closeWizard = () => { setWizardOpen(false); void queryClient.invalidateQueries({ queryKey: ["bo2", "projects"] }); };
  return <div className="bo2-project-actions"><button type="button" onClick={() => setQuickOpen(true)}>Быстрый проект</button><button type="button" onClick={() => setWizardOpen(true)}>+ Новый проект</button>{quickOpen && <CreateProjectSheet open onClose={closeQuick} />}{wizardOpen && <ProjectWizardSheet open onClose={closeWizard} detailsBase="/backoffice-v2/projects" />}</div>;
}
