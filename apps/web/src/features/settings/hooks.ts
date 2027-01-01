import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { People, Finance, AppSettings } from "@sever/contracts";
import { api, authenticatedFetch } from "../../lib/api.ts";
import { encryptBackup, importBackupRecipient } from "./encryptedBackup.ts";

export interface BackupStatus {
  available: boolean;
  restoreAvailable: boolean;
  reason: string | null;
  restoreReason: string | null;
  maxRestoreBytes: number;
}

export function usePeople(status: People.UserListStatus = "active", enabled = true) {
  return useQuery({ enabled, queryKey: ["people", status], queryFn: () => api.get<People.UserDTO[]>(`/api/people?status=${status}`) });
}
export function useRoles() {
  return useQuery({ queryKey: ["roles"], queryFn: () => api.get<People.RoleDTO[]>("/api/roles") });
}
export function useBotInfo() {
  return useQuery({ queryKey: ["telegram", "bot-info"], queryFn: () => api.get<{ username: string | null }>("/api/telegram/bot-info") });
}
export function useCalendarFeed() {
  return useQuery({ queryKey: ["me", "calendar-feed"], queryFn: () => api.get<People.CalendarFeedDTO>("/api/me/calendar-feed") });
}
export function useAllCalendarFeed(enabled: boolean) {
  return useQuery({ enabled, queryKey: ["me", "all-calendar-feed"], queryFn: () => api.get<People.CalendarFeedDTO>("/api/me/all-calendar-feed") });
}
export function useTelegramInboxSettings(enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["telegram", "inbox-settings"],
    queryFn: () => api.get<People.TelegramInboxSettingsDTO>("/api/telegram/inbox-settings"),
  });
}
export function useSetTelegramInboxSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: People.UpdateTelegramInboxSettingsInput) =>
      api.put<People.TelegramInboxSettingsDTO>("/api/telegram/inbox-settings", input),
    meta: { successMessage: "Telegram Inbox сохранён" },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["telegram", "inbox-settings"] }),
  });
}
export function useDateTimeSettings() {
  return useQuery({
    queryKey: ["app-settings", "date-time"],
    queryFn: () => api.get<AppSettings.DateTimeSettingsDTO>("/api/app-settings/date-time"),
  });
}
export function useSetDateTimeSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AppSettings.UpdateDateTimeSettingsInput) =>
      api.put<AppSettings.DateTimeSettingsDTO>("/api/app-settings/date-time", input),
    meta: { successMessage: "Формат даты и времени сохранён" },
    onSuccess: (settings) => qc.setQueryData(["app-settings", "date-time"], settings),
  });
}
export function useProjectNameTemplateSettings() {
  return useQuery({ queryKey: ["app-settings", "project-name-template"], queryFn: () => api.get<AppSettings.ProjectNameTemplateSettingsDTO>("/api/app-settings/project-name-template") });
}
export function useSetProjectNameTemplateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AppSettings.ProjectNameTemplateSettingsDTO) => api.put<AppSettings.ProjectNameTemplateSettingsDTO>("/api/app-settings/project-name-template", input),
    meta: { successMessage: "Шаблон названия проекта сохранён" },
    onSuccess: data => qc.setQueryData(["app-settings", "project-name-template"], data),
  });
}
export function useProjectProblemNotificationSettings() {
  return useQuery({ queryKey: ["app-settings", "project-problem-notifications"], queryFn: () => api.get<AppSettings.ProjectProblemNotificationSettingsDTO>("/api/app-settings/project-problem-notifications") });
}
export function useSetProjectProblemNotificationSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AppSettings.ProjectProblemNotificationSettingsDTO) => api.put<AppSettings.ProjectProblemNotificationSettingsDTO>("/api/app-settings/project-problem-notifications", input),
    meta: { successMessage: "Интервалы уведомлений сохранены" },
    onSuccess: data => qc.setQueryData(["app-settings", "project-problem-notifications"], data),
  });
}
export function useClientFollowupNotificationSettings() {
  return useQuery({ queryKey: ["app-settings", "client-followup-notifications"], queryFn: () => api.get<AppSettings.ClientFollowupNotificationSettingsDTO>("/api/app-settings/client-followup-notifications") });
}
export function useSetClientFollowupNotificationSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AppSettings.ClientFollowupNotificationSettingsDTO) => api.put<AppSettings.ClientFollowupNotificationSettingsDTO>("/api/app-settings/client-followup-notifications", input),
    meta: { successMessage: "Сроки клиентских сводок сохранены" },
    onSuccess: data => qc.setQueryData(["app-settings", "client-followup-notifications"], data),
  });
}
export function useDressCodeOptions(includeArchived = false) {
  return useQuery({ queryKey: ["app-settings", "dress-codes", includeArchived], queryFn: () => api.get<AppSettings.DressCodeOptionDTO[]>(`/api/app-settings/dress-codes${includeArchived ? "?includeArchived=true" : ""}`) });
}
export function useCreateDressCodeOption() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (label: string) => api.post<AppSettings.DressCodeOptionDTO>("/api/app-settings/dress-codes", { label }), onSuccess: () => qc.invalidateQueries({ queryKey: ["app-settings", "dress-codes"] }) });
}
export function useUpdateDressCodeOption() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: ({ id, input }: { id: string; input: Partial<Pick<AppSettings.DressCodeOptionDTO, "label" | "active" | "sortOrder">> }) => api.patch(`/api/app-settings/dress-codes/${id}`, input), onSuccess: () => qc.invalidateQueries({ queryKey: ["app-settings", "dress-codes"] }) });
}
export function useSetMyPreferences() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: People.UpdateMyPreferencesInput) =>
      api.patch<{ user: People.UserDTO | null; permissions: string[]; isOwner: boolean }>("/api/people/me/preferences", input),
    meta: { successMessage: "Настройки сохранены" },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["me"] });
      qc.invalidateQueries({ queryKey: ["projects", "mine"] });
    },
  });
}
export function useFxRates() {
  return useQuery({ queryKey: ["finance", "fx"], queryFn: () => api.get<Finance.FxRateDTO[]>("/api/finance/fx") });
}
export function useResetStatus(enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["admin", "reset-status"],
    queryFn: () => api.get<{ available: boolean; reason: string | null }>("/api/admin/reset-status"),
  });
}

