import { Link, useSearchParams } from "react-router-dom";
import type { Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { useAssignments, useContractorItems, useContractors, useEquipmentModels, usePeople, useProjectInvoice, useProjectRoles, useReservations, useTimings } from "../../features/projects/hooks.ts";
import { StageBar } from "../ui/StageBar.tsx";
import { ProjectDaysZonesTab } from "./ProjectDaysZonesTab.tsx";
import { ProjectStagePlanTab } from "./ProjectStagePlanTab.tsx";
import { ProjectPrintTab } from "./ProjectPrintTab.tsx";
import { ProjectProposalTab } from "./ProjectProposalTab.tsx";
import { ProjectEstimateTab } from "./ProjectEstimateTab.tsx";
import "./project-detail.css";

const tabs = [
  ["overview", "Обзор"], ["bookings", "Брони"], ["timing", "Тайминг"], ["crew", "Команда"], ["contractors", "Подрядчики"],
  ["days", "Дни и зоны"], ["estimate", "Смета"], ["proposal", "Счёт и КП"], ["print", "Печать"], ["stage", "План сцены"],
] as const;

export function ProjectDetailV2({ project, client, venue }: { project: Projects.ProjectDTO; client: string; venue: string }) {
  const { dateRange, projectStatusLabel } = useI18n();
  const { can } = useSession();
  const [params] = useSearchParams();
  const tab = params.get("tab") ?? "overview";
  const reservations = useReservations(project.id);
  const timings = useTimings(project.id);
  const roles = useProjectRoles(project.id);
  const assignments = useAssignments(project.id);
  const contractors = useContractorItems(project.id);
  const contractorDirectory = useContractors();
  const models = useEquipmentModels();
  const people = usePeople(can("people.view"));
  const finance = useProjectInvoice(project.id, can("finance.view"));
  const currency = (value: number) => `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(value)} €`;
  const tabsVisible = tabs.filter(([id]) => !["estimate", "proposal", "print"].includes(id) || can("finance.view"));
  const modelName = (id: string) => models.data?.find(model => model.id === id)?.name ?? "Модель недоступна";
  const personName = (id: string) => can("people.view") ? people.data?.find(person => person.id === id)?.displayName ?? "—" : "—";
  return <section className="bo2-project-detail">
    <div className="bo2-project-detail-head"><Link to="/backoffice-v2/projects">‹  Проекты</Link><div><h1>{project.name}</h1><span>{client} · {venue} · {dateRange(project.startsAt, project.endsAt)}</span></div></div>
    <nav className="bo2-project-detail-tabs" aria-label="Вкладки проекта">{tabsVisible.map(([id, label]) => <Link key={id} className={tab === id ? "is-active" : ""} to={`/backoffice-v2/projects/${project.id}?tab=${id}`}>{label}</Link>)}</nav>
    {tab === "overview" ? <div className="bo2-project-overview"><div className="bo2-project-overview-left"><article>
      <div className="bo2-project-status"><span>Статус</span><strong>{projectStatusLabel[project.status]}</strong></div>
      <dl><dt>Клиент</dt><dd>{client || "—"}</dd><dt>Площадка</dt><dd>{venue || "—"}</dd><dt>Период</dt><dd>{dateRange(project.startsAt, project.endsAt)}</dd><dt>Формат работы</dt><dd>{project.serviceMode === "full_service" ? "Полный сервис" : project.serviceMode === "dry_rental_pickup" ? "Сухая аренда · самовывоз" : "Сухая аренда · доставка"}</dd>{project.note && can("projects.note.view") && <><dt>Заметка</dt><dd>{project.note}</dd></>}</dl>
      <div className="bo2-project-facts"><div><strong>{reservations.data?.length ?? "—"}</strong><span>броней</span></div><div><strong>{timings.data?.length ?? "—"}</strong><span>событий тайминга</span></div><div><strong>{assignments.data?.length ?? "—"} / {roles.data?.reduce((sum, role) => sum + role.requiredCount, 0) ?? "—"}</strong><span>мест в команде занято</span></div></div>
    </article><article><h2>Перед завершением проекта</h2><StageBar stage={project.operationStage} draft={project.status === "draft"} /></article></div>
    <div className="bo2-project-overview-right"><article><h2>Деньги проекта</h2>{can("finance.view") ? finance.data ? <dl><dt>Выручка</dt><dd>{currency(finance.data.invoiceEUR)}</dd><dt>Себестоимость</dt><dd>{currency(finance.data.costEUR)}</dd><dt>Прибыль</dt><dd>{currency(finance.data.profitEUR)}</dd><dt>Долг клиента</dt><dd>{currency(finance.data.dueEUR)}</dd></dl> : <p>{finance.isError ? "Не удалось загрузить" : "Загрузка…"}</p> : <p>Нет доступа</p>}</article></div></div> : tab === "bookings" ? <div className="bo2-project-tab"><h2>Брони</h2>{reservations.isLoading ? <p>Загрузка…</p> : reservations.data?.length ? <table><thead><tr><th>Модель</th><th>Количество</th><th>Период</th><th>Резерв</th></tr></thead><tbody>{reservations.data.map(item => <tr key={item.id}><td>{modelName(item.modelId)}</td><td>{item.qty}</td><td>{dateRange(item.startsAt ?? project.startsAt, item.endsAt ?? project.endsAt)}</td><td>{item.isReserve ? "Да" : "—"}</td></tr>)}</tbody></table> : <p>Броней нет</p>}</div> : tab === "timing" ? <div className="bo2-project-tab"><h2>Тайминг</h2>{timings.data?.length ? <table><thead><tr><th>Событие</th><th>Период</th><th>Ответственные</th></tr></thead><tbody>{timings.data.map(item => <tr key={item.id}><td>{item.title}</td><td>{dateRange(item.startsAt, item.endsAt)}</td><td>{item.assigneeIds.map(personName).join(", ") || "—"}</td></tr>)}</tbody></table> : <p>Событий нет</p>}</div> : tab === "crew" ? <div className="bo2-project-tab"><h2>Команда</h2>{roles.data?.length ? <table><thead><tr><th>Роль</th><th>Мест</th><th>Назначены</th><th>Ставка</th></tr></thead><tbody>{roles.data.map(role => <tr key={role.id}><td>{role.title}</td><td>{role.requiredCount}</td><td>{(assignments.data ?? []).filter(item => item.roleId === role.id && !["declined", "cancelled"].includes(item.status)).map(item => personName(item.userId)).join(", ") || "—"}</td><td>{role.rateEUR == null ? "—" : currency(role.rateEUR)}</td></tr>)}</tbody></table> : <p>Ролей нет</p>}</div> : tab === "contractors" ? <div className="bo2-project-tab"><h2>Подрядчики</h2>{contractors.data?.length ? <table><thead><tr><th>Подрядчик</th><th>Позиция</th><th>Количество</th><th>Себестоимость</th></tr></thead><tbody>{contractors.data.map(item => <tr key={item.id}><td>{contractorDirectory.data?.find(contractor => contractor.id === item.contractorId)?.name ?? "—"}</td><td>{item.name}</td><td>{item.qty}</td><td>{currency(item.costEUR * item.qty)}</td></tr>)}</tbody></table> : <p>Заказов нет</p>}</div> : tab === "days" ? <ProjectDaysZonesTab project={project} /> : tab === "estimate" ? <ProjectEstimateTab project={project} /> : tab === "proposal" ? <ProjectProposalTab project={project} /> : tab === "print" ? <ProjectPrintTab project={project} /> : tab === "stage" ? <ProjectStagePlanTab project={project} /> : <div className="bo2-project-tab-pending"><h2>{tabs.find(([id]) => id === tab)?.[1] ?? "Проект"}</h2><p>Раздел в разработке</p></div>}
  </section>;
}
