import type { Equipment, Finance, Projects, Role } from "@sever/contracts";
import type { BadgeTone } from "../ui-kit/index.ts";
import { configuredDateTime, configuredDateRange } from "./dateFormat.ts";

// Presentation-only mapping of machine codes to Russian labels + badge tones.
// Lives in the web layer; the contract keeps stable English codes.
export const transactionCategoryLabel: Record<Finance.TxCategory, string> = {
  rental_revenue: "Начисление аренды (без движения денег)",
  prepayment: "Предоплата", debt_settlement: "Оплата клиента",
  purchase: "Закупка", repair: "Ремонт", salary: "Зарплата", adjustment: "Корректировка", other: "Прочее",
};

export const unitStatusLabel: Record<Equipment.UnitStatus, string> = {
  in_stock: "На складе",
  reserved: "Зарезервировано",
  on_project: "На проекте",
  in_repair: "В ремонте",
  at_contractor: "У подрядчика",
  installed: "Инсталлировано",
  lost: "Утеряно",
};

export const unitStatusTone: Record<Equipment.UnitStatus, BadgeTone> = {
  in_stock: "ok",
  reserved: "info",
  on_project: "warn",
  in_repair: "danger",
  at_contractor: "warn",
  installed: "info",
  lost: "danger",
};

export const projectStatusLabel: Record<Projects.ProjectStatus, string> = {
  draft: "Черновик",
  confirmed: "Подтверждён",
  in_progress: "В работе",
  awaiting_payment: "Ждёт оплаты",
  awaiting_payouts: "Ожидает выплат",
  completed: "Завершён",
  cancelled: "Отменён",
};

export const projectStatusTone: Record<Projects.ProjectStatus, BadgeTone> = {
  draft: "neutral",
  confirmed: "info",
  in_progress: "warn",
  awaiting_payment: "danger",
  awaiting_payouts: "payout",
  completed: "ok",
  cancelled: "danger",
};

export const roleLabel: Record<Role, string> = {
  admin: "Владелец / Админ",
  warehouse: "Склад",
  tech: "Монтажник",
};

export const problemKindLabel: Record<string, string> = {
  incomplete_return: "Некомплект",
  kit_incomplete: "Неполная комплектность",
  reservation_conflict: "Конфликт броней",
  overdue_debt: "Просрочка долга",
  contractor_return_due: "Вернуть подрядчику",
  unit_lost: "Утеря",
  unit_repair: "Ремонт",
};

export function eur(amount: number): string {
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "EUR",
    // Project estimates are calculated to cents. Keep a non-zero fractional
    // part, but do not add redundant ",00" to whole amounts.
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function money(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("ru-RU", {
      style: "currency",
      currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}

export function dateTime(iso: string): string {
  return configuredDateTime(iso);
}

export function dateRange(startIso: string | null, endIso: string | null): string {
  return configuredDateRange(startIso, endIso);
}

export const projectStagePresentation: Record<Projects.ProjectChecklistGroup, { label: string; icon: string }> = {
  prep: { label: "Сбор", icon: "▣" },
  pickup: { label: "Забор", icon: "↑" },
  delivery: { label: "Доставка", icon: "→" },
  mount: { label: "Монтаж", icon: "⌂" },
  show: { label: "Шоу", icon: "★" },
  dismantle: { label: "Демонтаж", icon: "↓" },
  return: { label: "Возврат", icon: "↩" },
};

export const inviteCancellationReasonLabel: Record<Projects.InviteCancelledEvent["reason"], string> = {
  project_cancelled: "Отмена мероприятия",
  role_filled: "Роль укомплектована",
  already_assigned: "Уже назначен на проект",
  role_removed: "Роль удалена",
  assignment_removed: "Приглашение отозвано",
};
