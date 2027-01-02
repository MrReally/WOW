// Shared primitives used across every module contract.
// These are wire-level types: what crosses module boundaries and the network.

export type ID = string;
export type ISODateTime = string; // e.g. "2026-06-14T10:00:00.000Z"

/** Base currency for every aggregate (Apex, payback, debts). */
export const BASE_CURRENCY = "EUR" as const;

export type Currency = "EUR" | "USD" | "RSD" | "RUB" | "GBP";

export const CURRENCIES: Currency[] = ["EUR", "USD", "RSD", "RUB", "GBP"];

export type Role = "admin" | "warehouse" | "tech";

export const ROLES: Role[] = ["admin", "warehouse", "tech"];

// ── Permissions (granular role-based access) ─────────────────────────────────
// Custom roles are sets of these keys. The Owner role implicitly has all.

export type Permission =
  | "backoffice.access"
  | "apex.view"
  | "apex.projectProblems.notify"
  | "apex.clientFollowups.notify"
  | "operations.view"
  | "operations.bulk_mark"
  | "operations.quantity_reconcile"
  | "operations.stage.back"
  | "operations.stage.back.after.warehouse.turnover"
  | "warehouse.view"
  | "warehouse.catalog.manage"
  | "warehouse.model.convert"
  | "warehouse.model.delete"
  | "warehouse.issue"
  | "warehouse.unit.status"
  | "warehouse.costs.view"
  | "warehouse.import"
  | "warehouse.inventory.participate"
  | "warehouse.inventory.manage"
  | "warehouse.inventory.claim-zone"
  | "warehouse.inventory.add-serial"
  | "warehouse.inventory.add-model"
  | "supplies.view"
  | "supplies.move"
  | "supplies.catalog.manage"
  | "supplies.purchase.manage"
  | "projects.view"
  | "projects.manage"
  | "projects.complete.override"
  | "projects.reservation.manage"
  | "projects.timing.manage"
  | "projects.timing.viewAll"
  | "projects.assignment.manage"
  | "projects.note.view"
  | "clients.manage"
  | "siteOrders.view"
  | "siteOrders.manage"
  | "finance.view"
  | "finance.manage"
  | "finance.manual_cost.reconcile"
  | "finance.transaction.backdate"
  | "finance.account.adjust"
  | "telegram.finance.transactions"
  | "operations.finance.view"
  | "operations.finance.manage"
  | "operations.finance.writeoff"
  | "operations.payroll.view"
  | "operations.payroll.manage"
  | "operations.contractor_turnover.view"
  | "operations.contractor_turnover.manage"
  | "contractors.secret.view"
  | "venues.view"
  | "venues.manage"
  | "venues.archive"
  | "venues.delete"
  | "plans.view"
  | "plans.manage"
  | "people.view"
  | "people.manage"
  | "people.applications.review"
  | "telegram.inbox.manage"
  | "roles.manage"
  | "notifications.advanced"
  | "notifications.project.stage"
  | "notifications.equipment.issued"
  | "notifications.equipment.incomplete"
  | "data.backup"
  | "data.restore"
  | "data.reset";

export interface PermissionMeta {
  key: Permission;
  group: string;
  label: string;
}

