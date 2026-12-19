import {useCanvasZone,ZonePicker} from "../../features/plans/ZonePicker.tsx";
import { BookingCheck } from "../../features/plans/BookingCheck.tsx";
import { PlanFiles } from "../../features/plans/PlanFiles.tsx";
import { useEffect, useMemo, useState } from "react";
import type { Plans, Projects } from "@sever/contracts";
import { PLAN_LAYERS } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { AddElementPanel, ElementInspector, PlanHealth } from "../../features/plans/StagePlanPage.tsx";
import { StageCanvas } from "../../features/plans/StageCanvas.tsx";
import { useAddElement, useCreatePlan, useCurrentPlan, useDeleteElement, useMoveElements, useNewVersion, usePlanVersions, useProjectModels, useSetCurrentPlan, useUpdateElement } from "../../features/plans/hooks.ts";
import { calculatePower, elementLabel, findDmxConflicts, LAYER_COLOR, LAYER_LABEL, stageSymbol } from "../../features/plans/planUtils.ts";
import { rotatedBy, unitCandidateLabel, useProjectPlanUnits } from "../hooks/stagePlan.ts";
import { Button, Segmented } from "../ui/index.tsx";
import "./project-stage-plan.css";

type Layer = Plans.PlanLayer;
const PRESETS: { key: string; label: string; layers: Layer[] }[] = [
  { key: "all", label: "bo2.plan.all", layers: PLAN_LAYERS },
  { key: "light", label: "bo2.plan.lightDmx", layers: ["light", "dmx"] },
  { key: "sound", label: "bo2.plan.soundAudio", layers: ["sound", "audio"] },
  { key: "power", label: "bo2.plan.power", layers: ["power"] },
];

