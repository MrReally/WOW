import {useCanvasZone,ZonePicker} from "./ZonePicker.tsx";
import { BookingCheck } from "./BookingCheck.tsx";
import { PlanFiles } from "./PlanFiles.tsx";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { type Equipment, Plans } from "@sever/contracts";
import { PlotFilters } from "./PlotFilters.tsx";
import { plotLayer, sellerPlace, defaultPlotLayers, togglePlotFilter } from "./plotLayers.ts";
import { Button, Card, Chip, EmptyState, ErrorState, Field, Input, Loading, SectionHead, Select, Textarea } from "../../ui-kit/index.ts";
import { useSession } from "../../app/session.ts";
import { useAllUnits, useReservations } from "../projects/hooks.ts";
import { StageCanvas } from "./StageCanvas.tsx";
import {
  useAddElement,
  useCleanupPlanOrphans,
  useCreatePlan,
  useCurrentPlan,
  useDeleteElement,
  useMoveElements,
  useNewVersion,
  usePlanById,
  usePlanOrphans,
  usePlanVersions,
  useProjectModels,
  useSetCurrentPlan,
  useUpdateElement,
} from "./hooks.ts";
import { calculatePower, cableAttrs, elementLabel, findDmxConflicts, isCableCompatible, LAYER_COLOR, LAYER_LABEL, modelAttrs, numberAttr, stageSymbol } from "./planUtils.ts";
import "./stage-plan.css";

type PlanLayer = Plans.PlanLayer;
type AddMode = "device" | "power" | "cable";

const DEVICE_LAYERS: PlanLayer[] = ["light", "sound"];
const CABLE_LAYERS: PlanLayer[] = ["dmx", "power", "audio"];

