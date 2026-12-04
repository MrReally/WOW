import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { Finance } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useAccounts } from "../../features/finance/hooks.ts";
import { api } from "../../lib/api.ts";
import "./documents.css";

export function FinanceTransactionsPage() {
  const { t, money, dateTime } = useI18n();
  const [accountId, setAccountId] = useState("");
  const [search, setSearch] = useState("");
  const [includeVoided, setIncludeVoided] = useState(false);
  const accounts = useAccounts();
  const query = useInfiniteQuery({
    queryKey: ["bo2", "finance-transactions", accountId, search, includeVoided],
    initialPageParam: "",
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: "30", includeVoided: String(includeVoided) });
      if (accountId) params.set("accountId", accountId);
      if (search.trim()) params.set("q", search.trim());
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
    <label><input type="checkbox" checked={includeVoided} onChange={event => setIncludeVoided(event.target.checked)} /> {t("bo2.showDeleted")} · {pages[0]?.deletedCount ?? 0}</label>
    {accounts.isError && <p>{t("bo2.requestFailed")} <button type="button" onClick={() => void accounts.refetch()}>{t("bo2.retry")}</button></p>}
    {query.isLoading ? <p>{t("bo2.loading")}…</p> : query.isError && !pages.length ? <p>{t("bo2.requestFailed")} <button type="button" onClick={() => void query.refetch()}>{t("bo2.retry")}</button></p> : <><table><thead><tr><th>{t("bo2.date")}</th><th>{t("bo2.accounts")}</th><th>{t("bo2.category")}</th><th>{t("bo2.amount")}</th><th>{t("bo2.comment")}</th></tr></thead><tbody>{rows.map(row => <tr key={row.id}><td>{dateTime(row.createdAt)}</td><td>{accountNames.get(row.accountId) ?? "—"}</td><td>{row.categoryName ?? row.category}{row.voidedAt ? ` · ${t("bo2.deletedDoc")}` : ""}</td><td>{row.kind === "expense" ? "−" : "+"}{money(row.amount, row.currency)}</td><td>{row.note ?? "—"}</td></tr>)}</tbody></table>{!rows.length && <p>{t("bo2.noTransactions")}</p>}{query.isFetchNextPageError && <p>{t("bo2.requestFailed")}</p>}{query.hasNextPage && <button type="button" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{query.isFetchingNextPage ? t("bo2.loading") : t("bo2.loadMore")}</button>}</>}
  </section>;
}
