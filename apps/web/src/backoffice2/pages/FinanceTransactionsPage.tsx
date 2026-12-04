import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { Finance } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useAccounts } from "../../features/finance/hooks.ts";
import { api } from "../../lib/api.ts";
import { isoFromLocal } from "../../lib/datetime.ts";
import "./documents.css";

export function FinanceTransactionsPage() {
  const { t, money, dateTime } = useI18n();
  const [accountId, setAccountId] = useState("");
  const [search, setSearch] = useState("");
  const [includeVoided, setIncludeVoided] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const validRange = !from || !to || from <= to;
  const accounts = useAccounts();
  const query = useInfiniteQuery({
    queryKey: ["bo2", "finance-transactions", accountId, search, includeVoided, from, to],
    enabled: validRange,
    initialPageParam: "",
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: "30", includeVoided: String(includeVoided) });
      if (accountId) params.set("accountId", accountId);
      if (search.trim()) params.set("q", search.trim());
      if (from) params.set("from", isoFromLocal(`${from}T00:00`));
      if (to) {
        const next = new Date(`${to}T00:00:00Z`);
        next.setUTCDate(next.getUTCDate() + 1);
        params.set("to", isoFromLocal(`${next.toISOString().slice(0, 10)}T00:00`));
      }
      if (pageParam) params.set("cursor", pageParam);
      return api.get<Finance.TransactionPageDTO>(`/api/backoffice/finance/transactions?${params}`);
    },
    getNextPageParam: page => page.nextCursor ?? undefined,
  });
  const pages = query.data?.pages ?? [];
  const rows = pages.flatMap(page => page.items);
  const accountNames = new Map((accounts.data ?? []).map(account => [account.id, account.name]));
  return <section className="bo2-documents"><h1>{t("bo2.operations")}</h1>
    <label>{t("bo2.search")} <input value={search} onChange={event => setSearch(event.target.value)} /></label>{" "}
    <label>{t("bo2.accounts")} <select value={accountId} onChange={event => setAccountId(event.target.value)}><option value="">{t("bo2.allAccounts")}</option>{(accounts.data ?? []).map(account => <option key={account.id} value={account.id}>{account.name} · {account.currency}</option>)}</select></label>{" "}
    <label>{t("bo2.dateFrom")} <input type="date" value={from} onChange={event => setFrom(event.target.value)} /></label>{" "}
    <label>{t("bo2.dateTo")} <input type="date" value={to} onChange={event => setTo(event.target.value)} /></label>{" "}
    <label><input type="checkbox" checked={includeVoided} onChange={event => setIncludeVoided(event.target.checked)} /> {t("bo2.showDeleted")} · {pages[0]?.deletedCount ?? 0}</label>
    {accounts.isError && <p>{t("bo2.requestFailed")} <button type="button" onClick={() => void accounts.refetch()}>{t("bo2.retry")}</button></p>}
    {!validRange ? <p>{t("bo2.invalidPeriod")}</p> : query.isLoading ? <p>{t("bo2.loading")}…</p> : query.isError && !pages.length ? <p>{t("bo2.requestFailed")} <button type="button" onClick={() => void query.refetch()}>{t("bo2.retry")}</button></p> : <><table><thead><tr><th>{t("bo2.date")}</th><th>{t("bo2.accounts")}</th><th>{t("bo2.category")}</th><th>{t("bo2.amount")}</th><th>{t("bo2.comment")}</th></tr></thead><tbody>{rows.map(row => <tr key={row.id}><td>{dateTime(row.createdAt)}</td><td>{accountNames.get(row.accountId) ?? "—"}</td><td>{row.categoryName ?? row.category}{row.voidedAt ? ` · ${t("bo2.deletedDoc")}` : ""}</td><td>{row.kind === "expense" ? "−" : "+"}{money(row.amount, row.currency)}</td><td>{row.note ?? "—"}</td></tr>)}</tbody></table>{!rows.length && <p>{t("bo2.noTransactions")}</p>}{query.isFetchNextPageError && <p>{t("bo2.requestFailed")}</p>}{query.hasNextPage && <button type="button" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{query.isFetchingNextPage ? t("bo2.loading") : t("bo2.loadMore")}</button>}</>}
  </section>;
}
