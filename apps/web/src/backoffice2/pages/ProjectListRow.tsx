import { useState } from "react";
import { Link } from "react-router-dom";
import type { Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { DuplicateProjectSheet } from "../../features/projects/components/DuplicateProjectSheet.tsx";
import { useAssignments, usePeople, useProjectInvoice, useProjectRoles } from "../../features/projects/hooks.ts";
import { personName } from "../../lib/people.ts";
import { Pill } from "../ui/index.tsx";
import { StageBar } from "../ui/StageBar.tsx";

const STATUS_TONE: Record<Projects.ProjectStatus, "ok" | "warn" | "info" | "mute" | "payout"> = { draft: "mute", confirmed: "info", in_progress: "warn", awaiting_payment: "warn", awaiting_payouts: "payout", completed: "ok", cancelled: "mute" };
const RESPONSIBLE = /продюсер|менеджер|producer|manager|menadžer|producent/i;
/** The person who answers for a project: the first confirmed assignment on a producer/manager role. */
export function responsibleUserId(roles: Pick<Projects.ProjectRoleDTO, "id" | "title">[], assignments: Pick<Projects.AssignmentDTO, "roleId" | "userId" | "status">[]): string | null {
  const roleIds = new Set(roles.filter(role => RESPONSIBLE.test(role.title)).map(role => role.id));
  return assignments.find(item => item.roleId && roleIds.has(item.roleId) && (item.status === "added" || item.status === "accepted"))?.userId ?? null;
}

export function ProjectListRow({ project, client, venue }: { project: Projects.ProjectDTO; client: string; venue: string }) {
  const { projectStatusLabel, locale } = useI18n();
  const { can } = useSession();
  const [duplicating, setDuplicating] = useState(false);
  const roles = useProjectRoles(project.id);
  const assignments = useAssignments(project.id);
  const people = usePeople(can("people.view"));
  const invoice = useProjectInvoice(project.id, can("finance.view"));
  const userId = responsibleUserId(Array.isArray(roles.data) ? roles.data : [], Array.isArray(assignments.data) ? assignments.data : []);
  const owner = userId && can("people.view") ? personName((Array.isArray(people.data) ? people.data : []).find(user => user.id === userId), "—") : "—";
  const total = invoice.data ? `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(invoice.data.invoiceEUR)} €` : "—";
  const shortDate = (value: string | null) => value ? new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : locale === "sr" ? "sr-Latn-RS" : "en-GB", { timeZone: "Europe/Belgrade", day: "numeric", month: "short" }).format(new Date(value)).replace(/\.$/, "") : "—";
  const dates = project.startsAt && project.endsAt ? (() => { const start = new Date(project.startsAt); const end = new Date(project.endsAt); const sameMonth = start.getUTCFullYear() === end.getUTCFullYear() && start.getUTCMonth() === end.getUTCMonth(); if (!sameMonth) return `${shortDate(project.startsAt)}–${shortDate(project.endsAt)}`; const month = shortDate(project.startsAt).replace(/^\d+\s*/, ""); const startDay = shortDate(project.startsAt).match(/^\d+/)?.[0] ?? ""; const endDay = shortDate(project.endsAt).match(/^\d+/)?.[0] ?? ""; return startDay === endDay ? `${startDay} ${month}` : `${startDay}–${endDay} ${month}`; })() : "Дата не указана";
  const status = locale === "ru" ? ({ in_progress: "в работе", confirmed: "подтверждён", awaiting_payment: "ожидает оплаты", awaiting_payouts: "ожидает выплат", draft: "черновик", completed: "завершён", cancelled: "отменён" } as Record<Projects.ProjectStatus, string>)[project.status] : projectStatusLabel[project.status];
  return <div className="bo2-project-row" role="row">
    <span role="cell"><Link to={`/backoffice-v2/projects/${project.id}`}>{project.name}</Link>{project.seriesId && <> <Pill tone="info">серия {project.seriesOccurrenceKey ?? "—"}/8</Pill></>}<br /><small>{client}</small></span>
    <span role="cell" className="num">{dates}</span><span role="cell">{venue}</span><span role="cell">{owner}</span><span role="cell"><Pill tone={STATUS_TONE[project.status]}>{status}</Pill></span>
    <span role="cell"><StageBar stage={project.operationStage} draft={project.status === "draft"} /></span>
    {can("finance.view") && <span role="cell" className="num">{total}</span>}
    <span role="cell">{can("projects.manage") && <button type="button" className="bo2-link-button" onClick={() => setDuplicating(true)}>Дублировать</button>}{duplicating && <DuplicateProjectSheet open project={project} onClose={() => setDuplicating(false)} />}</span>
  </div>;
}