export function StagePlanPage() {
  const { id: projectId = "" } = useParams();
  const navigate = useNavigate();
  const { can } = useSession();
  const canView = can("plans.view");
  const canManage = can("plans.manage");
  const plan = useCurrentPlan(projectId);
  const versions = usePlanVersions(projectId);
  const modelsQuery = useProjectModels();
  const allUnits = useAllUnits();
  const reservations = useReservations(projectId);
  const createPlan = useCreatePlan(projectId);
  const newVersion = useNewVersion(projectId);
  const setCurrent = useSetCurrentPlan(projectId);
  const cleanupOrphans = useCleanupPlanOrphans(projectId);
  const addElement = useAddElement(projectId);
  const updateElement = useUpdateElement(projectId);
  const deleteElement = useDeleteElement(projectId);
  const moveElements = useMoveElements(projectId);


  const [editMode, setEditMode] = useState(false);
  const [visible, setVisible] = useState(defaultPlotLayers);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drag, setDrag] = useState<Record<string, { x: number; y: number }>>({});
  const [planName, setPlanName] = useState("Сцена");
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [orphanSelection, setOrphanSelection] = useState<string[]>([]);
  const selectedPlan = usePlanById(selectedPlanId && selectedPlanId !== plan.data?.id ? selectedPlanId : null);
  const displayedPlan = selectedPlan.data ?? plan.data;
  const viewingCurrent = displayedPlan?.isCurrent === true;
  const orphans = usePlanOrphans(displayedPlan?.id ?? null);
  const {data,select}=useCanvasZone(displayedPlan);
  const models = modelsQuery.data ?? [];
  const units = useMemo(() => {
    const distributed = new Set((reservations.data ?? []).filter(item => !item.isReserve).flatMap(item => item.resolvedUnitIds));
    const reserve = new Set((reservations.data ?? []).filter(item => item.isReserve).flatMap(item => item.resolvedUnitIds));
    return (allUnits.data ?? []).filter(unit => !unit.archivedAt && (unit.currentProjectId === projectId || distributed.has(unit.id) || reserve.has(unit.id)));
  }, [allUnits.data, projectId, reservations.data]);
  const reserveUnitIds = useMemo(() => new Set((reservations.data ?? []).filter(item => item.isReserve).flatMap(item => item.resolvedUnitIds)), [reservations.data]);
  const unitLabel = (unit: Equipment.EquipmentUnitDTO) => `${unit.assetTag}${reserveUnitIds.has(unit.id) ? " · резерв" : ""}`;
  const elements = useMemo(
    () => (data ? (editMode ? data.elements : Plans.outletView(data)) : []).map((element) => drag[element.id] ? { ...element, ...drag[element.id] } : element),
    [data, drag, editMode],
  );
  const selected = elements.find((element) => element.id === selectedId && !(editMode && element.locked)) ?? null;
  const dmxConflicts = useMemo(() => findDmxConflicts(elements), [elements]);
  const healthElements = useMemo(() => editMode && data ? Plans.outletView(data) : elements, [editMode, data, elements]);
  const power = useMemo(() => calculatePower(healthElements, models), [healthElements, models]);

  useEffect(() => {
    if (!canManage || !viewingCurrent) setEditMode(false);
  }, [canManage, viewingCurrent]);
  useEffect(() => {
    if (selectedId && !elements.some((element) => element.id === selectedId)) setSelectedId(null);
  }, [elements, selectedId]);
  useEffect(() => {
    const available = new Set((orphans.data ?? []).map(item => item.elementId));
    setOrphanSelection(current => {
      const next = current.filter(id => available.has(id));
      return next.length === current.length && next.every((id, index) => id === current[index]) ? current : next;
    });
  }, [orphans.data]);
  useEffect(() => {
    if (!editMode || !selected) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || ["input", "textarea", "select"].includes(target.tagName.toLowerCase()))) return;
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        if (confirm(`Удалить «${elementLabel(selected, models.find((model) => model.id === selected.modelId))}»? Связанные линии тоже будут удалены.`)) {
          deleteElement.mutate(selected.id);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteElement, editMode, models, selected]);

  if (plan.isLoading || modelsQuery.isLoading || allUnits.isLoading || reservations.isLoading || selectedPlan.isLoading) return <Loading />;
  if (plan.error) return <ErrorState error={plan.error} onRetry={plan.refetch} />;
  if (modelsQuery.error) return <ErrorState error={modelsQuery.error} onRetry={modelsQuery.refetch} />;
  if (selectedPlan.error) return <ErrorState error={selectedPlan.error} onRetry={selectedPlan.refetch} />;



  return (
    <div className="stage-plan">
      <div className="stage-plan__topbar">
        <Button variant="ghost" onClick={() => navigate(`/projects/${projectId}`)}>← К проекту</Button>
        {canManage && viewingCurrent && <PlanFiles models={models} canUpdate={can("venues.manage")} key={projectId+data?.id+data?.zoneId} snapshot={displayedPlan} projectId={projectId} plan={data} />}
        {canManage && data && viewingCurrent && (
          <div className="stage-plan__mode" aria-label="Режим схемы">
            <button className={!editMode ? "is-active" : ""} onClick={() => setEditMode(false)}>Просмотр</button>
            <button className={editMode ? "is-active" : ""} onClick={() => setEditMode(true)}>Редактирование</button>
          </div>
        )}
      </div>

      {!data ? (
        <Card>
          <SectionHead label="Схема сцены" />
          {canManage ? (
            <div className="stage-plan__create">
              <Field label="Название"><Input value={planName} maxLength={120} onChange={(event) => setPlanName(event.target.value)} /></Field>
              <Button disabled={!planName.trim() || createPlan.isPending} onClick={() => createPlan.mutate({ name: planName.trim() })}>Создать схему</Button>
            </div>
          ) : <EmptyState title="Схема ещё не создана" />}
        </Card>
      ) : (
        <>
          <ZonePicker key={"picker"+data.id+data.zoneId} plan={data} manage={canManage} select={select}/>
    <Card className="stage-plan__header">
            <div>
              <p className="card__title">{data.name}</p>
              <p className="card__subtitle">Версия {data.version}{data.isCurrent ? " · текущая" : ""} · {elements.length} элементов</p>
            </div>
            {canManage && !viewingCurrent && displayedPlan && <Button variant="secondary" disabled={setCurrent.isPending} onClick={() => setCurrent.mutate(displayedPlan.id, { onSuccess: () => setSelectedPlanId(null) })}>Сделать текущей</Button>}
            {canView && (
              <div className="stage-plan__versions">
                <Select value={displayedPlan?.id ?? ""} aria-label="Версия схемы" onChange={(event) => setSelectedPlanId((versions.data ?? []).find(version => version.id === event.target.value)?.isCurrent ? null : event.target.value)} options={(versions.data ?? []).map((version) => ({ value: version.id, label: `v${version.version}${version.isCurrent ? " ✓" : ""}` }))} />
                {canManage && viewingCurrent && <Button variant="secondary" disabled={newVersion.isPending} onClick={() => newVersion.mutate(data.id)}>Новая версия</Button>}
              </div>
            )}
          </Card>

          {canManage && viewingCurrent && orphans.isError && <p role="alert" className="card__subtitle">Не удалось проверить осиротевшие линии. <button type="button" onClick={() => void orphans.refetch()}>Повторить</button></p>}
          {canManage && viewingCurrent && (orphans.data?.length ?? 0) > 0 && <Card><strong>Осиротевшие линии: {orphans.data!.length}</strong><p className="card__subtitle">В список попали только линии с существующей, но потерянной конечной точкой. Самостоятельные маршруты без endpoints не удаляются.</p><ul>{orphans.data!.map(orphan => <li key={orphan.elementId}><label><input type="checkbox" checked={orphanSelection.includes(orphan.elementId)} onChange={event => setOrphanSelection(current => event.target.checked ? [...current, orphan.elementId] : current.filter(id => id !== orphan.elementId))} /> {orphan.label || orphan.elementId.slice(0, 8)} · {orphan.reason}</label></li>)}</ul><Button variant="danger" disabled={cleanupOrphans.isPending || orphanSelection.length === 0} onClick={() => { if (confirm(`Удалить выбранные осиротевшие линии: ${orphanSelection.length}?`)) cleanupOrphans.mutate({ planId: displayedPlan!.id, elementIds: orphanSelection }); }}>Удалить выбранные осиротевшие линии ({orphanSelection.length})</Button></Card>}

          <PlotFilters elements={elements} visible={visible} toggle={layers => setVisible(current => togglePlotFilter(current, layers))} />

          <StageCanvas key={data.id+data.zoneId}
            plan={data}
            elements={elements}
            models={models}
            visible={visible}
            editable={editMode}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onDrag={(id, x, y) => setDrag((current) => ({ ...current, [id]: { x, y } }))}
            onDrop={(id) => {
              const element = elements.find((item) => item.id === id);
              if (!element) return;
              moveElements.mutate({ planId: data.id, items: [{ id, x: element.x, y: element.y, rotation: element.rotation }] }, {
                onSettled: () => setDrag((current) => { const next = { ...current }; delete next[id]; return next; }),
              });
            }}
          />

          {can("projects.reservation.manage") && <BookingCheck plan={plan.data!} models={models}/>}
          <PlanHealth
            elements={healthElements}
            models={models}
            power={power}
            conflicts={dmxConflicts}
            onSelect={setSelectedId}
          />

          {selected && (
            <ElementInspector
              key={selected.id}
              element={selected}
              elements={elements}
              models={models}
              units={units}
              editable={editMode}
              saving={updateElement.isPending}
              unitLabel={unitLabel}
              onSave={(input) => updateElement.mutate({ id: selected.id, input })}
              onDelete={() => {
                if (confirm(`Удалить «${elementLabel(selected, models.find((model) => model.id === selected.modelId))}»? Связанные линии тоже будут удалены.`)) {
                  deleteElement.mutate(selected.id);
                }
              }}
            />
          )}

          {editMode && (
            <AddElementPanel key={"add"+data.id+data.zoneId} plan={data} elements={elements} models={models} units={units} unitLabel={unitLabel} pending={addElement.isPending} onAdd={(input) => addElement.mutate({...input,zoneId:data.zoneId})} />
          )}
        </>
      )}
    </div>
  );
}

