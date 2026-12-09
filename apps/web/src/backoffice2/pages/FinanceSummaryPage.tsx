import { useState } from "react";
import { Link } from "react-router-dom";
import { useI18n } from "../../app/i18n.tsx";
import { api } from "../../lib/api.ts";
import type { Finance } from "@sever/contracts";
import { useAccounts, useDebts, useFxRates } from "../../features/finance/hooks.ts";
import { useProfitSeries } from "../hooks/today.ts";
import "./finance-summary.css";

const periods = [
  { label: "bo2.fin.week", days: 7 },
  { label: "bo2.fin.month", days: 30 },
  { label: "bo2.fin.quarter", days: 90 },
] as const;

export function FinanceSummaryPage() {
  const { t, locale } = useI18n();
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [exportError, setExportError] = useState(false);
  const series = useProfitSeries(days, true);
  const accounts = useAccounts();
  const debts = useDebts();
  const rates = useFxRates();
  const data = series.data;
  const accountRows = accounts.data ?? [];
  const fx = new Map((rates.data ?? []).map(rate => [rate.currency, rate.rateToEUR]));
  const converted = accountRows.map(account => ({ account, rate: account.currency === "EUR" ? 1 : fx.get(account.currency) }));
  const missingFx = converted.filter(row => row.rate == null).map(row => row.account.currency);
  const accountTotal = missingFx.length ? null : converted.reduce((sum, row) => sum + row.account.balance * (row.rate ?? 0), 0);
  const clientDebt = (debts.data ?? []).reduce((sum, row) => sum + row.debtEUR, 0);
  const points = data?.points ?? [];
  const groupSize = Math.max(1, Math.ceil(points.length / 6));
  const groups = Array.from({ length: Math.ceil(points.length / groupSize) }, (_, index) => {
    const slice = points.slice(index * groupSize, (index + 1) * groupSize);
    return { start: slice[0]?.start ?? "", end: slice.at(-1)?.end ?? "", revenue: slice.reduce((sum, point) => sum + point.revenueEUR, 0), cost: slice.reduce((sum, point) => sum + point.revenueEUR - point.profitEUR, 0) };
  });
  const maxBar = Math.max(1, ...groups.flatMap(group => [group.revenue, group.cost]));
  const numberLocale = locale === "ru" ? "ru-RU" : locale === "sr" ? "sr-RS" : "en-US";
  const whole = (value: number) => new Intl.NumberFormat(numberLocale, { maximumFractionDigits: 0 }).format(value);
  const euro = (value: number) => `${whole(value)} €`;
  const shortDate = (iso: string) => iso ? new Intl.DateTimeFormat(numberLocale, { day: "numeric", month: "short", timeZone: "Europe/Belgrade" }).format(new Date(iso)).replace(".", "") : "";
  const label = (start: string, end: string) => {
    if (!start || !end) return "";
    const a = new Date(start), b = new Date(new Date(end).getTime() - 86_400_000);
    const startDay = new Intl.DateTimeFormat(numberLocale, { day: "numeric", timeZone: "Europe/Belgrade" }).format(a);
    return `${startDay}–${shortDate(b.toISOString())}`;
  };
  const range = data ? `${new Intl.DateTimeFormat(numberLocale, { day: "numeric", timeZone: "Europe/Belgrade" }).format(new Date(data.from))}–${shortDate(new Date(new Date(data.to).getTime() - 86_400_000).toISOString())} ${new Intl.DateTimeFormat(numberLocale, { year: "numeric", timeZone: "Europe/Belgrade" }).format(new Date(data.to))}` : "";
  const chartTitle = days === 30 && data ? `${t("bo2.fin.chart")}, ${new Intl.DateTimeFormat(numberLocale, { month: "long", timeZone: "Europe/Belgrade" }).format(new Date(data.to)).toLocaleLowerCase(numberLocale)} ${t("bo2.fin.byWeeks")}` : t("bo2.fin.chart");
  const exportCsv = async () => {
    try {
      setExportError(false);
      const transactions = await api.get<Finance.TransactionDTO[]>("/api/finance/transactions");
      const lines = ["date,kind,amount,currency,category,note", ...transactions.map(row => [row.createdAt, row.kind, row.amount, row.currency, row.category, JSON.stringify(row.note ?? "")].join(","))];
      const link = document.createElement("a");
      const url = URL.createObjectURL(new Blob(["\uFEFF", lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
      link.href = url; link.download = "finance.csv"; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setExportError(true); }
  };
  const loading = series.isLoading || accounts.isLoading || debts.isLoading || rates.isLoading;
  const failed = series.isError || accounts.isError || debts.isError || rates.isError;

  return <section className="bo2-fin-summary" aria-label={t("bo2.fin.summary")}>
    <div className="bo2-fin-actions"><button type="button" onClick={() => { void exportCsv(); }}>{t("bo2.fin.exportCsv")}</button><Link to="/backoffice-v2/finance?tab=operations">{t("bo2.fin.addOperation")}</Link></div>
    {exportError && <p className="bo2-fin-export-error" role="alert">{t("bo2.fin.exportError")}</p>}
    <div className="bo2-fin-period-row"><div className="bo2-fin-period" role="group" aria-label={t("bo2.fin.period")}>{periods.map(period => <button key={period.days} type="button" aria-pressed={days === period.days} onClick={() => setDays(period.days)}>{t(period.label)}</button>)}</div><span>{range}</span></div>
    {loading ? <p>{t("bo2.loading")}…</p> : failed ? <p role="alert">{t("bo2.fin.loadError")} <button type="button" onClick={() => { void series.refetch(); void accounts.refetch(); void debts.refetch(); void rates.refetch(); }}>{t("bo2.retry")}</button></p> : <>
      <div className="bo2-fin-kpis">
        <div><strong className="is-ok">{euro(data?.total.revenueEUR ?? 0)}</strong><span>{t("bo2.fin.income").toLocaleLowerCase(numberLocale)}</span></div>
        <div><strong className="is-risk">{euro(data?.total.costEUR ?? 0)}</strong><span>{t("bo2.fin.expenses").toLocaleLowerCase(numberLocale)}</span></div>
        <div><strong>{euro(data?.total.profitEUR ?? 0)}</strong><span>{t("bo2.fin.profit").toLocaleLowerCase(numberLocale)}</span></div>
        <Link to="/backoffice-v2/finance?tab=debts"><strong className="is-risk">{euro(clientDebt)}</strong><span>{t("bo2.fin.clientDebt").toLocaleLowerCase(numberLocale)}</span></Link>
        <Link to="/backoffice-v2/finance?tab=accounts"><strong>{accountTotal == null ? "—" : euro(accountTotal)}</strong><span>{t("bo2.fin.accountsTotal").toLocaleLowerCase(numberLocale)}</span></Link>
      </div>
      <div className="bo2-fin-panels">
        <div className="bo2-fin-panel"><div className="bo2-fin-panel-head"><h2>{chartTitle}</h2><span>{t("bo2.fin.eurRateNote").replace(/^./, value => value.toLocaleLowerCase(numberLocale))}</span></div>
          {groups.length ? <div className="bo2-fin-chart" role="img" aria-label={t("bo2.fin.chart")}>
            {groups.map(group => <div className="bo2-fin-chart-group" key={group.start} title={`${label(group.start, group.end)} · ${t("bo2.fin.income")} ${euro(group.revenue)} · ${t("bo2.fin.expenses")} ${euro(group.cost)}`}><div className="bo2-fin-bars"><i className="is-income" style={{ height: `${Math.max(2, group.revenue / maxBar * 100)}%` }} /><i className="is-expense" style={{ height: `${Math.max(2, group.cost / maxBar * 100)}%` }} /></div><span>{label(group.start, group.end)}</span></div>)}
          </div> : <p className="bo2-fin-empty">{t("bo2.fin.noActivity")}</p>}
          <div className="bo2-fin-legend"><span className="is-income">{t("bo2.fin.legendIncome")}</span><span className="is-expense">{t("bo2.fin.legendExpense")}</span></div>
        </div>
        <div className="bo2-fin-panel"><div className="bo2-fin-panel-head"><h2>{t("bo2.fin.accounts")}</h2></div>
          {converted.length ? <div className="bo2-fin-account-list">{converted.map(({ account, rate }) => <div key={account.id}><span>{account.name}</span><strong>{whole(account.balance)} {account.currency}{rate != null ? <small> ≈ {euro(account.balance * rate)}</small> : null}</strong></div>)}<div className="bo2-fin-account-total"><span>{t("bo2.fin.total")}</span><strong>{accountTotal == null ? "—" : euro(accountTotal)}</strong></div></div> : <p className="bo2-fin-empty">{t("bo2.fin.noAccounts")}</p>}
          {missingFx.length > 0 && <p className="bo2-fin-fx-note">{t("bo2.fin.missingFx")}: {[...new Set(missingFx)].join(", ")}</p>}
        </div>
      </div>
    </>}
  </section>;
}
