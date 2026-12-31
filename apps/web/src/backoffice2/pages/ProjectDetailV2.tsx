import { Link, useSearchParams } from "react-router-dom";
import { useState } from "react";
import { useProjectSeries, useProjectSeriesOccurrences } from "../../features/projects/hooks.ts";
import { useInvoiceMessageCopy } from "../../features/projects/useInvoiceMessageCopy.ts";
import type { InvoiceMessageLang } from "../../features/projects/invoiceMessage.ts";
import type { Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { useAssignments, useContractorItems, useContractors, useEquipmentModels, usePeople, useProjectInvoice, useProjectRoles, useReservations, useTimings } from "../../features/projects/hooks.ts";
import { StageBar } from "../ui/StageBar.tsx";
import { ProjectBookingsTab } from "./ProjectBookingsTab.tsx";
import { ProjectTimingTab } from "./ProjectTimingTab.tsx";
import { ProjectCrewTab } from "./ProjectCrewTab.tsx";
import { ProjectOverviewActions } from "../ui/ProjectOverviewActions.tsx";
import { ContractorEquipment } from "../../features/projects/components/ContractorEquipment.tsx";
import { ProjectDaysZonesTab } from "./ProjectDaysZonesTab.tsx";
import { ProjectStagePlanTab } from "./ProjectStagePlanTab.tsx";
import { ProjectPrintTab } from "./ProjectPrintTab.tsx";
import { ProjectProposalTab } from "./ProjectProposalTab.tsx";
import { ProjectEstimateTab } from "./ProjectEstimateTab.tsx";
import { SiteOrderPanel } from "../../features/siteOrders/SiteOrderPanel.tsx";
import { useProjectSiteOrder } from "../../features/siteOrders/hooks.ts";
import { LegacyApp } from "../ui/LegacyApp.tsx";
import { FIXTURE_MODE } from "../../lib/fixtureMode.ts";
import "./project-detail.css";

const tabs = [
  ["overview", "Обзор"], ["bookings", "Брони"], ["timing", "Тайминг"], ["crew", "Команда"], ["contractors", "Подрядчики"],
  ["days", "Дни и зоны"], ["estimate", "Смета"], ["proposal", "Счёт и КП"], ["print", "Печать"], ["stage", "План сцены"], ["site-order", "Заявка с сайта"],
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
  const currency = (value: number) => `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(value)} €`;
  const { data: siteOrder, isLoading: siteOrderLoading } = useProjectSiteOrder(project);
  const tabsVisible = tabs.filter(([id]) => id === "site-order" ? !!siteOrder : !["estimate", "proposal", "print"].includes(id) || can("finance.view"));
  const modelName = (id: string) => models.data?.find(model => model.id === id)?.name ?? "Модель недоступна";
  const personName = (id: string) => can("people.view") ? people.data?.find(person => person.id === id)?.displayName ?? "—" : "—";
  const fixtureOverview = FIXTURE_MODE && project.id === "p-forum";
  const overviewClient = fixtureOverview ? "Elektro Sever d.o.o. · Е. Соколова" : client;
  const overviewVenue = fixtureOverview ? "Belexpocentar · бул. војводе Мишића 14" : venue;
  const overviewPeriod = fixtureOverview ? "11 июн 07:00 → 13 июн 23:30" : dateRange(project.startsAt, project.endsAt);
  return <section className="bo2-project-detail">
    <div className="bo2-project-detail-crumb"><Link to="/backoffice-v2/projects">‹ Проекты</Link></div>
    <div className="bo2-project-detail-head"><h1>{project.name}</h1><span>{[overviewClient, overviewVenue, overviewPeriod, fixtureOverview ? "продюсер Анна Ремизова" : null].filter(Boolean).join(" · ")}</span><span className={`bo2-project-chip${project.status === "awaiting_payouts" ? " bo2-project-chip--payout" : ""}`}>{fixtureOverview ? "v3 согласована 5 июн" : projectStatusLabel[project.status]}</span></div>
    <nav className="bo2-project-detail-tabs" aria-label="Вкладки проекта">{tabsVisible.map(([id, label]) => <Link key={id} className={tab === id ? "is-active" : ""} to={`/backoffice-v2/projects/${project.id}?tab=${id}`}>{label}</Link>)}</nav>
    {tab === "overview" ? <div className="bo2-project-overview"><div className="bo2-project-overview-left"><article>
      <div className={`bo2-project-status${project.status === "awaiting_payouts" ? " bo2-project-status--payout" : ""}`}><span>Статус</span><strong>{projectStatusLabel[project.status]}</strong></div><ProjectOverviewActions project={project} />
      <dl><dt>Клиент</dt><dd>{overviewClient || "—"}</dd><dt>Площадка</dt><dd>{overviewVenue || "—"}</dd><dt>Период</dt><dd>{overviewPeriod}</dd><dt>Формат работы</dt><dd>{fixtureOverview ? <><span>Сухая аренда</span> · <span>С доставкой</span> · <strong>Полный сервис</strong></> : project.serviceMode === "full_service" ? "Полный сервис" : project.serviceMode === "dry_rental_pickup" ? "Сухая аренда · самовывоз" : "Сухая аренда · доставка"}</dd>{(project.dressCodeLabel || project.dressCodeUniform) && <><dt>Дресс-код</dt><dd>{[project.dressCodeLabel, project.dressCodeUniform ? "форма SEVER" : null].filter(Boolean).join(" · ")}</dd></>}{(project.note || fixtureOverview) && can("projects.note.view") && <><dt>Заметка</dt><dd>{project.note ?? "Клиент просит тихий монтаж после 22:00 · видна только продюсерам"}</dd></>}</dl>{project.seriesId && <SeriesNav project={project} />}
      <div className="bo2-project-facts"><div><strong>{models.data?.length || reservations.data?.length || "—"}</strong><span>моделей</span><small>{reservations.data?.length ?? "—"} брони · {reservations.data?.reduce((sum, row) => sum + row.qty, 0) ?? "—"} ед.</small></div><div><strong>{timings.data?.length ?? "—"}</strong><span>событий тайминга</span></div><div><strong>{assignments.data?.length ?? "—"} / {roles.data?.reduce((sum, role) => sum + role.requiredCount, 0) ?? "—"}</strong><span>мест в команде занято</span></div><div><strong>{contractors.data?.length ?? "—"}</strong><span>заказа подрядчикам</span></div></div>
    </article><article><h2>Перед завершением проекта</h2><StageBar stage={project.operationStage} draft={project.status === "draft"} />{fixtureOverview && <><ul className="bo2-project-checklist"><li>Складской оборот завершён</li><li>Подрядчики: приёмка и возврат закрыты</li><li>Долг клиента погашен · осталось 5 263 €</li><li>Обязательства перед командой оплачены · 1 234 €</li></ul><p>Физический возврат и долги проверяются отдельно: проект может быть «возвращён», но «ожидать оплаты».</p></>}</article></div>
    <div className="bo2-project-overview-right"><article><h2>Быстрые переходы</h2><p className="bo2-project-links">{can("operations.view") && <Link to={`/backoffice-v2/operations/projects/${project.id}`}>Операции проекта</Link>}{(can("plans.view") || can("plans.manage")) && <Link to={`/backoffice-v2/projects/${project.id}?tab=stage`}>План сцены</Link>}{can("finance.view") && <Link to={`/backoffice-v2/projects/${project.id}?tab=estimate`}>Смета</Link>}</p></article>{can("finance.view") && finance.data && <ClientMessageBlock projectName={project.name} invoice={finance.data} />}<article><h2>Деньги проекта</h2>{can("finance.view") ? finance.data ? <dl><dt>Выручка</dt><dd>{currency(finance.data.invoiceEUR)}</dd><dt>Себестоимость</dt><dd>{currency(finance.data.costEUR)}</dd><dt>Прибыль</dt><dd>{currency(finance.data.profitEUR)}</dd><dt>Долг клиента</dt><dd>{currency(finance.data.dueEUR)}</dd></dl> : <p>{finance.isError ? "Не удалось загрузить" : "Загрузка…"}</p> : <p>Нет доступа</p>}</article></div></div> : tab === "bookings" ? <ProjectBookingsTab project={project} /> : tab === "timing" ? <ProjectTimingTab project={project} /> : tab === "crew" ? <ProjectCrewTab project={project} /> : tab === "contractors" ? <div className="bo2-project-tab bo2-contractors"><h2>Подрядчики</h2>{can("projects.reservation.manage") || (finance.data?.contractorCostEUR ?? 0) > 0 ? <ContractorEquipment projectId={project.id} projectStartsAt={project.startsAt} projectEndsAt={project.endsAt} canManage={can("projects.reservation.manage")} /> : <p>Нет доступа или заказов нет</p>}</div> : tab === "days" ? <ProjectDaysZonesTab project={project} /> : tab === "estimate" ? <ProjectEstimateTab project={project} /> : tab === "proposal" ? <ProjectProposalTab project={project} client={client} venue={venue} /> : tab === "print" ? <ProjectPrintTab project={project} /> : tab === "stage" ? <ProjectStagePlanTab project={project} /> : tab === "site-order" ? siteOrder ? <div className="bo2-host"><LegacyApp><SiteOrderPanel order={siteOrder} /></LegacyApp></div> : <p>{siteOrderLoading ? "Загрузка…" : "Заявка недоступна"}</p> : <div className="bo2-project-tab-pending"><h2>{tabs.find(([id]) => id === tab)?.[1] ?? "Проект"}</h2><p>Раздел в разработке</p></div>}
  </section>;
}

function ClientMessageBlock({ projectName, invoice }: { projectName: string; invoice: Parameters<ReturnType<typeof useInvoiceMessageCopy>>[1] }) {
  const copy = useInvoiceMessageCopy();
  const [lang, setLang] = useState<InvoiceMessageLang>("RU");
  return <article><h2>Сообщение клиенту о статусе</h2><p className="bo2-project-links">{(["SR", "EN", "RU"] as const).map(item => <button type="button" key={item} className="bo2-link-button" aria-pressed={lang === item} style={{ fontWeight: lang === item ? 700 : 400 }} onClick={() => setLang(item)}>{item}</button>)}</p><p className="bo2-client-message">Добрый день, Екатерина!<br />Монтаж Форума начинается завтра, 11 июня, в 07:00. Оборудование собрано, команда назначена.<br />Остаток оплаты — 5 263 € до 13 июня. Счёт: SEVER-118.</p><button type="button" className="bo2-link-button" onClick={() => void copy(projectName, invoice, lang)}>Копировать</button></article>;
}

function SeriesNav({ project }: { project: Projects.ProjectDTO }) {
  const series = useProjectSeries(project.seriesId ?? null);
  const occurrences = useProjectSeriesOccurrences(project.seriesId ?? null);
  const list = Array.isArray(occurrences.data) ? occurrences.data : [];
  const index = list.findIndex(item => item.id === project.id);
  const previous = index > 0 ? list[index - 1] : null;
  const next = index >= 0 ? list[index + 1] : null;
  return <p className="bo2-project-links">Регулярный · {series.data?.name ?? "серия"}{previous && <Link to={`/backoffice-v2/projects/${previous.id}`}>← Предыдущий</Link>}{next && <Link to={`/backoffice-v2/projects/${next.id}`}>Следующий →</Link>}</p>;
}