export function PlanHealth({ elements, models, power, conflicts, onSelect }: {
  elements: Plans.PlanElementDTO[];
  models: Equipment.EquipmentModelDTO[];
  power: ReturnType<typeof calculatePower>;
  conflicts: ReturnType<typeof findDmxConflicts>;
  onSelect: (id: string) => void;
}) {
  const modelById = new Map(models.map((model) => [model.id, model]));
  const byId = new Map(elements.map((element) => [element.id, element]));
  const powerCables = elements.filter((element) => element.kind === "cable" && element.layer === "power");
  const incompatibleCableIds=elements.filter(element=>element.kind==="cable"&&element.modelId).filter(element=>{const model=modelById.get(element.modelId!);return !!model&&!isCableCompatible(element.layer,model);}).map(element=>element.id);
  const hasWarnings = conflicts.length > 0 || power.unconnectedIds.length > 0 || power.undersizedCableIds.length > 0 || incompatibleCableIds.length>0 || power.requiredOutlets > power.availableOutlets || (power.capacityW > 0 && power.totalPowerW > power.capacityW);
  return (
    <Card className="stage-plan__health">
      <details>
      <summary className="stage-plan__health-head" style={{ cursor: "pointer" }}>
        <div><p className="card__title">Питание и проверка ▾</p></div>
        <Chip label={hasWarnings ? "Есть замечания" : "Проверено"} tone={hasWarnings ? "warn" : "ok"} />
      </summary>
      <div className="stage-plan__metrics">
        <Metric value={`${power.totalPowerW} Вт`} label="нагрузка" warn={power.capacityW > 0 && power.totalPowerW > power.capacityW} />
        <Metric value={power.capacityW ? `${power.capacityW} Вт` : "—"} label="доступная мощность" />
        <Metric value={`${power.requiredOutlets} / ${power.availableOutlets}`} label="нужно / доступно розеток" warn={power.requiredOutlets > power.availableOutlets} />
        <Metric value={String(powerCables.length)} label="силовых линий" />
      </div>
      {power.sourceBreakdown.length > 0 && <div className="stage-plan__sources">{power.sourceBreakdown.map((source) => { const point=byId.get(source.sourceId); return <button key={source.sourceId} onClick={()=>onSelect(source.sourceId)}><b>{point?.label||"Точка питания"}</b><span>{source.totalPowerW} / {source.capacityW||"—"} Вт · {source.requiredOutlets} / {source.availableOutlets} роз. · потребителей {source.consumerIds.length}</span></button>; })}</div>}
      {powerCables.length > 0 && (
        <div className="stage-plan__schedule">
          {powerCables.map((line) => {
            const model = line.modelId ? modelById.get(line.modelId) : undefined;
            const attrs = cableAttrs(model);
            const needed = numberAttr(line, "cableLengthM");
            return <button key={line.id} onClick={() => onSelect(line.id)}><b>{elementLabel(line, model)}</b><span>{model?.name ?? "Кабель не выбран"} · требуется {needed ?? "—"} м · имеется {attrs?.lengthM ?? "—"} м</span></button>;
          })}
        </div>
      )}
      <div className="stage-plan__warnings">
        {conflicts.map((conflict) => <button key={`${conflict.firstId}-${conflict.secondId}`} onClick={() => onSelect(conflict.firstId)}>Конфликт DMX: universe {conflict.universe}, адреса {conflict.from}–{conflict.to}</button>)}
        {power.unconnectedIds.map((id) => <button key={id} onClick={() => onSelect(id)}>Нет линии питания: {byId.get(id)?.label || "прибор"}</button>)}
        {power.undersizedCableIds.map((id) => <button key={id} onClick={() => onSelect(id)}>Выбранный силовой кабель короче требуемой длины</button>)}
        {incompatibleCableIds.map(id=><button key={id} onClick={()=>onSelect(id)}>Тип выбранного кабеля не соответствует слою</button>)}
        {power.requiredOutlets > power.availableOutlets && <p>Не хватает розеток: {power.requiredOutlets - power.availableOutlets}</p>}
        {power.capacityW > 0 && power.totalPowerW > power.capacityW && <p>Превышение мощности: {power.totalPowerW - power.capacityW} Вт</p>}
      </div>
      </details>
    </Card>
  );
}

