import { useI18n, LOCALE_OPTIONS } from "../../app/i18n.tsx";
import { useDateTimeSettings } from "../../features/settings/hooks.ts";
import "./documents.css";

export function SettingsSummaryPage() {
  const { t, locale } = useI18n();
  const query = useDateTimeSettings();
  if (query.isLoading) return <p>{t("bo2.loading")}…</p>;
  if (query.isError || !query.data) return <p>{t("bo2.requestFailed")} <button type="button" onClick={() => void query.refetch()}>{t("bo2.retry")}</button></p>;
  return <section className="bo2-documents"><h1>{t("bo2.settings")}</h1><table><tbody><tr><th>{t("bo2.language")}</th><td>{LOCALE_OPTIONS.find(option => option.value === locale)?.label}</td></tr><tr><th>{t("bo2.dateFormat")}</th><td>{query.data.dateFormat}</td></tr><tr><th>{t("bo2.timeFormat")}</th><td>{query.data.timeFormat}</td></tr></tbody></table></section>;
}