/** Catalog used to render the role editor, grouped by area. */
export const PERMISSIONS: PermissionMeta[] = [
  { key: "backoffice.access", group: "Backoffice", label: "Вход в desktop/backoffice ERP-режим" },
  { key: "apex.view", group: "Apex (управление)", label: "Видеть Apex — прокаты, проблемы, долги" },
  { key: "apex.projectProblems.notify", group: "Apex (управление)", label: "Получать сводки о проблемах проектов" },
  { key: "apex.clientFollowups.notify", group: "Apex (управление)", label: "Получать сводки по работе с клиентами" },
  { key: "operations.view", group: "Operations (бригада)", label: "Видеть Operations — рабочее окно бригады" },
  { key: "operations.quantity_reconcile", group: "Operations (бригада)", label: "Сверять и выдавать недостающие кабели и количественное оборудование" },
  { key: "operations.bulk_mark", group: "Operations (бригада)", label: "Массово отмечать приборы на доставке, монтаже и демонтаже" },
  { key: "operations.stage.back", group: "Operations (бригада)", label: "Возвращать проект на предыдущий этап" },
  { key: "operations.stage.back.after.warehouse.turnover", group: "Operations (бригада)", label: "Возвращать проект назад после завершения складского оборота" },
  { key: "warehouse.view", group: "Склад", label: "Видеть склад и каталог" },
  { key: "warehouse.catalog.manage", group: "Склад", label: "Управлять каталогом (типы/модели/единицы)" },
  { key: "warehouse.model.convert", group: "Склад", label: "Менять режим учёта модели" },
  { key: "warehouse.model.delete", group: "Склад", label: "Удалять модели вместе с единицами" },
  { key: "warehouse.import", group: "Склад", label: "Импорт каталога из CSV" },
  { key: "warehouse.issue", group: "Склад", label: "Выдавать и принимать оборудование" },
  { key: "warehouse.unit.status", group: "Склад", label: "Менять статус единиц (ремонт, утеря)" },
  { key: "warehouse.costs.view", group: "Склад", label: "Видеть стоимость ремонтов и сервисов" },
  { key: "warehouse.inventory.participate", group: "Склад · инвентаризация", label: "Участвовать в инвентаризации" },
  { key: "warehouse.inventory.manage", group: "Склад · инвентаризация", label: "Шеф инвентаризации: создавать, назначать и проводить" },
  { key: "warehouse.inventory.claim-zone", group: "Склад · инвентаризация", label: "Самостоятельно занимать свободную зону" },
  { key: "warehouse.inventory.add-serial", group: "Склад · инвентаризация", label: "Добавлять серийную единицу существующей модели" },
  { key: "warehouse.inventory.add-model", group: "Склад · инвентаризация", label: "Добавлять оборудование другой существующей модели" },
  { key: "supplies.view", group: "Расходники", label: "Видеть остатки расходников" },
  { key: "supplies.move", group: "Расходники", label: "Проводить расход, списание и корректировку" },
  { key: "supplies.catalog.manage", group: "Расходники", label: "Управлять категориями, позициями и ёмкостями" },
  { key: "supplies.purchase.manage", group: "Расходники", label: "Принимать закупки и управлять пополнением" },
  { key: "projects.view", group: "Планирование", label: "Видеть проекты" },
  { key: "projects.manage", group: "Планирование", label: "Создавать/редактировать проекты" },
  { key: "projects.complete.override", group: "Планирование", label: "Закрывать проект с автоматическим урегулированием обязательств" },
  { key: "projects.reservation.manage", group: "Планирование", label: "Брони и распределение" },
  { key: "projects.timing.manage", group: "Планирование", label: "Тайминги — создавать и редактировать" },
  { key: "projects.timing.viewAll", group: "Планирование", label: "Видеть весь тайминг (параллельные процессы)" },
  { key: "projects.assignment.manage", group: "Планирование", label: "Назначать и приглашать людей на проект" },
  { key: "projects.note.view", group: "Планирование", label: "Видеть заметку по проекту" },
  { key: "clients.manage", group: "Планирование", label: "Управлять клиентами" },
  { key: "siteOrders.view", group: "Планирование", label: "Видеть заявки с сайта и контакты их клиентов" },
  { key: "siteOrders.manage", group: "Планирование", label: "Повторять и закрывать заявки с сайта" },
  { key: "finance.view", group: "Финансы", label: "Видеть финансы" },
  { key: "finance.manage", group: "Финансы", label: "Транзакции, счета, курсы" },
  { key: "finance.transaction.backdate", group: "Финансы", label: "Создавать и исправлять операции задним числом" },
  { key: "finance.manual_cost.reconcile", group: "Финансы", label: "Подтверждать фактические расходы по смете" },
  { key: "finance.account.adjust", group: "Финансы", label: "Корректировать остатки счетов" },
  { key: "telegram.finance.transactions", group: "Финансы", label: "Проводить транзакции через Telegram-бота" },
  { key: "operations.finance.view", group: "Operations · финансы", label: "Видеть оплату клиента в Operations" },
  { key: "operations.finance.manage", group: "Operations · финансы", label: "Вносить оплату клиента в Operations" },
  { key: "operations.finance.writeoff", group: "Operations · финансы", label: "Списывать остаток долга клиента" },
  { key: "operations.payroll.view", group: "Operations · выплаты", label: "Видеть людей и ставки проекта в Operations" },
  { key: "operations.payroll.manage", group: "Operations · выплаты", label: "Отмечать выплаты людям в Operations" },
  { key: "operations.contractor_turnover.view", group: "Operations · подрядчики", label: "Видеть приёмку и возврат оборудования подрядчиков" },
  { key: "operations.contractor_turnover.manage", group: "Operations · подрядчики", label: "Проводить приёмку и возврат оборудования подрядчиков" },
  { key: "contractors.secret.view", group: "Подрядчики", label: "Видеть секретные комментарии складов подрядчиков" },
  { key: "venues.view", group: "Площадки", label: "Видеть пространство Venues" },
  { key: "venues.manage", group: "Площадки и планы", label: "Управлять площадками" },
  { key: "venues.archive", group: "Площадки", label: "Архивировать и восстанавливать площадки" },
  { key: "venues.delete", group: "Площадки", label: "Удалять площадки окончательно" },
  { key: "plans.view", group: "Площадки и планы", label: "Видеть технические планы" },
  { key: "plans.manage", group: "Площадки и планы", label: "Редактировать планы (сцена, слои, версии)" },
  { key: "people.view", group: "Администрирование", label: "Видеть людей" },
  { key: "people.manage", group: "Администрирование", label: "Создавать/редактировать людей" },
  { key: "people.applications.review", group: "Администрирование", label: "Рассматривать анкеты из Telegram" },
  { key: "telegram.inbox.manage", group: "Администрирование", label: "Рабочий Telegram-чат от лица бота" },
  { key: "roles.manage", group: "Администрирование", label: "Управлять ролями и правами" },
  { key: "notifications.advanced", group: "Администрирование", label: "Расширенные уведомления о действиях в системе" },
  { key: "notifications.project.stage", group: "Уведомления", label: "Получать уведомления о смене рабочего этапа проекта" },
  { key: "notifications.equipment.issued", group: "Уведомления", label: "Получать уведомления о выдаче оборудования" },
  { key: "notifications.equipment.incomplete", group: "Уведомления", label: "Получать уведомления о некомплекте при возврате" },
  { key: "data.backup", group: "Администрирование", label: "Скачивать полные резервные копии базы" },
  { key: "data.restore", group: "Администрирование", label: "Восстанавливать базу из резервной копии" },
  { key: "data.reset", group: "Администрирование", label: "Сброс/очистка базы данных" },
];