function Metric({ value, label, warn = false }: { value: string; label: string; warn?: boolean }) {
  return <div className={warn ? "is-warning" : ""}><strong>{value}</strong><span>{label}</span></div>;
}

export function ElementInspector({ venueMode, element, elements, models, units, editable, saving, onSave, onDelete, unitLabel = (unit) => unit.assetTag }: {
  venueMode?: boolean;
  unitLabel?: (unit: Equipment.EquipmentUnitDTO) => string;
  element: Plans.PlanElementDTO;
  elements: Plans.PlanElementDTO[];
  models: Equipment.EquipmentModelDTO[];
  units: Equipment.EquipmentUnitDTO[];
  editable: boolean;
  saving: boolean;
  onSave: (input: Plans.UpdateElementInput) => void;
  onDelete: () => void;
}) {
  const [label, setLabel] = useState(element.label);
  const [modelId, setModelId] = useState(element.modelId ?? "");
  const [unitId, setUnitId] = useState(element.unitId ?? "");
  const [rotation, setRotation] = useState(String(element.rotation));
  const [width, setWidth] = useState(element.w == null ? "" : String(element.w));
  const [height, setHeight] = useState(element.h == null ? "" : String(element.h));
  const [fromId, setFromId] = useState(element.fromId ?? "");
  const [toId, setToId] = useState(element.toId ?? "");
  const [attrs, setAttrs] = useState<Record<string, string>>(() => attrsToDraft(element.attrs));
  const model = (modelId ? models.find((item) => item.id === modelId) : undefined) ?? (element.modelId ? models.find((item) => item.id === element.modelId) : undefined);
  const modes = modelId ? modelAttrs(model).dmxModes ?? [] : [];
  const selectedMode = modes.find(m => m.name.toLowerCase() === attrs.dmxMode?.trim().toLowerCase());
  const modeChanged = attrs.dmxMode !== (element.attrs?.dmxMode ?? "") || modelId !== (element.modelId ?? "")
    || attrs.dmxChannels !== String(element.attrs?.dmxChannels ?? "");
  const mismatch = modeChanged && selectedMode && attrs.dmxChannels && Number(attrs.dmxChannels) !== selectedMode.channels;
  const unit = units.find((item) => item.id === element.unitId);
  const devices = elements.filter((item) => item.kind !== "cable");
  const place = sellerPlace(element);
  const layerLabel = plotLayer(element)==="rig"?"Подвес":plotLayer(element)==="foh"?"FOH":plotLayer(element)==="base"?"Архитектура":plotLayer(element) === "other" ? "Другое" : LAYER_LABEL[element.layer];
  const isCable = element.kind === "cable";
  const cable = isCable ? cableAttrs(model) : null;
  const setAttr = (key: string, value: string) => setAttrs((current) => ({ ...current, [key]: value }));
  const dmxEnd = numberAttr(element, "dmxAddress") && numberAttr(element, "dmxChannels") ? numberAttr(element, "dmxAddress")! + numberAttr(element, "dmxChannels")! - 1 : null;

  if (!editable) {
    return (
      <Card className="stage-plan__inspector">
        <div className="stage-plan__inspector-head"><div><Chip label={layerLabel} tone="neutral" /><h3>{elementLabel(element, model)}</h3></div></div>
        <dl className="stage-plan__details">
          <dt>Модель</dt><dd>{model?.name ?? "Не привязана"}</dd>
          <dt>Единица</dt><dd>{unit ? unitLabel(unit) : "Не привязана"}</dd>
          <dt>Координаты</dt><dd>{Math.round(element.x)}, {Math.round(element.y)} · {element.rotation}°</dd>
          {element.attrs?.dmxMode != null && <><dt>Режим</dt><dd>{String(element.attrs.dmxMode)}</dd></>}
          {numberAttr(element, "dmxUniverse") && !numberAttr(element, "dmxAddress") && <><dt>Universe</dt><dd>{element.attrs?.dmxUniverse}</dd></>}
          {numberAttr(element, "dmxAddress") && <><dt>DMX</dt><dd>U{numberAttr(element, "dmxUniverse") ?? 1} · {numberAttr(element, "dmxAddress")}{dmxEnd ? `–${dmxEnd}` : ""}</dd></>}
          {place && <><dt>Требуется розеток</dt><dd>{element.attrs?.requiredOutlets}</dd></>}
          {numberAttr(element, "powerW") != null && <><dt>Потребление</dt><dd>{numberAttr(element, "powerW")} Вт · {numberAttr(element, "requiredOutlets") ?? 1} роз.</dd></>}
          {element.kind === "power" && !place && <><dt>Точка питания</dt><dd>{numberAttr(element, "availableOutlets") ?? 0} роз. · {numberAttr(element, "maxPowerW") ?? "—"} Вт</dd></>}
          {isCable && <><dt>Соединение</dt><dd>{devices.find((item) => item.id === element.fromId)?.label || "—"} → {devices.find((item) => item.id === element.toId)?.label || "—"}</dd><dt>Кабель</dt><dd>{model?.name ?? "Не выбран"}{cable ? ` · ${cable.lengthM} м` : ""}</dd><dt>Требуемая длина</dt><dd>{numberAttr(element, "cableLengthM") ?? "—"} м</dd></>}
          {element.attrs?.note && <><dt>Примечание</dt><dd>{String(element.attrs.note)}</dd></>}
        </dl>
      </Card>
    );
  }

  const save = () => onSave({
    label: label.trim(),
    modelId: modelId || null,
    unitId: isCable || element.kind === "power" ? null : unitId || null,
    rotation: numeric(rotation, 0),
    w: optionalPositive(width),
    h: optionalPositive(height),
    fromId: isCable ? fromId || null : null,
    toId: isCable ? toId || null : null,
    attrs: {
      ...Object.fromEntries(Object.entries(element.attrs ?? {}).filter(([key]) => !(key in attrs))),
      ...draftToAttrs(attrs),
      ...(modeChanged && {dmxUnverified: !!attrs.dmxMode?.trim() && !selectedMode}),
      ...(modeChanged && selectedMode && !attrs.dmxChannels && {dmxChannels:selectedMode.channels}),
    },
  });

  return (
    <Card className="stage-plan__inspector">
      <div className="stage-plan__inspector-head"><div><Chip label={layerLabel} tone="neutral" /><h3>Параметры элемента</h3></div><Button variant="danger" onClick={onDelete}>Удалить</Button></div>
      <div className="stage-plan__form-grid">
        <Field label="Подпись"><Input value={label} maxLength={120} onChange={(event) => setLabel(event.target.value)} /></Field>
        {!venueMode && <Field label="Модель"><Select value={modelId} onChange={(event) => setModelId(event.target.value)} options={[{ value: "", label: "— без модели —" }, ...models.filter((item) => isCable ? (item.id===modelId||isCableCompatible(element.layer,item)) : item.trackingMode !== "cable").map((item) => ({ value: item.id, label: item.name }))]} /></Field>}
        {!venueMode && !isCable && element.kind !== "power" && <Field label="Физическая единица"><Select value={unitId} onChange={(event) => setUnitId(event.target.value)} options={[{ value: "", label: "— без единицы —" }, ...units.filter((item) => !modelId || item.modelId === modelId).map((item) => ({ value: item.id, label: unitLabel(item) }))]} /></Field>}
        <Field label="Поворот, °"><Input type="number" value={rotation} onChange={(event) => setRotation(event.target.value)} /></Field>
        {!isCable && <><Field label="Ширина (пусто = модель)"><Input type="number" min="1" value={width} onChange={(event) => setWidth(event.target.value)} /></Field><Field label="Высота (пусто = модель)"><Input type="number" min="1" value={height} onChange={(event) => setHeight(event.target.value)} /></Field></>}
        {isCable && <><Field label="От"><Select value={fromId} onChange={(event) => setFromId(event.target.value)} options={devices.map((item) => ({ value: item.id, label: item.label || item.id.slice(0, 6) }))} /></Field><Field label="К"><Select value={toId} onChange={(event) => setToId(event.target.value)} options={devices.map((item) => ({ value: item.id, label: item.label || item.id.slice(0, 6) }))} /></Field><NumberField label="Требуемая длина, м" value={attrs.cableLengthM ?? ""} onChange={(value) => setAttr("cableLengthM", value)} /><NumberField label="Количество кабелей" value={attrs.cableQuantity ?? "1"} onChange={(value) => setAttr("cableQuantity", value)} /></>}
        {element.kind === "fixture" && !!modes.length &&
          <Field label="Из каталога"><Select value="" options={[{value:"",label:"Выбрать режим"},...modes.map(m=>({value:m.name,label:m.name+" · "+m.channels+" каналов"}))]}
            onChange={event=>{
              const pair=modes.find(m=>m.name===event.target.value);
              if(pair) setAttrs(current=>({...current,dmxMode:pair.name,dmxChannels:String(pair.channels)}));
            }}/></Field>}
        {element.kind === "fixture" && <Field label="Режим DMX"><Input value={attrs.dmxMode ?? ""} maxLength={100} placeholder="Например, Standard" onChange={e => setAttr("dmxMode", e.target.value)} /></Field>}
        {mismatch && <small role="alert">В каталоге {selectedMode?.channels} каналов. Проверьте режим или число каналов.</small>}
        {modeChanged && attrs.dmxMode && !selectedMode && <small>Режим не проверен по каталогу</small>}
        {!venueMode && !isCable && element.layer === "light" && <><NumberField label="DMX Universe" value={attrs.dmxUniverse ?? ""} onChange={(value) => setAttr("dmxUniverse", value)} /><NumberField label="DMX адрес" value={attrs.dmxAddress ?? ""} onChange={(value) => setAttr("dmxAddress", value)} /><NumberField label="DMX каналов" value={attrs.dmxChannels ?? ""} onChange={(value) => setAttr("dmxChannels", value)} /></>}
        {!venueMode && !isCable && (element.kind !== "power" || place) && <><NumberField label="Потребление, Вт" value={attrs.powerW ?? ""} onChange={(value) => setAttr("powerW", value)} /><NumberField label="Требуется розеток" value={attrs.requiredOutlets ?? "1"} onChange={(value) => setAttr("requiredOutlets", value)} /></>}
        {element.kind === "power" && !place && <><NumberField label="Доступно розеток" value={attrs.availableOutlets ?? ""} onChange={(value) => setAttr("availableOutlets", value)} /><NumberField label="Макс. мощность, Вт" value={attrs.maxPowerW ?? ""} onChange={(value) => setAttr("maxPowerW", value)} /><NumberField label="Напряжение, В" value={attrs.voltage ?? "230"} onChange={(value) => setAttr("voltage", value)} /><Field label="Линия / автомат"><Input value={attrs.circuit ?? ""} onChange={(event) => setAttr("circuit", event.target.value)} /></Field></>}
      </div>
      <Field label="Примечание"><Textarea value={attrs.note ?? ""} maxLength={2000} onChange={(event) => setAttr("note", event.target.value)} /></Field>
      <Button block disabled={saving || !!mismatch || (isCable && (!fromId || !toId || fromId === toId))} onClick={save}>Сохранить изменения</Button>
    </Card>
  );
}

