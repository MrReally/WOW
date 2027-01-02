import { ProjectLink } from "../../features/finance/components/ProjectLink.tsx";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { belgradeDayStart, Finance } from "@sever/contracts";
import { api } from "../../lib/api.ts";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { useAccounts, useProjectsForFinance, useUpdateTransaction, useVoidTransaction } from "../../features/finance/hooks.ts";
import { AddTransactionSheet } from "../../features/finance/components/AddTransactionSheet.tsx";
import demo from "../fixtures/51-finance-operations.json";
import "./finance-operations.css";

type KindFilter = "all" | "income" | "expense" | "transfer" | "adjustment";
const filters: KindFilter[] = ["all", "income", "expense", "transfer", "adjustment"];
const demoMode = () => new URLSearchParams(window.location.search).get("fixture") === "demo";
const shortDay = (iso: string) => new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", timeZone: "Europe/Belgrade" }).format(new Date(iso));
const displayDate = (iso: string) => iso ? iso.split("-").reverse().join(".") : "";
const parseDate = (text: string) => { const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(text.trim()); return match ? `${match[3]}-${match[2]}-${match[1]}` : ""; };
const money = (amount: number) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(amount);
const kindOf = (row: Finance.TransactionDTO): KindFilter => row.transferId ? "transfer" : row.category === "adjustment" ? "adjustment" : row.kind;

