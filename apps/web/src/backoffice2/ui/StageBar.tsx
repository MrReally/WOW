import "./components.css";
import { PROJECT_CHECKLIST_GROUPS, type Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";

const keys = { prep: "bo2.stagePrep", pickup: "bo2.stagePickup", delivery: "bo2.stageDelivery", mount: "bo2.stageMount", show: "bo2.stageShow", dismantle: "bo2.stageDismantle", return: "bo2.stageReturn" } as const;
export function StageBar({ stage, draft = false }: { stage: Projects.ProjectChecklistGroup; draft?: boolean }) {
  const { t } = useI18n();
  const current = draft ? -1 : PROJECT_CHECKLIST_GROUPS.indexOf(stage);
  if (!draft && current < 0) return null;
  return <div className="bo2-stage"><span>{draft ? t("bo2.notStarted") : `${current + 1}/${PROJECT_CHECKLIST_GROUPS.length} · ${t(keys[stage])}`}</span><div>{PROJECT_CHECKLIST_GROUPS.map((step, index) => <span key={step} title={t(keys[step])} className={index < current ? "is-done" : index === current ? "is-current" : ""} />)}</div></div>;
}


