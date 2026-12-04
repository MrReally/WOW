import type { Operations } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useModels, useUnits } from "../../features/warehouse/hooks.ts";
import "./documents.css";

export function DocumentLines({ document }: { document: Operations.OperationDocumentDTO }) {
  const { t } = useI18n();
  const units = useUnits({ includeArchived: true });
  const models = useModels(true);
  if (units.isLoading || models.isLoading) return <p>{t("bo2.loading")}…</p>;
  if (units.isError || models.isError) return <p>{t("bo2.requestFailed")}</p>;
  const payload = document.payload;
  const unitIds = payload.kind === "issue" ? payload.unitIds : payload.kind === "return" ? payload.expectedUnitIds : payload.kind === "transfer" ? [payload.unitId] : payload.lines.map(line => line.unitId);
  const quantityLines = payload.kind === "issue" || payload.kind === "return" ? (payload.quantityLines ?? []).map(line => ({ modelId: line.modelId, key: line.warehouseId ?? "", plan: line.qty, fact: null as number | null })) : payload.kind === "inventory" ? (payload.quantityLines ?? []).map(line => ({ modelId: line.modelId, key: line.zoneId ?? "", plan: line.expectedQty, fact: line.actualQty as number | null })) : [];
  const modelName = (id: string) => models.data?.find(model => model.id === id)?.name ?? "—";
  return <><h2>{t("bo2.lines")}</h2><table><thead><tr><th>{t("bo2.item")}</th><th>{t("bo2.serial")}</th><th>{t("bo2.plan")}</th><th>{t("bo2.fact")}</th></tr></thead><tbody>{unitIds.map(id => { const unit = units.data?.find(value => value.id === id); return <tr key={id}><td>{unit ? modelName(unit.modelId) : "—"}</td><td>{unit?.serial ?? unit?.assetTag ?? "—"}</td><td>1</td><td>{payload.kind === "return" ? (payload.returnedUnitIds.includes(id) ? "1" : "0") : "—"}</td></tr>; })}{quantityLines.map((line, index) => <tr key={`${line.modelId}:${line.key}:${index}`}><td>{modelName(line.modelId)}</td><td>—</td><td>{line.plan}</td><td>{line.fact ?? "—"}</td></tr>)}</tbody></table>{unitIds.length === 0 && quantityLines.length === 0 && <p>{t("bo2.nothingFound")}</p>}</>;
}
