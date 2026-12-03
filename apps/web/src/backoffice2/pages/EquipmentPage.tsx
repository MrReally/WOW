import { useI18n } from "../../app/i18n.tsx";
import { useModels, useUnits } from "../../features/warehouse/hooks.ts";
import "./documents.css";

export function EquipmentPage() {
  const { t, unitStatusLabel } = useI18n();
  const units = useUnits();
  const models = useModels();
  if (units.isLoading || models.isLoading) return <p>{t("bo2.loading")}…</p>;
  if (units.isError || models.isError) return <p>{t("bo2.requestFailed")} <button type="button" onClick={() => { void units.refetch(); void models.refetch(); }}>{t("bo2.retry")}</button></p>;
  const rows = units.data ?? [];
  return <section className="bo2-documents"><h1>{t("bo2.equipment")}</h1><table><thead><tr><th>{t("bo2.item")}</th><th>{t("bo2.assetTag")}</th><th>{t("bo2.serial")}</th><th>{t("bo2.status")}</th></tr></thead><tbody>{rows.map(unit => <tr key={unit.id}><td>{models.data?.find(model => model.id === unit.modelId)?.name ?? "—"}</td><td>{unit.assetTag}</td><td>{unit.serial ?? "—"}</td><td>{unitStatusLabel[unit.status]}</td></tr>)}</tbody></table>{!rows.length && <p>{t("bo2.noEquipment")}</p>}</section>;
}
