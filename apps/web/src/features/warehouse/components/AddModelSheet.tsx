import { useEffect, useState } from "react";
import type { Equipment } from "@sever/contracts";
import { Sheet, Field, Input, Select, Button } from "../../../ui-kit/index.ts";
import { extensionAssetTagPrefix, extensionConnectorDefault, formatCableModel, formatExtensionModel } from "../cables.ts";
import { useCableSettings, useCategories, useCreateModel, useCreateType, useCreateUnit, useModelStockAtWarehouse, useSetModelStock, useWarehouses } from "../hooks.ts";
import { equipmentModelMatches } from "../../../lib/search.ts";

interface Props {
  open: boolean;
  onClose: () => void;
  types: Equipment.EquipmentTypeDTO[];
  models: Equipment.EquipmentModelDTO[];
  units?: Equipment.EquipmentUnitDTO[];
  zones?: Equipment.StorageZoneDTO[];
  fixedModel?: Equipment.EquipmentModelDTO;
  selectedWarehouseId?: string;
}

export function AddModelSheet({ open, onClose, types, models, units = [], zones = [], fixedModel, selectedWarehouseId }: Props) {
  const createType = useCreateType();
  const createModel = useCreateModel();
  const createUnit = useCreateUnit();
  const setModelStock = useSetModelStock();
  const warehouses = useWarehouses();
  const cableSettings = useCableSettings(open);
  const categories=useCategories();

  const [tab, setTab] = useState<"type" | "model" | "unit">(fixedModel ? "unit" : "model");

  // type form
  const [typeName, setTypeName] = useState("");
  const [trackingMode, setTrackingMode] = useState<Equipment.TrackingMode>("serial");
  const [typeReservationMode, setTypeReservationMode] = useState<Equipment.ReservationAssignmentMode | "">("");

  // model form
  const [typeId, setTypeId] = useState(types[0]?.id ?? "");
  const [categoryId,setCategoryId]=useState("");
  const [modelName, setModelName] = useState("");
  const [modelSubtype, setModelSubtype] = useState("");
  const [unitCost, setUnitCost] = useState("0");
  const [dailyPrice, setDailyPrice] = useState("0");
  const [cableType, setCableType] = useState("");
  const [lengthM, setLengthM] = useState("");
  const [sideAQty, setSideAQty] = useState("1");
  const [sideAConnector, setSideAConnector] = useState("");
  const [sideBQty, setSideBQty] = useState("1");
  const [sideBConnector, setSideBConnector] = useState("");
  const [serialExtension, setSerialExtension] = useState(false);
  const [autoExtensionName, setAutoExtensionName] = useState(false);
  const [autoAssetTagPrefix, setAutoAssetTagPrefix] = useState(false);
  const [prefillExtensionConnectors, setPrefillExtensionConnectors] = useState(false);
  const [modelReservationMode, setModelReservationMode] = useState<Equipment.ReservationAssignmentMode | "">("");
  const [initialUnitCount, setInitialUnitCount] = useState("0");
  const [assetTagPrefix, setAssetTagPrefix] = useState("");

  // unit form
  const [modelId, setModelId] = useState("");
  const [modelSearch, setModelSearch] = useState("");
  const [assetTag, setAssetTag] = useState("");
  const [prefixCounts, setPrefixCounts] = useState<Record<string, string>>({});
  const [customPrefix, setCustomPrefix] = useState("");
  const [rangeStart, setRangeStart] = useState("");
  const [rangeEnd, setRangeEnd] = useState("");
  const [creatingUnits, setCreatingUnits] = useState(false);
  const [unitError, setUnitError] = useState("");
  const [createdTags, setCreatedTags] = useState<string[]>([]);
  const [copyStatus, setCopyStatus] = useState("");
  const [savedStock, setSavedStock] = useState<number | null>(null);
  const [warehouseId, setWarehouseId] = useState(selectedWarehouseId ?? "");
  const [stockQty, setStockQty] = useState("");

  // Unit creation should require an explicit model pick; otherwise it is too
  // easy to create an item under the first model by accident.
  const effTypeId = typeId || types[0]?.id || "";
  const effModelId = fixedModel?.id ?? modelId;
  const selectedType = types.find((t) => t.id === effTypeId);
  const parsedInitialUnitCount = Number(initialUnitCount);
  const initialUnitCountValid = initialUnitCount.trim() !== "" && Number.isInteger(parsedInitialUnitCount) && parsedInitialUnitCount >= 0 && parsedInitialUnitCount <= 999;
  const normalizedInitialUnitCount = initialUnitCountValid ? parsedInitialUnitCount : 0;
  const normalizedAssetTagPrefix = assetTagPrefix.trim().replace(/-+$/, "");
  const hasExtensionAttrs = selectedType?.trackingMode === "cable" || (selectedType?.trackingMode === "serial" && serialExtension);
  const connectorOptions = cableSettings.data?.connectors ?? [];
  const typeNameById = new Map(types.map((t) => [t.id, t.name]));
  const duplicateModelNames = new Set(
    models
      .map((m) => m.name.trim().toLowerCase())
      .filter((name, _idx, names) => names.indexOf(name) !== names.lastIndexOf(name))
  );
  const modelLabel = (m: Equipment.EquipmentModelDTO) => {
    const base = duplicateModelNames.has(m.name.trim().toLowerCase())
      ? `${m.name} · ${typeNameById.get(m.typeId) ?? "Тип"}`
      : m.name;
    const mode = m.trackingMode === "cable" ? " · кабель" : m.trackingMode === "quantity" ? " · количество" : "";
    return `${base}${mode}`;
  };
  const selectedModel = fixedModel ?? models.find((m) => m.id === effModelId);
  const modelTags = units.filter((unit) => unit.modelId === effModelId).map((unit) => unit.assetTag);
  const existingTags = new Set(units.map((unit) => unit.assetTag));
  const prefixGroups = new Map<string, { max: number; width: number }>();
  for (const tag of modelTags) {
    const match = /^(.*?)(\d+)$/.exec(tag);
    if (!match || !match[1] || !match[2]) continue;
    const current = prefixGroups.get(match[1]);
    prefixGroups.set(match[1], { max: Math.max(current?.max ?? 0, Number(match[2])), width: Math.max(current?.width ?? 0, match[2].length) });
  }
  const formatTag = (prefix: string, number: number, width: number) => `${prefix}${String(number).padStart(width, "0")}`;
  const createTags = async (tags: string[]) => {
    if (!effModelId || (fixedModel && !effWarehouseId) || creatingUnits || tags.length === 0) return;
    setUnitError("");
    setCreatedTags([]);
    setCopyStatus("");
    setCreatingUnits(true);
    const saved: string[] = [];
    try {
      for (const tag of tags) {
        const unit = await createUnit.mutateAsync({ modelId: effModelId, assetTag: tag, ...(fixedModel ? { warehouseId: effWarehouseId } : {}) });
        saved.push(unit.assetTag);
      }
      setAssetTag("");
      setPrefixCounts({});
      setCustomPrefix("");
      setRangeStart("");
      setRangeEnd("");
    } catch {
      setUnitError("Не все единицы созданы. Проверьте список и повторите оставшиеся номера.");
    } finally {
      setCreatedTags(saved);
      setCreatingUnits(false);
    }
  };
  const matchingModels = modelSearch.trim()
    ? models.filter((model) => equipmentModelMatches(model, modelSearch, { models, types, units, zones }))
    : models;
  const serialModels = models.filter((m) => m.trackingMode === "serial");
  const countedModels = models.filter((m) => m.trackingMode === "quantity" || m.trackingMode === "cable");
  const warehouseList = warehouses.data ?? [];
  const effWarehouseId = warehouseId || warehouseList.find((w) => w.isDefault)?.id || warehouseList[0]?.id || "";
  const scopedStock = useModelStockAtWarehouse(effModelId, effWarehouseId, selectedModel?.trackingMode === "quantity" || selectedModel?.trackingMode === "cable");
  const stockAmount = Number(stockQty);
  const unavailable = scopedStock.data ? Math.max(0, scopedStock.data.total - scopedStock.data.inStock) : 0;
  const stockValid = /^\d+$/.test(stockQty.trim()) && Number.isSafeInteger(stockAmount) && stockAmount >= unavailable;

  useEffect(() => {
    if ((selectedModel?.trackingMode === "quantity" || selectedModel?.trackingMode === "cable") && scopedStock.data) {
      setStockQty(String(scopedStock.data.total));
    }
  }, [scopedStock.data, selectedModel?.trackingMode]);

  const cableAttrs: Equipment.CableAttrs = {
    cableType: cableType.trim(),
    lengthM: Number(lengthM) || 0,
    sideAConnector: sideAConnector.trim(),
    sideAQty: Math.max(1, Math.trunc(Number(sideAQty) || 1)),
    sideBConnector: sideBConnector.trim(),
    sideBQty: Math.max(1, Math.trunc(Number(sideBQty) || 1)),
    connectors: null,
  };
  const cablePreview = formatCableModel(
    {
      id: "preview",
      typeId: effTypeId,
      trackingMode: "cable",
      name: modelName.trim(),
      manufacturer: null,
      imageUrl: null,
      unitCostEUR: 0,
      dailyPriceEUR: 0,
      attrs: cableAttrs,
      requiredComponentModelIds: [],
      createdAt: "",
    },
    cableSettings.data?.nameFormat
  );
  const extensionPreview = formatExtensionModel(
    { id: "preview", typeId: effTypeId, trackingMode: "serial", name: "Удлинитель", manufacturer: null, imageUrl: null, unitCostEUR: 0, dailyPriceEUR: 0, attrs: cableAttrs, requiredComponentModelIds: [], createdAt: "" },
    cableSettings.data?.extensionNameFormat
  );
  const isSerialExtension = selectedType?.trackingMode === "serial" && serialExtension;
  const usesAutoName = (selectedType?.trackingMode === "cable" && !modelName.trim()) || (isSerialExtension && autoExtensionName);
  const autoName = selectedType?.trackingMode === "cable" ? cablePreview : extensionPreview;
  const shortExtensionName = extensionAssetTagPrefix(modelName, cableAttrs.lengthM, cableAttrs.sideBQty);

  useEffect(() => {
    if (!isSerialExtension || !autoExtensionName || !cableSettings.data) return;
    setModelName((current) => current === extensionPreview ? current : extensionPreview);
  }, [isSerialExtension, autoExtensionName, cableSettings.data, extensionPreview]);

  useEffect(() => {
    if (!isSerialExtension || !autoAssetTagPrefix) return;
    setAssetTagPrefix((current) => current === shortExtensionName ? current : shortExtensionName);
  }, [isSerialExtension, autoAssetTagPrefix, shortExtensionName]);

  useEffect(() => {
    if (!isSerialExtension || !prefillExtensionConnectors || !cableSettings.data) return;
    setSideAConnector((current) => current || extensionConnectorDefault(cableSettings.data!.connectors, "A"));
    setSideBConnector((current) => current || extensionConnectorDefault(cableSettings.data!.connectors, "B"));
    setPrefillExtensionConnectors(false);
  }, [isSerialExtension, prefillExtensionConnectors, cableSettings.data]);

  const toggleSerialExtension = (checked: boolean) => {
    setSerialExtension(checked);
    setPrefillExtensionConnectors(checked);
    if (checked) {
      setCableType("Power");
      setAutoExtensionName(true);
      setAutoAssetTagPrefix(true);
    } else {
      if (autoExtensionName) setModelName("");
      if (autoAssetTagPrefix) setAssetTagPrefix("");
      setAutoExtensionName(false);
      setAutoAssetTagPrefix(false);
    }
  };

  const pickModelBySearch = (value: string) => {
    setModelSearch(value);
    const query = value.trim().toLowerCase();
    const exactByLabel = models.find((m) => modelLabel(m).toLowerCase() === query);
    const exactByName = models.filter((m) => m.name.trim().toLowerCase() === query);
    const nextModel = exactByLabel ?? (exactByName.length === 1 ? exactByName[0] : null);
    setModelId(nextModel?.id ?? "");
    setAssetTag("");
    setPrefixCounts({});
    setUnitError("");
    setStockQty("");
  };

  return (
    <Sheet open={open} onClose={onClose} title={fixedModel ? fixedModel.trackingMode === "serial" ? "Добавить единицу" : "Сверить остаток" : "Добавить"}>
      {!fixedModel && <div className="row" style={{ marginBottom: "var(--space-4)" }}>
        <Button variant={tab === "type" ? "primary" : "secondary"} onClick={() => setTab("type")}>
          Тип
        </Button>
        <Button variant={tab === "model" ? "primary" : "secondary"} onClick={() => setTab("model")}>
          Модель
        </Button>
        <Button variant={tab === "unit" ? "primary" : "secondary"} onClick={() => setTab("unit")}>
          Единица
        </Button>
      </div>}

      {tab === "type" && (
        <>
          <Field label="Название типа">
            <Input value={typeName} onChange={(e) => setTypeName(e.target.value)} placeholder="Световые приборы" />
          </Field>
          <Field label="Учёт">
            <Select
              value={trackingMode}
              onChange={(e) => setTrackingMode(e.target.value as Equipment.TrackingMode)}
              options={[
                { value: "serial", label: "По серийным единицам" },
                { value: "quantity", label: "Количество" },
                { value: "cable", label: "Кабели" },
              ]}
            />
          </Field>
          <Field label="Распределение в аренду">
            <Select value={typeReservationMode} onChange={(e) => setTypeReservationMode(e.target.value as Equipment.ReservationAssignmentMode | "")} options={[{ value: "", label: "Выбирать в каждой модели" }, { value: "planning", label: "Распределять заранее в Planning" }, { value: "operations", label: "Отмечать по факту в Operations" }]} />
          </Field>
          <Button
            block
            disabled={!typeName || createType.isPending}
            onClick={() => createType.mutate({ name: typeName, trackingMode, reservationAssignmentMode: typeReservationMode || null }, { onSuccess: () => { setTypeName(""); } })}
          >
            Создать тип
          </Button>
        </>
      )}

      {tab === "model" && (
        <>
          <Field label="Тип">
            <Select value={effTypeId} onChange={(e) => { setTypeId(e.target.value); if (types.find((type) => type.id === e.target.value)?.trackingMode !== "serial" && serialExtension) toggleSerialExtension(false); }} options={types.map((t) => ({ value: t.id, label: t.name }))} />
          </Field>
          <Field label="Категория"><Select value={categoryId} onChange={e=>setCategoryId(e.target.value)} options={[{value:"",label:"Без категории"},...(categories.data??[]).map(category=>({value:category.id,label:category.name}))]}/></Field>
          <Field label="Название модели">
            <Input value={modelName} onChange={(e) => { setModelName(e.target.value); if (isSerialExtension) setAutoExtensionName(false); }} placeholder={selectedType?.trackingMode === "cable" ? cablePreview : "Robe MegaPointe"} />
          </Field>
          <Field label="Подтип прибора"><Input value={modelSubtype} onChange={(e) => setModelSubtype(e.target.value)} placeholder="Например: цифровой микшер" /></Field>
          {isSerialExtension && !autoExtensionName && <Button variant="secondary" onClick={() => setAutoExtensionName(true)}>Подставить имя по шаблону</Button>}
          {selectedType?.trackingMode === "cable" && <p className="card__subtitle">Оставьте пустым для имени по сохранённому шаблону.</p>}
          {usesAutoName && cableSettings.isError && <p className="card__subtitle">Не удалось загрузить шаблон имени. Повторите загрузку настроек.</p>}
          {selectedType?.trackingMode === "serial" && (
            <label className="chip chip--neutral" style={{ marginBottom: 10 }}>
              <input className="toggle-switch" type="checkbox" checked={serialExtension} onChange={(e) => toggleSerialExtension(e.target.checked)} />
              Это удлинитель: хранить длину и розетки
            </label>
          )}
          {hasExtensionAttrs && (
            <>
              <div className="row">
                <Field label="Тип кабеля">
                  <Input value={cableType} onChange={(e) => setCableType(e.target.value)} placeholder="Audio / Power / DMX" />
                </Field>
                <Field label="Длина, м">
                  <Input type="number" value={lengthM} onChange={(e) => setLengthM(e.target.value)} placeholder="5" />
                </Field>
              </div>
              <div className="row">
                <Field label="Сторона A">
                  <Input value={sideAConnector} onChange={(e) => setSideAConnector(e.target.value)} list="warehouse-cable-connectors" placeholder="Jack 6.3 TRS" />
                </Field>
                <Field label="Кол-во">
                  <Input type="number" value={sideAQty} onChange={(e) => setSideAQty(e.target.value)} />
                </Field>
              </div>
              <div className="row">
                <Field label="Сторона B">
                  <Input value={sideBConnector} onChange={(e) => setSideBConnector(e.target.value)} list="warehouse-cable-connectors" placeholder="Jack 3.5 TRS" />
                </Field>
                <Field label="Кол-во">
                  <Input type="number" value={sideBQty} onChange={(e) => setSideBQty(e.target.value)} />
                </Field>
              </div>
              <datalist id="warehouse-cable-connectors">
                {connectorOptions.map((connector) => <option key={connector} value={connector} />)}
              </datalist>
              <p className="card__subtitle">{cablePreview}</p>
              {selectedType?.trackingMode === "serial" && <p className="card__subtitle">Автоимя: {extensionPreview}</p>}
            </>
          )}
          <Field label="Распределение в аренду">
            <Select
              value={selectedType?.reservationAssignmentMode ?? modelReservationMode}
              disabled={!!selectedType?.reservationAssignmentMode}
              onChange={(e) => setModelReservationMode(e.target.value as Equipment.ReservationAssignmentMode | "")}
              options={[{ value: "", label: "Planning (по умолчанию)" }, { value: "planning", label: "Распределять заранее в Planning" }, { value: "operations", label: "Отмечать по факту в Operations" }]}
            />
            {selectedType?.reservationAssignmentMode && <p className="card__subtitle">Наследуется от типа</p>}
          </Field>
          <div className="row">
            <Field label="Стоимость, €">
              <Input type="number" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} />
            </Field>
            <Field label="Цена/день, €">
              <Input type="number" value={dailyPrice} onChange={(e) => setDailyPrice(e.target.value)} />
            </Field>
          </div>
          {selectedType?.trackingMode === "serial" && (
            <>
              <div className="row">
                <Field label="Сразу добавить единиц">
                  <Input type="number" min="0" max="999" value={initialUnitCount} onChange={(e) => setInitialUnitCount(e.target.value)} />
                </Field>
                <Field label="Короткая маркировка">
                  <Input value={assetTagPrefix} onChange={(e) => { setAssetTagPrefix(e.target.value); if (isSerialExtension) setAutoAssetTagPrefix(false); }} placeholder="MP" disabled={normalizedInitialUnitCount === 0} />
                </Field>
              </div>
              {normalizedInitialUnitCount > 0 && normalizedAssetTagPrefix && (
                <p className="card__subtitle">
                  Будут созданы: {normalizedAssetTagPrefix}-001{normalizedInitialUnitCount > 1 ? ` … ${normalizedAssetTagPrefix}-${String(normalizedInitialUnitCount).padStart(3, "0")}` : ""}
                </p>
              )}
            </>
          )}
          <Button
            block
            disabled={(!modelName.trim() && selectedType?.trackingMode !== "cable") || (usesAutoName && (!cableSettings.data || !autoName.trim())) || !effTypeId || createModel.isPending || (selectedType?.trackingMode === "serial" && (!initialUnitCountValid || (normalizedInitialUnitCount > 0 && !normalizedAssetTagPrefix)))}
            onClick={() =>
              createModel.mutate(
                {
                  typeId: effTypeId,
                  categoryId: categoryId || null,
                  name: isSerialExtension && autoExtensionName ? extensionPreview : modelName.trim() || (selectedType?.trackingMode === "cable" ? cablePreview : ""),
                  subtype: modelSubtype.trim() || null,
                  unitCostEUR: Number(unitCost),
                  dailyPriceEUR: Number(dailyPrice),
                  attrs: hasExtensionAttrs ? cableAttrs : undefined,
                  reservationAssignmentMode: selectedType?.reservationAssignmentMode ? null : modelReservationMode || null,
                  initialUnits: selectedType?.trackingMode === "serial" && normalizedInitialUnitCount > 0
                    ? { count: normalizedInitialUnitCount, assetTagPrefix: normalizedAssetTagPrefix }
                    : undefined,
                },
                { onSuccess: () => { setModelName(""); setModelSubtype(""); setCableType(""); setLengthM(""); setSideAConnector(""); setSideBConnector(""); setSideAQty("1"); setSideBQty("1"); setSerialExtension(false); setAutoExtensionName(false); setAutoAssetTagPrefix(false); setPrefillExtensionConnectors(false); setInitialUnitCount("0"); setAssetTagPrefix(""); } }
              )
            }
          >
            Создать модель
          </Button>
        </>
      )}

      {tab === "unit" && (
        <>
          {createdTags.length > 0 && <div className="card card--flat">
            <p role="status" className="card__title">{createdTags.length === 1 ? createdTags[0] + " создан" : "Создано единиц: " + createdTags.length}</p>
            <Field label="Созданные номера"><Input readOnly value={createdTags.join(", ")} onFocus={(event) => event.target.select()} /></Field>
            <Button variant="secondary" onClick={() => {
              if (!navigator.clipboard?.writeText) { setCopyStatus("Выделите и скопируйте номера вручную"); return; }
              void navigator.clipboard.writeText(createdTags.join("\n"))
                .then(() => setCopyStatus("Скопировано"), () => setCopyStatus("Выделите и скопируйте номера вручную"));
            }}>Копировать {createdTags.length === 1 ? "номер" : "номера"}</Button>
            {copyStatus && <p role="status" className="card__subtitle">{copyStatus}</p>}
          </div>}
          {fixedModel ? <Field label="Модель"><Input value={modelLabel(fixedModel)} readOnly /></Field> : <Field label="Модель">
            <Input
              value={modelSearch}
              onChange={(e) => pickModelBySearch(e.target.value)}
              onBlur={() => {
                if (selectedModel) setModelSearch(modelLabel(selectedModel));
              }}
              list="warehouse-unit-models"
              placeholder="Модель, производитель, тип, номер, серийник, зона, разъём"
              autoComplete="off"
            />
            <datalist id="warehouse-unit-models">
              {matchingModels.map((m) => (
                <option key={m.id} value={modelLabel(m)} />
              ))}
            </datalist>
          </Field>}
          {selectedModel?.trackingMode === "quantity" || selectedModel?.trackingMode === "cable" ? (
            <>
              <Field label="Склад">
                <Select
                  value={effWarehouseId}
                  disabled={setModelStock.isPending}
                  onChange={(e) => { setWarehouseId(e.target.value); setSavedStock(null); setUnitError(""); setStockQty(""); }}
                  options={warehouseList.map((w) => ({ value: w.id, label: w.isDefault ? `${w.name} ★` : w.name }))}
                />
              </Field>
              <Field label="Общее количество">
                <Input type="number" min={unavailable} step={1} value={stockQty} disabled={setModelStock.isPending || !scopedStock.data} onChange={(e) => { setStockQty(e.target.value); setSavedStock(null); setUnitError(""); }} placeholder="40" />
              </Field>
              <p className="card__subtitle">
                {selectedModel.trackingMode === "cable" ? "Кабели" : "Количественные позиции"} хранятся количеством по модели, без инвентарных номеров.
              </p>
              {scopedStock.data && <p className="card__subtitle">По учёту: {scopedStock.data.total} всего, {scopedStock.data.inStock} доступно. В общее количество входят выданные и недоступные единицы.</p>}
              {stockQty !== "" && !stockValid && <p role="alert" className="card__subtitle">Введите целое число не меньше {unavailable}.</p>}
              {scopedStock.isError && <p role="alert" className="card__subtitle">Не удалось загрузить остаток по складу.</p>}
              {unitError && <p role="alert" className="card__subtitle">{unitError}</p>}
              {savedStock !== null && <p role="status" className="card__subtitle">Остаток сохранён: {savedStock} шт.</p>}
              <Button
                block
                disabled={!effModelId || !effWarehouseId || !scopedStock.data || scopedStock.isFetching || !stockValid || setModelStock.isPending || stockAmount === scopedStock.data.total}
                onClick={() => {
                  setUnitError("");
                  setModelStock.mutate({ modelId: effModelId, total: stockAmount, warehouseId: effWarehouseId, zoneId: scopedStock.data?.zoneId }, {
                    onSuccess: (stock) => setSavedStock(stock.total),
                    onError: () => setUnitError("Не удалось сохранить остаток. Проверьте данные и повторите."),
                  });
                }}
              >
                Сохранить количество
              </Button>
            </>
          ) : (
            <>
              {fixedModel && <Field label="Склад">
                <Select value={effWarehouseId} disabled={creatingUnits} onChange={(event) => setWarehouseId(event.target.value)}
                  options={warehouseList.map((w) => ({ value: w.id, label: w.isDefault ? w.name + " ★" : w.name }))} />
              </Field>}
              {serialModels.length === 0 && countedModels.length > 0 && (
                <p className="card__subtitle">Для количественных позиций и кабелей используйте остаток, серийные единицы не нужны.</p>
              )}
              <Field label="Инвентарный номер">
                <Input value={assetTag} onChange={(e) => setAssetTag(e.target.value)} placeholder="MP-001" />
              </Field>
              <Button
                block
                disabled={!assetTag.trim() || !effModelId || (fixedModel && !effWarehouseId) || creatingUnits || createUnit.isPending}
                onClick={() => void createTags([assetTag.trim()])}
              >
                Создать единицу
              </Button>
              {effModelId && prefixGroups.size > 0 && (
                <div style={{ marginTop: "var(--space-4)" }}>
                  <p className="card__subtitle">Продолжить существующую маркировку</p>
                  {[...prefixGroups].map(([prefix, group]) => {
                    const count = Number(prefixCounts[prefix]);
                    const valid = /^\d+$/.test(prefixCounts[prefix] ?? "") && count >= 1 && count <= 999;
                    const tags = valid ? Array.from({ length: count }, (_, index) => formatTag(prefix, group.max + index + 1, group.width)) : [];
                    return <div key={prefix} style={{ marginBottom: "var(--space-3)" }}>
                      <div className="row">
                        <span style={{ flex: 1, alignSelf: "center", overflowWrap: "anywhere" }}>{prefix}…</span>
                        <Input aria-label={`Количество для ${prefix}`} type="number" min="1" max="999" placeholder="Кол-во" value={prefixCounts[prefix] ?? ""} onChange={(event) => setPrefixCounts((previous) => ({ ...previous, [prefix]: event.target.value }))} style={{ width: 100 }} />
                        <Button disabled={!valid || (fixedModel && !effWarehouseId) || creatingUnits || tags.some((tag) => existingTags.has(tag))} onClick={() => void createTags(tags)}>Создать</Button>
                      </div>
                      {valid && <p className="card__subtitle">Создадутся {tags[0]} — {tags[tags.length - 1]}</p>}
                    </div>;
                  })}
                </div>
              )}
              {effModelId && <div style={{ marginTop: "var(--space-4)" }}>
                <p className="card__subtitle">Своя маркировка и диапазон</p>
                <div className="row">
                  <Input aria-label="Маркировка до номера" value={customPrefix} onChange={(event) => setCustomPrefix(event.target.value)} placeholder="PAR-RGBW-" style={{ flex: 1, minWidth: 0 }} />
                  <Input aria-label="С номера" type="number" min="0" value={rangeStart} onChange={(event) => setRangeStart(event.target.value)} placeholder="С" style={{ width: 70 }} />
                  <Input aria-label="По номер" type="number" min="0" value={rangeEnd} onChange={(event) => setRangeEnd(event.target.value)} placeholder="По" style={{ width: 70 }} />
                </div>
                {(() => {
                  const start = Number(rangeStart);
                  const end = Number(rangeEnd);
                  const valid = !!customPrefix.trim() && /^\d+$/.test(rangeStart) && /^\d+$/.test(rangeEnd) && end >= start && end - start < 999;
                  const width = Math.max(3, rangeStart.length, rangeEnd.length);
                  const tags = valid ? Array.from({ length: end - start + 1 }, (_, index) => formatTag(customPrefix.trim(), start + index, width)) : [];
                  return <>
                    {valid && <p className="card__subtitle">Создадутся {tags[0]} — {tags[tags.length - 1]} ({tags.length} шт.)</p>}
                    <Button block disabled={!valid || (fixedModel && !effWarehouseId) || creatingUnits || tags.some((tag) => existingTags.has(tag))} onClick={() => void createTags(tags)}>Создать диапазон</Button>
                  </>;
                })()}
              </div>}
              {unitError && <p role="alert" className="card__subtitle">{unitError}</p>}
            </>
          )}
        </>
      )}
    </Sheet>
  );
}
