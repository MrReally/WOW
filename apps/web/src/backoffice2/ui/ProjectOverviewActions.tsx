import { useEscape } from "./useEscape.ts";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { PROJECT_STATUSES, type Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { DuplicateProjectSheet } from "../../features/projects/components/DuplicateProjectSheet.tsx";
import { EditProjectSheet } from "../../features/projects/components/EditProjectSheet.tsx";
import { useAccounts } from "../../features/finance/hooks.ts";
import { useAnnounceProjectStatus, useClients, useSetProjectFinanceTracking, useSetProjectStatus } from "../../features/projects/hooks.ts";
import { api } from "../../lib/api.ts";
import { toast } from "../../lib/toastBus.ts";
import { Button, Pill } from "./index.tsx";
import "./project-overview-actions.css";

export interface CompletionCheck { canComplete: boolean; canAutoResolve: boolean; issues: { code: string; title: string; detail: string; autoResolvable: boolean }[] }
const NEEDS_ACCOUNT = ["client_debt", "crew_payment", "contractor_payment"];
/** Whether the manual completion can be confirmed given who is asking and what is still open. */
export function canConfirmCompletion(check: CompletionCheck, allowOverride: boolean, accountId: string) {
  const needsAccount = check.issues.some(issue => NEEDS_ACCOUNT.includes(issue.code));
  return allowOverride && check.issues.every(issue => issue.autoResolvable) && (!needsAccount || !!accountId);
}

export function ProjectOverviewActions({ project }: { project: Projects.ProjectDTO }) {
  const { projectStatusLabel } = useI18n();
  const { can } = useSession();
  const queryClient = useQueryClient();
  const canManage = can("projects.manage");
  const canOverride = can("projects.complete.override");
  const clients = useClients();
  const accounts = useAccounts(can("finance.view") || canOverride);
  const setStatus = useSetProjectStatus();
  const announce = useAnnounceProjectStatus();
  const tracking = useSetProjectFinanceTracking();
  const [edit, setEdit] = useState(false);
  const [duplicate, setDuplicate] = useState(false);
  const [check, setCheck] = useState<CompletionCheck | null>(null);
  useEscape(() => setCheck(null), check !== null);
  const [accountId, setAccountId] = useState("");
  const [busy, setBusy] = useState(false);
  if (!canManage) return null;
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["bo2"] });
  const choose = async (status: Projects.ProjectStatus) => {
    if (status === project.status) return;
    if (status !== "completed") { setStatus.mutate({ id: project.id, status }, { onSuccess: refresh }); return; }
    setBusy(true);
    try {
      const result = await api.get<CompletionCheck>(`/api/projects/${project.id}/completion-check`);
      if (result.canComplete) { await api.post(`/api/projects/${project.id}/complete-manually`, {}); toast("success", "Проект завершён"); refresh(); } else setCheck(result);
    } catch (error) { toast("error", error instanceof Error ? error.message : "Не удалось проверить завершение"); } finally { setBusy(false); }
  };
  const confirmCompletion = async () => {
    setBusy(true);
    try { await api.post(`/api/projects/${project.id}/complete-manually`, accountId ? { accountId } : {}); toast("success", "Проект завершён, обязательства проведены"); setCheck(null); refresh(); }
    catch (error) { toast("error", error instanceof Error ? error.message : "Не удалось завершить проект"); } finally { setBusy(false); }
  };
  return <section className="bo2-overview-actions" aria-label="Действия с проектом">
    <div className="bo2-overview-status" role="group" aria-label="Статус проекта">{PROJECT_STATUSES.map(status => <button type="button" key={status} aria-pressed={project.status === status} data-project-status={status} disabled={busy || setStatus.isPending || status === "awaiting_payouts"} title={status === "awaiting_payouts" ? "Автоматический статус после закрытия оборота и оплаты клиента" : undefined} onClick={() => void choose(status)}>{projectStatusLabel[status]}</button>)}</div>
    <div className="bo2-overview-buttons">
      <Button onClick={() => setEdit(true)}>Изменить</Button>
      <Button onClick={() => setDuplicate(true)}>Дублировать</Button>
      <Button disabled={announce.isPending} onClick={() => announce.mutate(project.id)}>Сообщить персоналу</Button>
      {can("finance.manage") && <Button aria-pressed={project.financeTracked} disabled={tracking.isPending} onClick={() => tracking.mutate({ id: project.id, financeTracked: !project.financeTracked }, { onSuccess: refresh })}>{project.financeTracked ? "Финансовый учёт: включён" : "Финансовый учёт: выключен"}</Button>}
    </div>
    {check && <div className="bo2-overview-completion" role="dialog" aria-label="Проверка перед завершением">
      <strong>Проверка перед завершением</strong>
      {check.issues.length === 0 ? <p>Открытых обязательств нет.</p> : <><p>Проект не будет завершён, пока эти факты не урегулированы.</p>{check.issues.map((issue, index) => <div key={`${issue.code}-${index}`}><b>{issue.title}</b><span>{issue.detail}</span>{!issue.autoResolvable && <Pill tone="warn">вручную</Pill>}</div>)}</>}
      {canOverride && check.issues.some(issue => NEEDS_ACCOUNT.includes(issue.code)) && <label>EUR-счёт для подтверждаемых оплат<select value={accountId} onChange={event => setAccountId(event.target.value)}><option value="">Выберите счёт</option>{(accounts.data ?? []).filter(account => account.currency === "EUR").map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>}
      <div className="bo2-overview-buttons">{canOverride && <Button variant="primary" disabled={busy || !canConfirmCompletion(check, canOverride, accountId)} onClick={() => void confirmCompletion()}>{check.issues.length === 0 ? "Завершить проект" : "Подтвердить факты и завершить"}</Button>}<Button variant="ghost" onClick={() => setCheck(null)}>Отмена</Button></div>
    </div>}
    <EditProjectSheet open={edit} project={project} clients={clients.data ?? []} onClose={() => { setEdit(false); refresh(); }} />
    <DuplicateProjectSheet open={duplicate} project={project} onClose={() => { setDuplicate(false); refresh(); }} />
  </section>;
}