export function AddElementPanel({ plan, elements, models, units, pending, onAdd, unitLabel = (unit) => unit.assetTag }: {
  unitLabel?: (unit: Equipment.EquipmentUnitDTO) => string;
  plan: Plans.PlanDTO;
  elements: Plans.PlanElementDTO[];
  models: Equipment.EquipmentModelDTO[];
  units: Equipment.EquipmentUnitDTO[];
  pending: boolean;
  onAdd: (input: Plans.AddElementInput) => void;
}) {
  const [mode, setMode] = useState<AddMode>("device");
  const [layer, setLayer] = useState<PlanLayer>("light");
  const [label, setLabel] = useState("");
  const [modelId, setModelId] = useState("");
  const [unitId, setUnitId] = useState("");
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [lengthM, setLengthM] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [sourceOutlets, setSourceOutlets] = useState("6");
  const [sourcePower, setSourcePower] = useState("3500");
  const [sourceCircuit, setSourceCircuit] = useState("");
  const deviceModels = models.filter((model) => model.trackingMode !== "cable");
  const cableModels = models.filter((model) => isCableCompatible(layer,model));
  const devices = elements.filter((element) => element.kind !== "cable");
  const chosenModel = models.find((model) => model.id === modelId);

  const addDevice = () => {
    const defaults = modelAttrs(chosenModel);
    const symbol = stageSymbol(chosenModel);
    const channels = typeof defaults.dmxChannels === "number" ? defaults.dmxChannels : Number(defaults.dmxChannels);
    onAdd({
      planId: plan.id,
      layer,
      kind: "fixture",
      label: label.trim() || symbol.code,
      x: plan.stageW / 2,
      y: plan.stageH / 2,
      modelId: modelId || null,
      unitId: unitId || null,
      attrs: {
        ...(typeof defaults.powerW === "number" ? { powerW: defaults.powerW, requiredOutlets: 1 } : {}),
        ...(Number.isInteger(channels) && channels > 0 && channels <= 512 ? { dmxChannels: channels } : {}),
      },
    });
    setLabel("");
  };
  const addPower = () => {
    onAdd({ planId: plan.id, layer: "power", kind: "power", label: label.trim() || "PWR", x: plan.stageW / 2, y: plan.stageH / 2, attrs: { availableOutlets: numeric(sourceOutlets, 1), maxPowerW: numeric(sourcePower, 1), voltage: 230, circuit: sourceCircuit.trim() } });
    setLabel("");
  };
  const addCable = () => {
    const from = devices.find((element) => element.id === fromId);
    const to = devices.find((element) => element.id === toId);
    if (!from || !to || from.id === to.id) return;
    onAdd({ planId: plan.id, layer, kind: "cable", label: label.trim(), x: (from.x + to.x) / 2, y: (from.y + to.y) / 2, fromId: from.id, toId: to.id, modelId: modelId || null, attrs: { ...(lengthM ? { cableLengthM: numeric(lengthM, 1) } : {}), cableQuantity: numeric(quantity, 1) } });
    setLabel("");
  };

  return (
    <Card className="stage-plan__add">
      <SectionHead label="Добавить на схему" />
      <div className="stage-plan__add-tabs">
        <Button variant={mode === "device" ? "primary" : "secondary"} onClick={() => { setMode("device"); setLayer("light"); setModelId(""); }}>Прибор</Button>
        <Button variant={mode === "power" ? "primary" : "secondary"} onClick={() => { setMode("power"); setLayer("power"); setModelId(""); }}>Точка питания</Button>
        <Button variant={mode === "cable" ? "primary" : "secondary"} onClick={() => { setMode("cable"); setLayer("dmx"); setModelId(""); }}>Кабель</Button>
      </div>
      <div className="stage-plan__form-grid">
        {mode !== "power" && <Field label="Слой"><Select value={layer} onChange={(event) => { setLayer(event.target.value as PlanLayer); setModelId(""); }} options={(mode === "device" ? DEVICE_LAYERS : CABLE_LAYERS).map((item) => ({ value: item, label: LAYER_LABEL[item] }))} /></Field>}
        <Field label="Подпись"><Input value={label} maxLength={120} onChange={(event) => setLabel(event.target.value)} placeholder={mode === "power" ? "Розетки SL" : "MH1, LED BAR…"} /></Field>
        {mode === "device" && <><Field label="Модель"><Select value={modelId} onChange={(event) => { setModelId(event.target.value); setUnitId(""); }} options={[{ value: "", label: "— без модели —" }, ...deviceModels.map((model) => ({ value: model.id, label: model.name }))]} /></Field><Field label="Единица проекта"><Select value={unitId} onChange={(event) => setUnitId(event.target.value)} options={[{ value: "", label: "— без единицы —" }, ...units.filter((unit) => !modelId || unit.modelId === modelId).map((unit) => ({ value: unit.id, label: unitLabel(unit) }))]} /></Field></>}
        {mode === "power" && <><NumberField label="Количество розеток" value={sourceOutlets} onChange={setSourceOutlets} /><NumberField label="Макс. мощность, Вт" value={sourcePower} onChange={setSourcePower} /><Field label="Линия / автомат"><Input value={sourceCircuit} onChange={(event) => setSourceCircuit(event.target.value)} /></Field></>}
        {mode === "cable" && <><Field label="От"><Select value={fromId} onChange={(event) => setFromId(event.target.value)} options={[{ value: "", label: "Выберите…" }, ...devices.map((element) => ({ value: element.id, label: element.label || element.id.slice(0, 6) }))]} /></Field><Field label="К"><Select value={toId} onChange={(event) => setToId(event.target.value)} options={[{ value: "", label: "Выберите…" }, ...devices.map((element) => ({ value: element.id, label: element.label || element.id.slice(0, 6) }))]} /></Field><Field label="Конкретный кабель / удлинитель"><Select value={modelId} onChange={(event) => setModelId(event.target.value)} options={[{ value: "", label: "— указать только линию —" }, ...cableModels.map((model) => { const attrs = cableAttrs(model); return { value: model.id, label: `${model.name}${attrs ? ` · ${attrs.lengthM} м · ${attrs.sideBQty} вых.` : ""}` }; })]} /></Field><NumberField label="Требуемая длина, м" value={lengthM} onChange={setLengthM} /><NumberField label="Количество" value={quantity} onChange={setQuantity} /></>}
      </div>
      {mode === "device" && <Button block disabled={pending} onClick={addDevice}>Поставить в центр сцены</Button>}
      {mode === "power" && <Button block disabled={pending || numeric(sourceOutlets, 0) < 1 || numeric(sourcePower, 0) < 1} onClick={addPower}>Добавить точку питания</Button>}
      {mode === "cable" && <Button block disabled={pending || !fromId || !toId || fromId === toId} onClick={addCable}>Соединить</Button>}
    </Card>
  );
}

