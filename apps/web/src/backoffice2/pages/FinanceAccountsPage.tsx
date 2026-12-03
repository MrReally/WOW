import { useI18n } from "../../app/i18n.tsx";
import { useAccounts } from "../../features/finance/hooks.ts";
import "./documents.css";

export function FinanceAccountsPage() {
  const { t, money } = useI18n();
  const query = useAccounts();
  if (query.isLoading) return <p>{t("bo2.loading")}…</p>;
  if (query.isError) return <p>{t("bo2.requestFailed")} <button type="button" onClick={() => void query.refetch()}>{t("bo2.retry")}</button></p>;
  const accounts = query.data ?? [];
  return <section className="bo2-documents"><h1>{t("bo2.accounts")}</h1><table><thead><tr><th>{t("bo2.accounts")}</th><th>{t("bo2.balance")}</th></tr></thead><tbody>{accounts.map(account => <tr key={account.id}><td>{account.name}</td><td>{money(account.balance, account.currency)}</td></tr>)}</tbody></table>{accounts.length === 0 && <p>{t("bo2.noAccounts")}</p>}</section>;
}
