import { useState } from "react";
import type { Transport } from "@sever/contracts";
import { Button, Field, Input, Select, Sheet } from "../../ui-kit/index.ts";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { useCreateVehicle, useUpdateVehicle, useVehicles } from "../transport/hooks.ts";

const emptyDraft = (): Transport.CreateVehicleInput => ({ plateNumber: "", model: "", requiredLicenseCategory: "B", fuelType: "diesel", consumptionLPer100Km: 8, depreciationEURPerKm: 0 });

export function FleetDirectoryPage() {
  const { t, locale } = useI18n();
  const { can } = useSession();
  const vehicles = useVehicles(true);
  const create = useCreateVehicle();
  const update = useUpdateVehicle();
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Transport.CreateVehicleInput>(emptyDraft);
  const selected = (vehicles.data ?? []).find(vehicle => vehicle.id === selectedId);
  const rows = (vehicles.data ?? []).filter(vehicle => vehicle.active && [vehicle.model, vehicle.plateNumber].some(value => value.toLowerCase().includes(query.trim().toLowerCase())));
  const canManage = can("finance.manage", "projects.manage");
  const openNew = () => { setSelectedId("new"); setDraft(emptyDraft()); };
  const openEdit = (vehicle: Transport.VehicleDTO) => { setSelectedId(vehicle.id); setDraft({ plateNumber: vehicle.plateNumber, model: vehicle.model, requiredLicenseCategory: vehicle.requiredLicenseCategory, fuelType: vehicle.fuelType, consumptionLPer100Km: vehicle.consumptionLPer100Km, depreciationEURPerKm: vehicle.depreciationEURPerKm }); };
  const save = () => {
    if (!draft.plateNumber.trim() || !draft.model.trim()) return;
    if (selected) update.mutate({ id: selected.id, input: draft }, { onSuccess: () => setSelectedId(null) });
    else create.mutate(draft, { onSuccess: () => setSelectedId(null) });
  };
  const set = <K extends keyof Transport.CreateVehicleInput>(key: K, value: Transport.CreateVehicleInput[K]) => setDraft(valueDraft => ({ ...valueDraft, [key]: value }));
  return <div className="venues-v2 venues-v2--fleet-directory">
    <div className="venues-v2__toolbar"><Input value={query} onChange={event => setQuery(event.target.value)} placeholder={t("bo2.dir.searchVehicles")} /><span>{rows.length} {rows.length >= 2 && rows.length <= 4 ? t("bo2.dir.recordsFew") : t("bo2.dir.records")}</span>{canManage && <Button onClick={openNew}>{t("bo2.dir.addVehicle")}</Button>}</div>
    {vehicles.isLoading ? <p>{t("bo2.loading")}</p> : <div className="venues-v2__table-wrap"><div className="venues-v2__table" role="table"><div className="venues-v2__row venues-v2__row--head" role="row"><span role="columnheader">{t("bo2.dir.name")}</span><span role="columnheader">{t("bo2.dir.fuel")}</span><span role="columnheader">{t("bo2.dir.type")}</span><span role="columnheader">{t("bo2.dir.stage")}</span><span role="columnheader">{t("bo2.dir.projects")}</span></div>{rows.map(vehicle => <div className="venues-v2__row" role="row" key={vehicle.id} onClick={() => canManage && openEdit(vehicle)}><span role="cell"><strong>{vehicle.model} · {vehicle.plateNumber}</strong></span><span role="cell">{t(`bo2.dir.fuel.${vehicle.fuelType}`)} · {vehicle.consumptionLPer100Km.toLocaleString(locale === "ru" ? "ru-RU" : locale === "sr" ? "sr-RS" : "en-US")} {t("bo2.dir.lPer100")}</span><span role="cell">{t("bo2.dir.license")} {vehicle.requiredLicenseCategory}</span><span role="cell">{vehicle.depreciationEURPerKm.toFixed(2).replace(".", ",")} €/км</span><span role="cell">—</span></div>)}</div></div>}
    <Sheet open={selectedId !== null} onClose={() => setSelectedId(null)} title={selected ? t("bo2.dir.editVehicle") : t("bo2.dir.addVehicle")}>
      <div className="stack"><div className="row"><Field label={t("bo2.dir.model")}><Input value={draft.model} onChange={event => set("model", event.target.value)} /></Field><Field label={t("bo2.dir.plate")}><Input value={draft.plateNumber} onChange={event => set("plateNumber", event.target.value)} /></Field></div><div className="row"><Field label={t("bo2.dir.license")}><Input value={draft.requiredLicenseCategory} onChange={event => set("requiredLicenseCategory", event.target.value.toUpperCase())} /></Field><Field label={t("bo2.dir.fuel")}><Select value={draft.fuelType} onChange={event => set("fuelType", event.target.value as Transport.FuelType)} options={(["diesel", "petrol", "hybrid", "electric"] as const).map(value => ({ value, label: t(`bo2.dir.fuel.${value}`) }))} /></Field></div><div className="row"><Field label={t("bo2.dir.consumption")}><Input type="number" min="0" step="0.1" value={draft.consumptionLPer100Km} onChange={event => set("consumptionLPer100Km", Number(event.target.value))} /></Field><Field label={t("bo2.dir.depreciation")}><Input type="number" min="0" step="0.01" value={draft.depreciationEURPerKm ?? 0} onChange={event => set("depreciationEURPerKm", Number(event.target.value))} /></Field></div><div className="row"><Button disabled={create.isPending || update.isPending || !draft.model.trim() || !draft.plateNumber.trim()} onClick={save}>{t("bo2.dir.save")}</Button>{selected && <Button variant="secondary" onClick={() => { update.mutate({ id: selected.id, input: { active: false } }, { onSuccess: () => setSelectedId(null) }); }}>{t("bo2.dir.toArchive")}</Button>}</div></div>
    </Sheet>
  </div>;
}