function NumberField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <Field label={label}><Input type="number" min="0" step="1" value={value} onChange={(event) => onChange(event.target.value)} /></Field>;
}

function attrsToDraft(attrs: Plans.PlanElementAttrs | null): Record<string, string> {
  const keys: (keyof Plans.PlanElementAttrs)[] = ["note", "dmxMode", "modelName", "dmxUniverse", "dmxAddress", "dmxChannels", "powerW", "requiredOutlets", "availableOutlets", "voltage", "maxPowerW", "circuit", "cableLengthM", "cableQuantity"];
  return Object.fromEntries(keys.map((key) => [key, attrs?.[key] == null ? "" : String(attrs[key])]));
}

function draftToAttrs(draft: Record<string, string>): Plans.PlanElementAttrs {
  const numericKeys = new Set(["dmxUniverse", "dmxAddress", "dmxChannels", "powerW", "requiredOutlets", "availableOutlets", "voltage", "maxPowerW", "cableLengthM", "cableQuantity"]);
  const result: Plans.PlanElementAttrs = {};
  for (const [key, raw] of Object.entries(draft)) {
    const value = raw.trim();
    if (!value) continue;
    result[key] = numericKeys.has(key) ? Number(value) : value;
  }
  return result;
}

function numeric(value: string, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function optionalPositive(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}