export function useBackupStatus(enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["admin", "backup-status"],
    queryFn: () => api.get<BackupStatus>("/api/admin/backup-status"),
  });
}

function downloadFilename(disposition: string | null): string {
  return disposition?.match(/filename="([^"]+)"/)?.[1] ?? `sever-backup-${new Date().toISOString().slice(0, 10)}.dump`;
}

export function useCreateBackup() {
  return useMutation({
    mutationFn: async () => {
      const response = await authenticatedFetch("/api/admin/backup");
      return { blob: await response.blob(), filename: downloadFilename(response.headers.get("content-disposition")) };
    },
    meta: { successMessage: "Резервная копия создана" },
  });
}

export function useCreateEncryptedBackup() {
  return useMutation({
    mutationFn: async (publicKey: string) => {
      // Validate the public recipient before requesting any production data.
      const recipient = await importBackupRecipient(publicKey);
      const response = await authenticatedFetch("/api/admin/backup", { cache: "no-store" });
      const encrypted = await encryptBackup(await response.arrayBuffer(), recipient);
      return { blob: new Blob([encrypted], { type: "application/octet-stream" }), filename: downloadFilename(response.headers.get("content-disposition")) + ".severbk" };
    },
    meta: { successMessage: "Зашифрованная резервная копия создана" },
    gcTime: 0,
  });
}
export function useSendBackupToTelegram() {
  return useMutation({
    mutationFn: () => api.post<{ sent: true; filename: string; size: number }>("/api/admin/backup/telegram", {}),
    meta: { successMessage: "Резервная копия отправлена в Telegram" },
  });
}

export function useFullExport() {
  return useMutation({
    mutationFn: async () => {
      const response = await authenticatedFetch("/api/reports/full-export.csv");
      const fallback = `sever-full-export-${new Date().toISOString().slice(0, 10)}.csv`;
      return {
        blob: await response.blob(),
        filename: response.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ?? fallback,
      };
    },
    meta: { successMessage: "Экспорт подготовлен" },
  });
}