export function FinanceOperationsPage() {
  const { t } = useI18n();
  const { can, user } = useSession();
  const qc = useQueryClient();
  const isDemo = demoMode();
  const realAccounts = useAccounts(!isDemo);
  const projects = useProjectsForFinance();
  const update = useUpdateTransaction();
  const remove = useVoidTransaction();
  const accounts = isDemo ? demo.accounts as Finance.AccountDTO[] : realAccounts.data ?? [];
  const [kind, setKind] = useState<KindFilter>("all");
  const [accountId, setAccountId] = useState("");
  const [from, setFrom] = useState(isDemo ? "2026-06-01" : "");
  const [to, setTo] = useState(isDemo ? "2026-06-10" : "");
  const [fromText, setFromText] = useState(isDemo ? "01.06.2026" : "");
  const [toText, setToText] = useState(isDemo ? "10.06.2026" : "");
  const [includeVoided, setIncludeVoided] = useState(false);
  const [shown, setShown] = useState(30);
  const [txOpen, setTxOpen] = useState(false);
  const [editing, setEditing] = useState<Finance.TransactionDTO | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [actionError, setActionError] = useState("");
  const reset = () => setShown(30);
  const params = new URLSearchParams({ limit: "100" });
  if (accountId) params.set("accountId", accountId);
  if (from) params.set("from", belgradeDayStart(from));
  if (to) { const dayAfter = new Date(`${to}T00:00:00Z`); dayAfter.setUTCDate(dayAfter.getUTCDate() + 1); params.set("to", belgradeDayStart(dayAfter.toISOString().slice(0,10))); }
  if (includeVoided) params.set("includeVoided", "true");
  const query = useQuery({
    queryKey: ["finance", "operations-v2", accountId, from, to, includeVoided, isDemo],
    queryFn: async (): Promise<Finance.TransactionPageDTO> => isDemo
      ? { ...demo.page, items: (demo.page.items as Finance.TransactionDTO[]).filter(row => (!accountId || row.accountId === accountId) && (includeVoided || !row.voidedAt) && (!from || Finance.transactionEffectiveDate(row) >= from) && (!to || Finance.transactionEffectiveDate(row) <= to)) }
      : (async () => {
          const items: Finance.TransactionDTO[] = [];
          let nextCursor: string | null = null;
          let total = 0;
          let deletedCount = 0;
          do {
            if (nextCursor) params.set("cursor", nextCursor);
            const page = await api.get<Finance.TransactionPageDTO>(`/api/backoffice/finance/transactions?${params}`);
            items.push(...page.items);
            total = page.total;
            deletedCount = page.deletedCount;
            nextCursor = page.nextCursor;
          } while (nextCursor);
          return { items, nextCursor: null, total, deletedCount };
        })(),
  });
  const rawRows = query.data?.items ?? [];
  const filteredRows = rawRows.filter(row => kind === "all" || kindOf(row) === kind);
  const rows = filteredRows.slice(0, shown);
  const total = query.data?.total ?? 0;
  const net = rawRows.reduce((sum, row) => row.voidedAt || row.transferId ? sum : sum + (row.kind === "income" ? row.amountEUR : -row.amountEUR), 0);
  const projectName = (id: string | null) => id ? projects.data?.find(project => project.id === id)?.name : null;
  const exportCsv = () => {
    const lines = ["date,recorded_at,backdated,kind,category,note,amount,currency,amountEUR,account", ...rows.map(row => [Finance.transactionEffectiveDate(row),row.createdAt,row.backdated?"yes":"no",row.kind, row.category, JSON.stringify(row.note ?? ""), row.amount, row.currency, row.amountEUR, accounts.find(account => account.id === row.accountId)?.name ?? ""].join(","))];
    const url = URL.createObjectURL(new Blob(["\uFEFF", lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = "finance-operations.csv"; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const [linking, setLinking] = useState(false);
  const beginEdit = (row: Finance.TransactionDTO) => { setLinking(false); setEditing(row); setAmount(String(row.amount)); setNote(row.note ?? ""); setActionError(""); };
  const saveEdit = async () => {
    if (!editing || !(Number(amount) > 0) || isDemo) return;
    try { await update.mutateAsync({ id: editing.id, input: { accountId: editing.accountId, amount: Number(amount), note } }); setEditing(null); reset(); }
    catch (error) { setActionError(error instanceof Error ? error.message : t("bo2.fin.opActionError")); }
  };
  const deleteRow = async (row: Finance.TransactionDTO) => {
    if (isDemo || !window.confirm(t("bo2.fin.opDeleteConfirm"))) return;
    try { await remove.mutateAsync(row.id); reset(); }
    catch (error) { setActionError(error instanceof Error ? error.message : t("bo2.fin.opActionError")); }
  };
  return <section className="bo2-fin-ops" aria-label={t("bo2.fin.opTitle")}>
    <div className="bo2-fin-ops-actions"><button type="button" onClick={exportCsv}>{t("bo2.fin.exportCsv")}</button><button type="button" className="is-primary" onClick={() => setTxOpen(true)} disabled={!can("finance.manage") || isDemo}>{t("bo2.fin.addOperation")}</button></div>
    <div className="bo2-fin-ops-filters">
      <div className="bo2-fin-ops-kinds" role="group" aria-label={t("bo2.fin.opType")}>{filters.map(value => <button type="button" key={value} aria-pressed={kind === value} onClick={() => setKind(value)}>{t(`bo2.fin.opFilter.${value}`)}</button>)}</div>
      <select aria-label={t("bo2.fin.opAccount")} value={accountId} onChange={event => { setAccountId(event.target.value); reset(); }}><option value="">{t("bo2.fin.opAllAccounts")}</option>{accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}</select>
      <input aria-label={t("bo2.fin.opFrom")} inputMode="numeric" placeholder="дд.мм.гггг" value={fromText} onChange={event => setFromText(event.target.value)} onBlur={() => { const value = parseDate(fromText); setFrom(value); setFromText(displayDate(value)); reset(); }} /><span aria-hidden="true">—</span>
      <input aria-label={t("bo2.fin.opTo")} inputMode="numeric" placeholder="дд.мм.гггг" value={toText} onChange={event => setToText(event.target.value)} onBlur={() => { const value = parseDate(toText); setTo(value); setToText(displayDate(value)); reset(); }} />
      <label className="bo2-fin-ops-voided"><input type="checkbox" checked={includeVoided} onChange={event => { setIncludeVoided(event.target.checked); reset(); }} />{t("bo2.fin.opShowDeleted")}</label>
      <strong className="bo2-fin-ops-net">{t("bo2.fin.total")}: <span className={net >= 0 ? "is-income" : "is-expense"}>{net >= 0 ? "+" : "−"}{money(Math.abs(net))} €</span></strong>
    </div>
    {query.isLoading ? <p className="bo2-fin-ops-state">{t("bo2.loading")}…</p> : query.isError ? <p className="bo2-fin-ops-state" role="alert">{t("bo2.fin.loadError")} <button type="button" onClick={() => void query.refetch()}>{t("bo2.retry")}</button></p> : <>
      <div className="bo2-fin-ops-table-wrap"><table className="bo2-fin-ops-table"><thead><tr><th>{t("bo2.fin.opDate")}</th><th>{t("bo2.fin.opType")}</th><th>{t("bo2.fin.opCategory")}</th><th>{t("bo2.fin.opRelation")}</th><th>{t("bo2.fin.opAmount")}</th><th>{t("bo2.fin.opEUR")}</th><th>{t("bo2.fin.opAccount")}</th><th colSpan={2}><span className="sr-only">{t("bo2.fin.opActions")}</span></th></tr></thead><tbody>{rows.map(row => <tr key={row.id} className={row.voidedAt ? "is-voided" : ""}><td title={row.effectiveAt?`Записано: ${row.createdAt}`:undefined}>{shortDay(Finance.transactionEffectiveAt(row))}{row.backdated&&<small>задним числом</small>}</td><td><span className={`bo2-fin-ops-badge is-${kindOf(row)}`}>{t(`bo2.fin.opKind.${kindOf(row)}`)}</span></td><td>{row.transferId ? t("bo2.fin.opKind.transfer") : row.categoryName ?? t(`bo2.fin.opCategory.${row.category}`)}</td><td><div>{isDemo ? (demo.relations as Record<string, string>)[row.id] ?? row.note ?? "—" : projectName(row.projectId) ?? row.note ?? "—"}</div><small>{isDemo ? (demo.details as Record<string, string>)[row.id] ?? "" : row.projectId && row.note ? row.note : row.replacesTransactionId ? t("bo2.fin.opCorrection") : ""}</small></td><td className={row.kind === "income" ? "is-income" : "is-expense"}>{row.transferId ? "" : row.kind === "income" ? "+" : "−"}{money(row.amount)} {row.currency}</td><td title={`1 ${row.currency} = ${row.fxRateToEUR} EUR`}>{money(row.amountEUR)} €</td><td>{accounts.find(account => account.id === row.accountId)?.name ?? "—"}</td><td><button type="button" disabled={!!row.voidedAt || !can("finance.manage") || (row.backdated&&!can("finance.transaction.backdate")) || isDemo} onClick={() => beginEdit(row)}>{t("bo2.fin.opEdit")}</button></td><td><button type="button" disabled={!!row.voidedAt || !can("finance.manage") || (row.backdated&&!can("finance.transaction.backdate")) || isDemo} onClick={() => void deleteRow(row)}>{t("bo2.fin.opDelete")}</button></td></tr>)}</tbody></table></div>
      {!rows.length && <p className="bo2-fin-ops-state">{t("bo2.fin.opEmpty")}</p>}
      <button className="bo2-fin-ops-more" type="button" disabled={shown >= filteredRows.length} onClick={() => setShown(value => value + 30)}>{t("bo2.fin.opShown")} {rows.length} {t("bo2.fin.opOf")} {kind === "all" ? total : filteredRows.length}{shown < filteredRows.length || isDemo ? ` · ${t("bo2.fin.opMore")}` : ""}</button>
    </>}
    {actionError && <p role="alert">{actionError}</p>}
    {editing && <div className="bo2-fin-ops-overlay" role="dialog" aria-modal="true" aria-label={t("bo2.fin.opEdit")}><div><h2>{t("bo2.fin.opEdit")}</h2>
      {linking ? <ProjectLink row={editing} projects={projects.data ?? []} pending={update.isPending}
        onSave={async input => { await update.mutateAsync({ id: editing.id, input }); reset(); }}
        onCancel={() => setEditing(null)} /> : <>
      {editing.canRelinkProject && <button type="button" disabled={update.isPending} onClick={() => setLinking(true)}>{t("bo2.fin.linkProject")}</button>}
      <label>{t("bo2.fin.opAmount")}<input type="number" min="0.01" step="0.01" value={amount} onChange={event => setAmount(event.target.value)} /></label><label>{t("bo2.fin.opComment")}<input value={note} onChange={event => setNote(event.target.value)} /></label><p>{t("bo2.fin.opEditHint")}</p><button type="button" disabled={update.isPending || !(Number(amount) > 0)} onClick={() => void saveEdit()}>{t("bo2.fin.opSave")}</button><button type="button" onClick={() => setEditing(null)}>{t("bo2.fin.opCancel")}</button></>}</div></div>}
    {!isDemo && <AddTransactionSheet open={txOpen} onClose={() => { setTxOpen(false); reset(); void qc.invalidateQueries({ queryKey: ["finance", "operations-v2"] }); }} accounts={accounts} projects={projects.data ?? []} currentUserId={user?.id ?? null} canManage={can("finance.manage")} canBackdate={can("finance.manage")&&can("finance.transaction.backdate")} />}
  </section>;
}