export const ALL_PERMISSIONS: Permission[] = PERMISSIONS.map((p) => p.key);

/** Authenticated caller — resolved from a session token, Telegram, or dev bypass. */
export interface AuthContext {
  userId: ID;
  telegramId: string | null;
  email: string | null;
  displayName: string;
  nickname: string | null;
  roleId: ID | null;
  roleName: string;
  isOwner: boolean;
  operationsShowAllProjects: boolean;
  permissions: Permission[];
}

export interface Paginated<T> {
  items: T[];
  total: number;
}

/** Standard error envelope returned by the API. */
export interface ApiError {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

/**
 * A Problem is the system's way of surfacing a conflict WITHOUT blocking the
 * action that caused it (incomplete return, double-booking, missing person).
 * Problems are owned by whichever module detects them and shown in Apex.
 */
export type ProblemKind =
  | "incomplete_return" // некомплект
  | "reservation_conflict"
  | "overdue_debt"
  | "contractor_return_due"
  | "kit_incomplete"
  | "unit_lost"
  | "unit_repair";

export type ProblemSeverity = "info" | "warning" | "critical";

export interface Problem {
  id: ID;
  kind: ProblemKind;
  severity: ProblemSeverity;
  title: string;
  detail: string;
  /** Opaque references to entities in other modules (ids only, never joins). */
  refs: Record<string, string>;
  resolved: boolean;
  createdAt: ISODateTime;
  resolvedAt: ISODateTime | null;
}