export function useTransactionCashExport() {
  return useMutation({
    mutationFn: async (filter: { from: string; to: string }) => {
      const params = new URLSearchParams({ from: filter.from, to: filter.to });
      const response = await authenticatedFetch(`/api/reports/transaction-export.csv?${params}`);
      const fallback = `sever-cash-transactions-${filter.from}-${filter.to}.csv`;
      return {
        blob: await response.blob(),
        filename: response.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ?? fallback,
      };
    },
    meta: { successMessage: "CSV-выписка подготовлена" },
  });
}

export function useSendTransactionCashExportToTelegram() {
  return useMutation({
    mutationFn: (filter: { from: string; to: string }) => {
      const params = new URLSearchParams({ from: filter.from, to: filter.to });
      return api.post<{ sent: true; filename: string }>(`/api/reports/transaction-export.csv/telegram?${params}`, {});
    },
    meta: { successMessage: "CSV-выписка отправлена в Telegram" },
  });
}

export function useSendFullExportToTelegram() {
  return useMutation({
    mutationFn: () => api.post<{ sent: true; filename: string }>("/api/reports/full-export.csv/telegram", {}),
    meta: { successMessage: "CSV отправлен в Telegram" },
  });
}

export function useRestoreBackup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (file: File) => {
      const response = await authenticatedFetch("/api/admin/restore", {
        method: "POST",
        headers: { "content-type": "application/octet-stream", "x-sever-restore-confirm": "RESTORE" },
        body: file,
      });
      return response.json() as Promise<{ ok: true; safetyBackupFile: string; restoredAt: string }>;
    },
    meta: { successMessage: "База восстановлена" },
    onSuccess: () => qc.invalidateQueries(),
  });
}

export function useCreateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: People.CreateUserInput) => api.post<People.CreatedUserDTO>("/api/people", input),
    meta: { successMessage: "Пользователь создан" },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["people"] }),
  });
}
export function useUpdateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: People.UpdateUserInput }) => api.patch(`/api/people/${id}`, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["people"] }),
  });
}
export function useUnlinkTelegram() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<People.UserDTO>(`/api/people/${id}/unlink-telegram`, {}),
    meta: { successMessage: "Telegram отвязан" },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["people"] }),
  });
}
export function useArchiveUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<People.UserDTO>(`/api/people/${id}/archive`, {}),
    meta: { successMessage: "Человек перемещён в удалённые" },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["people"] }),
  });
}
export function useDeleteUserPermanently() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/people/${id}`),
    meta: { successMessage: "Пользователь удалён" },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["people"] }),
  });
}
export function useResetPassword() {
  return useMutation({
    mutationFn: (id: string) => api.post<{ temporaryPassword: string }>(`/api/people/${id}/reset-password`, {}),
    meta: { successMessage: "Пароль сброшен" },
  });
}

export function useCreateRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: People.CreateRoleInput) => api.post<People.RoleDTO>("/api/roles", input),
    meta: { successMessage: "Роль создана" },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["roles"] }),
  });
}
export function useUpdateRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: People.UpdateRoleInput }) => api.patch(`/api/roles/${id}`, input),
    meta: { successMessage: "Роль сохранена" },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["roles"] }),
  });
}
export function useDeleteRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/roles/${id}`),
    meta: { successMessage: "Роль удалена" },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["roles"] }),
  });
}

export function useSetFxRate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { currency: Finance.FxRateDTO["currency"]; rateToEUR: number }) => api.put("/api/finance/fx", input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["finance"] }),
  });
}
export function useResetData() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (mode: "demo" | "empty") => api.post("/api/admin/reset", { mode }),
    meta: { successMessage: "База пересоздана" },
    onSuccess: () => qc.invalidateQueries(),
  });
}
export function useInventorySettings(enabled=true){return useQuery({enabled,queryKey:["app-settings","inventory"],queryFn:()=>api.get<AppSettings.InventorySettingsDTO>("/api/app-settings/inventory")});}
export function useSetInventorySettings(){const qc=useQueryClient();return useMutation({mutationFn:(input:AppSettings.InventorySettingsDTO)=>api.put<AppSettings.InventorySettingsDTO>("/api/app-settings/inventory",input),onSuccess:()=>qc.invalidateQueries({queryKey:["app-settings","inventory"]}),meta:{successMessage:"Настройка инвентаризации сохранена"}});}