export function ProjectStagePlanTab({ project }: { project: Projects.ProjectDTO }) {
  const { t } = useI18n();
  const { can } = useSession();
  const canView = can("plans.view") || can("plans.manage") || can("operations.view");
  const canManage = can("plans.manage");
  const projectId = project.id;
  const plan = useCurrentPlan(projectId);
  const versions = usePlanVersions(projectId);
  const modelsQuery = useProjectModels();
  const createPlan = useCreatePlan(projectId);
  const newVersion = useNewVersion(projectId);
  const setCurrent = useSetCurrentPlan(projectId);
  const addElement = useAddElement(projectId);
  const updateElement = useUpdateElement(projectId);
  const deleteElement = useDeleteElement(projectId);
  const moveElements = useMoveElements(projectId);
  const [editMode, setEditMode] = useState(false);
  const [visible, setVisible] = useState<Set<Layer>>(new Set(PLAN_LAYERS));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drag, setDrag] = useState<Record<string, { x: number; y: number }>>({});
  const [planName, setPlanName] = useState(t("bo2.plan.defaultName"));
  const {data,select}=useCanvasZone(plan.data);
  const models = modelsQuery.data ?? [];
  const elements = useMemo(() => (data?.elements ?? []).map(element => drag[element.id] ? { ...element, ...drag[element.id] } : element), [data, drag]);
  const { candidates } = useProjectPlanUnits(projectId, plan.data?.elements ?? []);
  const units = useMemo(() => candidates.map(candidate => candidate.unit), [candidates]);
  const labels = useMemo(() => new Map(candidates.map(candidate => [candidate.unit.id, { full: unitCandidateLabel(candidate), own: unitCandidateLabel(candidate, false) }])), [candidates]);
  // "Already on the plan" is a hint for choosing; the element that owns the unit shows it plainly.
  const unitLabelFor = (ownUnitId: string | null) => (unit: { id: string; assetTag: string }) => { const entry = labels.get(unit.id); return entry ? (unit.id === ownUnitId ? entry.own : entry.full) : unit.assetTag; };
  const unitLabel = unitLabelFor(null);
  // The add form should not offer a unit twice; the inspector keeps the unit it already points at.
  const freeUnits = useMemo(() => candidates.filter(candidate => !candidate.placed).map(candidate => candidate.unit), [candidates]);
  const selected = elements.find(element => element.id === selectedId && !(editMode && element.locked)) ?? null;
  const conflicts = useMemo(() => findDmxConflicts(elements), [elements]);
  const power = useMemo(() => calculatePower(elements, models), [elements, models]);
  const modelOf = (id: string | null) => models.find(model => model.id === id);

  useEffect(() => { if (!canManage) setEditMode(false); }, [canManage]);
  useEffect(() => { if (selectedId && !elements.some(element => element.id === selectedId)) setSelectedId(null); }, [elements, selectedId]);

  if (!canView) return <div className="bo2-project-tab"><p>{t("bo2.est.noAccess")}</p></div>;
  if (plan.isLoading || modelsQuery.isLoading) return <div className="bo2-project-tab"><p>{t("bo2.est.loading")}</p></div>;
  if (plan.isError || modelsQuery.isError) return <div className="bo2-project-tab"><p>{t("bo2.plan.loadFailed")}</p></div>;
  const files = canManage && <PlanFiles canUpdate={can("venues.manage")} key={projectId+data?.id+data?.zoneId} snapshot={plan.data} projectId={projectId} plan={data ?? null} />;
  if (!data) return <div className="bo2-plan-empty"><h2>{t("bo2.plan.empty")}</h2>{files}{canManage ? <div><input aria-label={t("bo2.plan.name")} value={planName} maxLength={120} onChange={event => setPlanName(event.target.value)} /><Button variant="primary" disabled={!planName.trim() || createPlan.isPending} onClick={() => createPlan.mutate({ name: planName.trim() })}>{t("bo2.plan.create")}</Button></div> : null}</div>;

  const toggle = (layer: Layer) => setVisible(current => { const next = new Set(current); if (next.has(layer)) next.delete(layer); else next.add(layer); return next; });
  const remove = (id: string) => { const element = elements.find(item => item.id === id); if (element && confirm(`Удалить «${elementLabel(element, modelOf(element.modelId))}»? Связанные линии тоже будут удалены.`)) deleteElement.mutate(id); };
  const sameSet = (a: Set<Layer>, b: Layer[]) => a.size === b.length && b.every(layer => a.has(layer));
  const symbol = selected ? stageSymbol(modelOf(selected.modelId)) : null;
  const unitOf = selected?.unitId ? units.find(unit => unit.id === selected.unitId) : undefined;

  return <div className="bo2-plan">
    <ZonePicker key={"picker"+data.id+data.zoneId} plan={data} manage={canManage} select={select}/>
    <div className="bo2-plan-bar">
      <div className="bo2-plan-versions" role="tablist" aria-label={t("bo2.plan.versions")}>{(versions.data ?? []).map(version => <button type="button" role="tab" key={version.id} aria-selected={version.id === data.id} disabled={!canManage || setCurrent.isPending} title={version.isCurrent ? t("bo2.plan.current") : undefined} onClick={() => { if (version.id !== data.id) setCurrent.mutate(version.id); }}>v{version.version}{version.isCurrent ? ` · ${t("bo2.plan.current")}` : ""}</button>)}</div>
      <span className="bo2-plan-spacer" />
      {files}
      {canManage && <Segmented label={t("bo2.plan.mode")} value={editMode ? "edit" : "view"} onChange={value => setEditMode(value === "edit")} options={[{ value: "view", label: t("bo2.plan.view") }, { value: "edit", label: t("bo2.plan.edit") }]} />}
      {canManage && <Button variant="primary" disabled={newVersion.isPending} onClick={() => newVersion.mutate(data.id)}>{t("bo2.plan.saveVersion")}</Button>}
    </div>
    <div className="bo2-plan-bar bo2-plan-bar--layers">
      <span className="bo2-plan-label">{t("bo2.plan.layers")}</span>
      <div className="bo2-plan-presets" role="group" aria-label={t("bo2.plan.layers")}>{PRESETS.map(preset => <button type="button" key={preset.key} aria-pressed={sameSet(visible, preset.layers)} onClick={() => setVisible(new Set(preset.layers))}>{t(preset.label as never)}</button>)}</div>
      <div className="bo2-plan-layers">{PLAN_LAYERS.map(layer => <button type="button" key={layer} aria-pressed={visible.has(layer)} style={{ ["--layer" as string]: LAYER_COLOR[layer] }} onClick={() => toggle(layer)}>{LAYER_LABEL[layer]}</button>)}</div>
    </div>
    <div className="bo2-plan-body">
      <div className="bo2-plan-canvas">
        <StageCanvas key={data.id+data.zoneId} plan={data} elements={elements} models={models} visible={visible} editable={editMode} selectedId={selectedId} onSelect={setSelectedId}
          onDrag={(id, x, y) => setDrag(current => ({ ...current, [id]: { x, y } }))}
          onDrop={id => { const element = elements.find(item => item.id === id); if (!element) return; moveElements.mutate({ planId: data.id, items: [{ id, x: element.x, y: element.y, rotation: element.rotation }] }, { onSettled: () => setDrag(current => { const next = { ...current }; delete next[id]; return next; }) }); }} />
        {can("projects.reservation.manage") && <BookingCheck plan={plan.data!} models={models}/>}
        <PlanHealth elements={elements} models={models} power={power} conflicts={conflicts} onSelect={setSelectedId} />
      </div>
      <aside className="bo2-plan-side">
        <section aria-label={t("bo2.plan.element")}>
          <h3>{t("bo2.plan.element")}</h3>
          {selected && symbol ? <>
            <strong className="bo2-plan-name">{elementLabel(selected, modelOf(selected.modelId))}</strong>
            <span className="bo2-plan-layer">{t("bo2.plan.layer")} «{LAYER_LABEL[selected.layer]}»</span>
            <dl>
              <dt>{t("bo2.plan.position")}</dt><dd>{Math.round(selected.x)} × {Math.round(selected.y)}</dd>
              {selected.kind !== "cable" && <><dt>{t("bo2.plan.size")}</dt><dd>{selected.w ?? symbol.width} × {selected.h ?? symbol.height}</dd></>}
              <dt>{t("bo2.plan.rotation")}</dt><dd>{selected.rotation}°</dd>
              <dt>{t("bo2.plan.link")}</dt><dd>{[modelOf(selected.modelId)?.name, unitOf ? unitLabelFor(selected!.unitId)(unitOf) : null].filter(Boolean).join(" · ") || t("bo2.plan.none")}</dd>
            </dl>
            {editMode && selected.kind !== "cable" && <div className="bo2-plan-actions"><Button small disabled={moveElements.isPending} onClick={() => moveElements.mutate({ planId: data.id, items: [{ id: selected.id, x: selected.x, y: selected.y, rotation: rotatedBy(selected.rotation, 15) }] })}>{t("bo2.plan.rotate")}</Button></div>}
            <ElementInspector key={selected.id} element={selected} elements={elements} models={models} units={units} unitLabel={unitLabelFor(selected.unitId)} editable={editMode} saving={updateElement.isPending}
              onSave={input => updateElement.mutate({ id: selected.id, input })} onDelete={() => remove(selected.id)} />
          </> : <p className="bo2-plan-hint">{t("bo2.plan.selectHint")}</p>}
        </section>
        {editMode && <section aria-label={t("bo2.plan.add")}>
          <AddElementPanel key={"add"+data.id+data.zoneId} plan={data} elements={elements} models={models} units={freeUnits} unitLabel={unitLabel} pending={addElement.isPending} onAdd={input => addElement.mutate({...input,zoneId:data.zoneId})} />
        </section>}
      </aside>
    </div>
  </div>;
}
