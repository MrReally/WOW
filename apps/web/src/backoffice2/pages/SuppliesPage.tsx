import { useI18n } from "../../app/i18n.tsx";
import { useSupplyItems, useSupplyStock, useSupplyWarehouses } from "../../features/supplies/hooks.ts";
import "./documents.css";

export function SuppliesPage() {
  const { t } = useI18n();
  const stock = useSupplyStock();
  const items = useSupplyItems();
  const warehouses = useSupplyWarehouses();
  if (stock.isLoading || items.isLoading || warehouses.isLoading) return <p>{t("bo2.loading")}…</p>;
  if (stock.isError || items.isError || warehouses.isError) return <p>{t("bo2.requestFailed")} <button type="button" onClick={() => { void stock.refetch(); void items.refetch(); void warehouses.refetch(); }}>{t("bo2.retry")}</button></p>;
  const rows = stock.data ?? [];
  return <section className="bo2-documents"><h1>{t("bo2.supplies")}</h1><table><thead><tr><th>{t("bo2.item")}</th><th>{t("bo2.warehouseName")}</th><th>{t("bo2.quantity")}</th></tr></thead><tbody>{rows.map(row => { const item = items.data?.find(value => value.id === row.itemId); return <tr key={`${row.itemId}:${row.warehouseId}`}><td>{item?.name ?? "—"}</td><td>{warehouses.data?.find(value => value.id === row.warehouseId)?.name ?? "—"}</td><td>{row.currentQty} {item?.baseUnit ?? ""}</td></tr>; })}</tbody></table>{!rows.length && <p>{t("bo2.noStock")}</p>}</section>;
}
