import { useState } from "react";
import { Link } from "react-router-dom";
import { useI18n } from "../../app/i18n.tsx";
import { useAccounts, useDebts, useFxRates } from "../../features/finance/hooks.ts";
import { useProfitSeries } from "../hooks/today.ts";
import "./finance-summary.css";

const periods = [
  { label: "bo2.fin.week", days: 7 },
  { label: "bo2.fin.month", days: 30 },
  { label: "bo2.fin.quarter", days: 90 },
] as const;

export function FinanceSummaryPage() {
  const { t, eur, money } = useI18n();
  const [days, setDays] = useState<7 | 30 | 90>(30);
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
    return { start: slice[0]?.start ?? "", revenue: slice.reduce((sum, point) => sum + point.revenueEUR, 0), cost: slice.reduce((sum, point) => sum + point.revenueEUR - point.profitEUR, 0) };
  });
  const maxBar = Math.max(1, ...groups.flatMap(group => [group.revenue, group.cost]));
  const label = (iso: string) => iso ? new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", timeZone: "Europe/Belgrade" }).format(new Date(iso)) : "";
  const loading = series.isLoading || accounts.isLoading || debts.isLoading || rates.isLoading;
  const failed = series.isError || accounts.isError || debts.isError || rates.isError;

  return <section className="bo2-fin-summary" aria-label={t("bo2.fin.summary")}>
    <div className="bo2-fin-period" role="group" aria-label={t("bo2.fin.period")}>{periods.map(period => <button key={period.days} type="button" aria-pressed={days === period.days} onClick={() => setDays(period.days)}>{t(period.label)}</button>)}</div>
    {loading ? <p>{t("bo2.loading")}…</p> : failed ? <p role="alert">{t("bo2.fin.loadError")} <button type="button" onClick={() => { void series.refetch(); void accounts.refetch(); void debts.refetch(); void rates.refetch(); }}>{t("bo2.retry")}</button></p> : <>
      <div className="bo2-fin-kpis">
        <div><strong className="is-ok">{eur(data?.total.revenueEUR ?? 0)}</strong><span>{t("bo2.fin.income")}</span></div>
        <div><strong className="is-risk">{eur(data?.total.costEUR ?? 0)}</strong><span>{t("bo2.fin.expenses")}</span></div>
        <div><strong>{eur(data?.total.profitEUR ?? 0)}</strong><span>{t("bo2.fin.profit")}</span></div>
        <Link to="/backoffice-v2/finance?tab=debts"><strong className="is-risk">{eur(clientDebt)}</strong><span>{t("bo2.fin.clientDebt")}</span></Link>
        <Link to="/backoffice-v2/finance?tab=accounts"><strong>{accountTotal == null ? "—" : eur(accountTotal)}</strong><span>{t("bo2.fin.accountsTotal")}</span></Link>
      </div>
      <div className="bo2-fin-panels">
        <div className="bo2-fin-panel"><div className="bo2-fin-panel-head"><h2>{t("bo2.fin.chart")}</h2><span>{t("bo2.fin.eurRateNote")}</span></div>
          {groups.length ? <div className="bo2-fin-chart" role="img" aria-label={t("bo2.fin.chart")}>
            {groups.map(group => <div className="bo2-fin-chart-group" key={group.start} title={`${label(group.start)} · ${t("bo2.fin.income")} ${eur(group.revenue)} · ${t("bo2.fin.expenses")} ${eur(group.cost)}`}><div className="bo2-fin-bars"><i className="is-income" style={{ height: `${Math.max(2, group.revenue / maxBar * 100)}%` }} /><i className="is-expense" style={{ height: `${Math.max(2, group.cost / maxBar * 100)}%` }} /></div><span>{label(group.start)}</span></div>)}
          </div> : <p className="bo2-fin-empty">{t("bo2.fin.noActivity")}</p>}
          <div className="bo2-fin-legend"><span className="is-income">{t("bo2.fin.income")}</span><span className="is-expense">{t("bo2.fin.expenses")}</span></div>
        </div>
        <div className="bo2-fin-panel"><div className="bo2-fin-panel-head"><h2>{t("bo2.fin.accounts")}</h2></div>
          {converted.length ? <div className="bo2-fin-account-list">{converted.map(({ account, rate }) => <div key={account.id}><span>{account.name}</span><strong>{money(account.balance, account.currency)}{rate != null && account.currency !== "EUR" ? <small> ≈ {eur(account.balance * rate)}</small> : null}</strong></div>)}<div className="bo2-fin-account-total"><span>{t("bo2.total")}</span><strong>{accountTotal == null ? "—" : eur(accountTotal)}</strong></div></div> : <p className="bo2-fin-empty">{t("bo2.fin.noAccounts")}</p>}
          {missingFx.length > 0 && <p className="bo2-fin-fx-note">{t("bo2.fin.missingFx")}: {[...new Set(missingFx)].join(", ")}</p>}
        </div>
      </div>
    </>}
  </section>;
}
