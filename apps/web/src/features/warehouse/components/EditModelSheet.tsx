import { useEffect, useState } from "react";
import type { Equipment } from "@sever/contracts";
import { Sheet, Field, Input, Button, Select, Chip } from "../../../ui-kit/index.ts";
import { useSession } from "../../../app/session.ts";
import { cableAttrs, formatCableModel, formatExtensionModel } from "../cables.ts";
import { useCableConnectors, useCableSettings, useDeleteModel, useSetModelTrackingMode, useUpdateModel } from "../hooks.ts";
import { CableDesigner, ModelImageInput } from "../../backoffice/CableDesigner.tsx";

export function EditModelSheet({ model, types = [], categories = [], onClose }: { model: Equipment.EquipmentModelDTO | null; types?: Equipment.EquipmentTypeDTO[]; categories?: Equipment.EquipmentCategoryDTO[]; onClose: () => void }) {
  const { can } = useSession();
  const update = useUpdateModel();
  const setTracking = useSetModelTrackingMode();
  const deleteModel = useDeleteModel();
  const cableSettings = useCableSettings(!!model);
  const connectorCatalog=useCableConnectors();
  const [name, setName] = useState("");
  const [subtype, setSubtype] = useState("");
  const [categoryId,setCategoryId]=useState("");
  const [manufacturer, setManufacturer] = useState("");
  const [imageUrl,setImageUrl]=useState<string|null>(null);
  const [unitCost, setUnitCost] = useState("");
  const [dailyPrice, setDailyPrice] = useState("");
  const [nextMode, setNextMode] = useState<Equipment.TrackingMode>("serial");
  const [cableType, setCableType] = useState("");
  const [lengthM, setLengthM] = useState("");
  const [sideAQty, setSideAQty] = useState("1");
  const [sideAConnector, setSideAConnector] = useState("");
  const [sideBQty, setSideBQty] = useState("1");
  const [sideBConnector, setSideBConnector] = useState("");
  const [serialExtension, setSerialExtension] = useState(false);
  const [reservationMode, setReservationMode] = useState<Equipment.ReservationAssignmentMode | "">("");
  const [sideAEnds,setSideAEnds]=useState<string[]>([""]),[sideBEnds,setSideBEnds]=useState<string[]>([""]);
  const [symbolShape,setSymbolShape]=useState<Equipment.StageSymbol["shape"]>("circle");
  const [symbolCode,setSymbolCode]=useState("");
  const [symbolWidth,setSymbolWidth]=useState("24"),[symbolHeight,setSymbolHeight]=useState("24"),[symbolColor,setSymbolColor]=useState("#6f8cff");
  const [modes,setModes]=useState<{name:string;channels:string}[]>([]);
  const [defaultChanged,setDefaultChanged]=useState(false);
  const [powerW,setPowerW]=useState(""),[dmxChannels,setDmxChannels]=useState("");

  useEffect(() => {
    if (model) {
      const attrs = cableAttrs(model);
      setSerialExtension(model.trackingMode === "serial" && !!attrs);
      setReservationMode(model.reservationAssignmentMode ?? "");
      setName(model.name);
      setSubtype(model.subtype ?? "");
      setCategoryId(model.categoryId??"");
      setManufacturer(model.manufacturer ?? "");
      setImageUrl(model.imageUrl);
      setUnitCost(String(model.unitCostEUR));
      setDailyPrice(String(model.dailyPriceEUR));
      setNextMode(model.trackingMode);
      setCableType(attrs?.cableType ?? "");
      setLengthM(attrs?.lengthM ? String(attrs.lengthM) : "");
      setSideAQty(String(attrs?.sideAQty ?? 1));
      setSideAConnector(attrs?.sideAConnector ?? "");
      setSideBQty(String(attrs?.sideBQty ?? 1));
      setSideBConnector(attrs?.sideBConnector ?? "");
      setSideAEnds(attrs?.sideAEnds?.length?attrs.sideAEnds:Array.from({length:attrs?.sideAQty??1},()=>attrs?.sideAConnector??""));
      setSideBEnds(attrs?.sideBEnds?.length?attrs.sideBEnds:Array.from({length:attrs?.sideBQty??1},()=>attrs?.sideBConnector??""));
      const common=model.attrs as Equipment.ModelAttrs|null;
      setDefaultChanged(false);
      setModes((common?.dmxModes??[]).map(m=>({name:m.name,channels:String(m.channels)})));
      const symbol=common?.stageSymbol;
      setSymbolShape(symbol?.shape??"circle");setSymbolCode(symbol?.code??"");setSymbolWidth(String(symbol?.width??24));setSymbolHeight(String(symbol?.height??24));setSymbolColor(symbol?.color??"#6f8cff");
      setPowerW(typeof common?.powerW==="number"?String(common.powerW):"");setDmxChannels(String(common?.dmxChannels??""));
    }
  }, [model]);

  if (!model) return null;

  const nextCableAttrs: Equipment.CableAttrs = {
    cableType: cableType.trim(),
    lengthM: Number(lengthM) || 0,
    sideAConnector: sideAConnector.trim(),
    sideAQty: Math.max(1, Math.trunc(Number(sideAQty) || 1)),
    sideBConnector: sideBConnector.trim(),
    sideBQty: Math.max(1, Math.trunc(Number(sideBQty) || 1)),
    sideAEnds,
    sideBEnds,
    connectors: null,
  };
  const cablePreview = formatCableModel({ ...model, attrs: nextCableAttrs }, cableSettings.data?.nameFormat);
  const extensionPreview = formatExtensionModel({ ...model, attrs: nextCableAttrs }, cableSettings.data?.extensionNameFormat);
  const selectedType = types.find((type) => type.id === model.typeId);
  const stageSymbol:Equipment.StageSymbol={shape:symbolShape,code:symbolCode.trim(),width:Math.max(4,Number(symbolWidth)||24),height:Math.max(4,Number(symbolHeight)||24),color:/^#[0-9a-f]{6}$/i.test(symbolColor)?symbolColor:null};
  const commonAttrs:Equipment.ModelAttrs={...((model.attrs??{}) as Equipment.ModelAttrs),stageSymbol};
  if (model.trackingMode === "serial" && !serialExtension) {
    for (const key of ["cableType", "lengthM", "sideAConnector", "sideAQty", "sideBConnector", "sideBQty", "sideAEnds", "sideBEnds", "connectors"]) delete commonAttrs[key];
  }
  if(powerW!=="")commonAttrs.powerW=Math.max(0,Number(powerW)||0);else delete commonAttrs.powerW;
  const keys=modes.map(m=>m.name.normalize("NFKC").trim().toLowerCase().replace(/\s+/g," "));
  const valid=(s:string)=>Number.isInteger(Number(s)) && Number(s)>=1 && Number(s)<=512;
  const invalidModes=modes.some((m,i)=>!keys[i] || !valid(m.channels)) || new Set(keys).size!==keys.length;
  const invalidDefault=defaultChanged && !!dmxChannels && !valid(dmxChannels);
  if(defaultChanged) {
    if(dmxChannels) commonAttrs.dmxChannels=Number(dmxChannels);
    else delete commonAttrs.dmxChannels;
  }
  if(modes.length || commonAttrs.dmxModes || commonAttrs.dmxChannels!=null)
    commonAttrs.dmxModes=modes.map(m=>({name:m.name.trim(),channels:Number(m.channels)}));
  const save = () =>
    update.mutate(
      {
        id: model.id,
        input: {
          name: name.trim() || undefined,
          subtype: subtype.trim() || null,
          categoryId: categoryId || null,
          manufacturer: manufacturer.trim() || null,
          imageUrl,
          unitCostEUR: unitCost === "" ? undefined : Number(unitCost),
          dailyPriceEUR: dailyPrice === "" ? undefined : Number(dailyPrice),
          attrs: model.trackingMode === "cable" || serialExtension ? { ...commonAttrs, ...nextCableAttrs, stageSymbol } : commonAttrs,
          reservationAssignmentMode: selectedType?.reservationAssignmentMode ? null : reservationMode || null,
        },
      },
      { onSuccess: onClose }
    );
  const changeTracking = () => {
    if (nextMode === model.trackingMode) return;
    const message = nextMode === "quantity" || nextMode === "cable"
      ? "Перевести модель в количественный учёт? Все серийные единицы этой модели будут удалены, остаток будет сохранён количеством по складам."
      : "Перевести модель в серийный учёт? Количественный остаток будет очищен, единицы нужно будет завести заново.";
    if (!confirm(message)) return;
    setTracking.mutate({ id: model.id, trackingMode: nextMode }, { onSuccess: onClose });
  };
  const remove = () => {
    if (!confirm(`Удалить модель «${model.name}» вместе со всеми её единицами и складскими записями?`)) return;
    if (!confirm("Это действие нельзя отменить. Точно удалить?")) return;
    deleteModel.mutate(model.id, { onSuccess: onClose });
  };
  const toggleArchive = () => {
    const next = !model.archivedAt;
    if (next && !confirm(`Переместить модель «${model.name}» и её приборы из рабочих списков в архив?`)) return;
    update.mutate({ id: model.id, input: { archived: next } }, { onSuccess: onClose });
  };

  return (
    <Sheet open={!!model} onClose={onClose} title="Редактировать модель">
      <div className="row" style={{ marginBottom: 10 }}>
        <Chip label={model.trackingMode === "cable" ? "кабель" : model.trackingMode === "quantity" ? "количество" : serialExtension ? "удлинитель · серийный учёт" : "серийный учёт"} tone={model.trackingMode === "serial" ? "info" : "warn"} />
      </div>
      <Field label="Название"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Подтип прибора"><Input value={subtype} onChange={(e) => setSubtype(e.target.value)} placeholder="Например: цифровой микшер" /></Field>
      <Field label="Категория"><Select value={categoryId} onChange={e=>setCategoryId(e.target.value)} options={[{value:"",label:"Без категории"},...categories.map(category=>({value:category.id,label:category.name}))]}/></Field>
      <Field label="Производитель"><Input value={manufacturer} onChange={(e) => setManufacturer(e.target.value)} placeholder="—" /></Field>
      <ModelImageInput value={imageUrl} onChange={setImageUrl}/>
      <div className="row">
        <Field label="Стоимость (замена), €"><Input type="number" step="0.01" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} /></Field>
        <Field label="Аренда / сутки, €"><Input type="number" step="0.01" value={dailyPrice} onChange={(e) => setDailyPrice(e.target.value)} /></Field>
      </div>
      {model.trackingMode === "serial" && (
        <label className="chip chip--neutral" style={{ marginBottom: 10 }}>
          <input className="toggle-switch" type="checkbox" checked={serialExtension} onChange={(e) => setSerialExtension(e.target.checked)} />
          Это удлинитель: хранить длину и розетки
        </label>
      )}
      {(model.trackingMode === "cable" || serialExtension) && (
        <>
          <CableDesigner value={nextCableAttrs} connectors={connectorCatalog.data??[]} onChange={value=>{setCableType(value.cableType);setLengthM(String(value.lengthM||""));setSideAQty(String(value.sideAQty));setSideAConnector(value.sideAConnector);setSideBQty(String(value.sideBQty));setSideBConnector(value.sideBConnector);setSideAEnds(value.sideAEnds??[value.sideAConnector]);setSideBEnds(value.sideBEnds??[value.sideBConnector]);}}/>
          <p className="card__subtitle">{cablePreview}</p>
          {serialExtension && <Button variant="secondary" onClick={() => setName(extensionPreview)}>Имя по шаблону: {extensionPreview}</Button>}
        </>
      )}
      <Field label="Распределение в аренду">
        <Select
          value={selectedType?.reservationAssignmentMode ?? reservationMode}
          disabled={!!selectedType?.reservationAssignmentMode}
          onChange={(e) => setReservationMode(e.target.value as Equipment.ReservationAssignmentMode | "")}
          options={[{ value: "", label: "Planning (по умолчанию)" }, { value: "planning", label: "Распределять заранее в Planning" }, { value: "operations", label: "Отмечать по факту в Operations" }]}
        />
        {selectedType?.reservationAssignmentMode && <p className="card__subtitle">Наследуется от типа «{selectedType.name}»</p>}
      </Field>
      <div className="stack" style={{gap:8,margin:"14px 0"}}>
        <p className="card__title">Обозначение на схеме сцены</p>
        <div className="row">
          <Field label="Форма"><Select value={symbolShape} onChange={e=>setSymbolShape(e.target.value as Equipment.StageSymbol["shape"])} options={[{value:"circle",label:"Круг"},{value:"square",label:"Квадрат"},{value:"rectangle",label:"Прямоугольник"},{value:"bar",label:"Длинный прибор / LED bar"},{value:"diamond",label:"Ромб"}]}/></Field>
          <Field label="Короткий код"><Input value={symbolCode} maxLength={16} onChange={e=>setSymbolCode(e.target.value)} placeholder="BAR, MH, SUB"/></Field>
        </div>
        <div className="row"><Field label="Ширина"><Input type="number" min="4" value={symbolWidth} onChange={e=>setSymbolWidth(e.target.value)}/></Field><Field label="Высота"><Input type="number" min="4" value={symbolHeight} onChange={e=>setSymbolHeight(e.target.value)}/></Field><Field label="Цвет"><Input type="color" value={symbolColor} onChange={e=>setSymbolColor(e.target.value)}/></Field></div>
        {model.trackingMode!=="cable"&&<div className="row"><Field label="Потребление по умолчанию, Вт"><Input type="number" min="0" value={powerW} onChange={e=>setPowerW(e.target.value)}/></Field><Field label="DMX-каналов по умолчанию"><Input inputMode="numeric" value={dmxChannels} onChange={e=>{setDefaultChanged(true);setDmxChannels(e.target.value);}}/></Field></div>}
        {model.trackingMode!=="cable" && <>
          {invalidDefault && <p role="alert">Укажите целое число каналов от 1 до 512.</p>}
          {!modes.length && (dmxChannels || commonAttrs.dmxModes) && <p>Режимы не указаны</p>}
          {modes.map((m,i)=><div className="row" key={i}>
            <Field label="Режим DMX"><Input maxLength={100} value={m.name} onChange={e=>setModes(modes.map((r,j)=>j===i?{...r,name:e.target.value}:r))}/></Field>
            <Field label="Каналы"><Input type="number" min="1" max="512" value={m.channels} onChange={e=>setModes(modes.map((r,j)=>j===i?{...r,channels:e.target.value}:r))}/></Field>
            <Button variant="ghost" onClick={()=>setModes(modes.filter((_,j)=>j!==i))}>Убрать</Button>
          </div>)}
          {invalidModes && <p role="alert">Для каждого режима нужны уникальное название и целое число каналов от 1 до 512.</p>}
          <Button variant="secondary" onClick={()=>setModes([...modes,{name:"",channels:""}])}>Добавить режим DMX</Button>
        </>}
      </div>
      <Button block disabled={!name || invalidModes || invalidDefault || update.isPending} onClick={save}>Сохранить</Button>
      <Button block variant="secondary" disabled={update.isPending} onClick={toggleArchive} style={{ marginTop: 10 }}>
        {model.archivedAt ? "Вернуть модель из архива" : "В архив"}
      </Button>
      {can("warehouse.model.convert") && (
        <div className="stack" style={{ gap: 8, marginTop: 14 }}>
          <Field label="Режим учёта">
            <Select
              value={nextMode}
              onChange={(e) => setNextMode(e.target.value as Equipment.TrackingMode)}
              options={[
                { value: "serial", label: "Серийные единицы" },
                { value: "quantity", label: "Количество" },
                { value: "cable", label: "Кабель" },
              ]}
            />
          </Field>
          <Button block variant="secondary" disabled={nextMode === model.trackingMode || setTracking.isPending} onClick={changeTracking}>
            Изменить режим
          </Button>
        </div>
      )}
      {can("warehouse.model.delete") && (
        <Button block variant="ghost" disabled={deleteModel.isPending} onClick={remove} style={{ marginTop: 14 }}>
          Удалить модель
        </Button>
      )}
    </Sheet>
  );
}
