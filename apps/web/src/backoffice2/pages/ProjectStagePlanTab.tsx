import {useCanvasZone,ZonePicker} from "../../features/plans/ZonePicker.tsx";
import { BookingCheck } from "../../features/plans/BookingCheck.tsx";
import { PlanFiles } from "../../features/plans/PlanFiles.tsx";
import { useEffect, useMemo, useState } from "react";
import { Plans, type Projects } from "@sever/contracts";
import { PlotFilters } from "../../features/plans/PlotFilters.tsx";
import { plotLayer, defaultPlotLayers, togglePlotFilter } from "../../features/plans/plotLayers.ts";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { AddElementPanel, ElementInspector, PlanHealth } from "../../features/plans/StagePlanPage.tsx";
import { StageCanvas } from "../../features/plans/StageCanvas.tsx";
import { useAddElement, useCleanupPlanOrphans, useCreatePlan, useCurrentPlan, useDeleteElement, useMoveElements, useNewVersion, usePlanById, usePlanOrphans, usePlanVersions, useProjectModels, useSetCurrentPlan, useUpdateElement } from "../../features/plans/hooks.ts";
import { calculatePower, elementLabel, findDmxConflicts, LAYER_LABEL, stageSymbol } from "../../features/plans/planUtils.ts";
import { rotatedBy, unitCandidateLabel, useProjectPlanUnits } from "../hooks/stagePlan.ts";
import { Button, Card, Segmented } from "../ui/index.tsx";
import "./project-stage-plan.css";



export function ProjectStagePlanTab({ project }: { project: Projects.ProjectDTO }) {
  const { t } = useI18n();
  const { can } = useSession();
  const canView = can("plans.view") || can("plans.manage") || can("operations.view");
  const canManage = can("plans.manage");
  const projectId = project.id;
  const plan = useCurrentPlan(projectId);
  const versions = usePlanVersions(projectId);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const selectedPlan = usePlanById(selectedPlanId && selectedPlanId !== plan.data?.id ? selectedPlanId : null);
  const modelsQuery = useProjectModels();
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
  const [planName, setPlanName] = useState(t("bo2.plan.defaultName"));
  const [orphanSelection, setOrphanSelection] = useState<string[]>([]);
  const displayedPlan = selectedPlan.data ?? plan.data;
  const orphans = usePlanOrphans(displayedPlan?.id ?? null);
  const viewingCurrent = displayedPlan?.isCurrent === true;
  const {data,select}=useCanvasZone(displayedPlan);
  const models = modelsQuery.data ?? [];
  const elements = useMemo(() => (data ? (editMode ? data.elements : Plans.outletView(data)) : []).map(element => drag[element.id] ? { ...element, ...drag[element.id] } : element), [data, drag, editMode]);
  const { candidates } = useProjectPlanUnits(projectId, displayedPlan?.elements ?? []);
  const units = useMemo(() => candidates.map(candidate => candidate.unit), [candidates]);
  const labels = useMemo(() => new Map(candidates.map(candidate => [candidate.unit.id, { full: unitCandidateLabel(candidate), own: unitCandidateLabel(candidate, false) }])), [candidates]);
  // "Already on the plan" is a hint for choosing; the element that owns the unit shows it plainly.
  const unitLabelFor = (ownUnitId: string | null) => (unit: { id: string; assetTag: string }) => { const entry = labels.get(unit.id); return entry ? (unit.id === ownUnitId ? entry.own : entry.full) : unit.assetTag; };
  const unitLabel = unitLabelFor(null);
  // The add form should not offer a unit twice; the inspector keeps the unit it already points at.
  const freeUnits = useMemo(() => candidates.filter(candidate => !candidate.placed).map(candidate => candidate.unit), [candidates]);
  const selected = elements.find(element => element.id === selectedId && !(editMode && element.locked)) ?? null;
  const conflicts = useMemo(() => findDmxConflicts(elements), [elements]);
  const healthElements = useMemo(() => editMode && data ? Plans.outletView(data) : elements, [editMode, data, elements]);
  const power = useMemo(() => calculatePower(healthElements, models), [healthElements, models]);
  const modelOf = (id: string | null) => models.find(model => model.id === id);

  useEffect(() => { if (!canManage || !viewingCurrent) setEditMode(false); }, [canManage, viewingCurrent]);
  useEffect(() => { if (selectedId && !elements.some(element => element.id === selectedId)) setSelectedId(null); }, [elements, selectedId]);
  useEffect(() => { const available = new Set((orphans.data ?? []).map(item => item.elementId)); setOrphanSelection(current => { const next = current.filter(id => available.has(id)); return next.length === current.length && next.every((id, index) => id === current[index]) ? current : next; }); }, [orphans.data]);

  if (!canView) return <div className="bo2-project-tab"><p>{t("bo2.est.noAccess")}</p></div>;
  if (plan.isLoading || modelsQuery.isLoading || selectedPlan.isLoading) return <div className="bo2-project-tab"><p>{t("bo2.est.loading")}</p></div>;
  if (plan.isError || modelsQuery.isError || selectedPlan.isError) return <div className="bo2-project-tab"><p>{t("bo2.plan.loadFailed")}</p></div>;
  const files = canManage && viewingCurrent && <PlanFiles models={models} canUpdate={can("venues.manage")} key={projectId+data?.id+data?.zoneId} snapshot={displayedPlan} projectId={projectId} plan={data ?? null} />;
  if (!data) return <div className="bo2-plan-empty"><h2>{t("bo2.plan.empty")}</h2>{files}{canManage ? <div><input aria-label={t("bo2.plan.name")} value={planName} maxLength={120} onChange={event => setPlanName(event.target.value)} /><Button variant="primary" disabled={!planName.trim() || createPlan.isPending} onClick={() => createPlan.mutate({ name: planName.trim() })}>{t("bo2.plan.create")}</Button></div> : null}</div>;


  const remove = (id: string) => { const element = elements.find(item => item.id === id); if (element && confirm(`Удалить «${elementLabel(element, modelOf(element.modelId))}»? Связанные линии тоже будут удалены.`)) deleteElement.mutate(id); };

  const symbol = selected ? stageSymbol(modelOf(selected.modelId)) : null;
  const unitOf = selected?.unitId ? units.find(unit => unit.id === selected.unitId) : undefined;

  return <div className="bo2-plan">
    <ZonePicker key={"picker"+data.id+data.zoneId} plan={data} manage={canManage} select={select}/>
      <div className="bo2-plan-bar">
      <div className="bo2-plan-versions" role="tablist" aria-label={t("bo2.plan.versions")}>{(versions.data ?? []).map(version => <button type="button" role="tab" key={version.id} aria-selected={version.id === displayedPlan?.id} disabled={selectedPlan.isFetching} title={version.isCurrent ? t("bo2.plan.current") : "Просмотреть без активации"} onClick={() => setSelectedPlanId(version.id)}>{version.version ? `v${version.version}` : version.id}{version.isCurrent ? ` · ${t("bo2.plan.current")}` : ""}</button>)}</div>
      <span className="bo2-plan-spacer" />
      {canManage && !viewingCurrent && displayedPlan && <Button variant="ghost" disabled={setCurrent.isPending} onClick={() => setCurrent.mutate(displayedPlan.id, { onSuccess: () => setSelectedPlanId(null) })}>Сделать текущей</Button>}
      {files}
      {canManage && viewingCurrent && <Segmented label={t("bo2.plan.mode")} value={editMode ? "edit" : "view"} onChange={value => setEditMode(value === "edit")} options={[{ value: "view", label: t("bo2.plan.view") }, { value: "edit", label: t("bo2.plan.edit") }]} />}
      {canManage && viewingCurrent && <Button variant="primary" disabled={newVersion.isPending} onClick={() => newVersion.mutate(data.id)}>{t("bo2.plan.saveVersion")}</Button>}
    </div>
    <div className="bo2-plan-bar bo2-plan-bar--layers">
      <span className="bo2-plan-label">{t("bo2.plan.layers")}</span>
      <PlotFilters elements={elements} visible={visible} toggle={layers => setVisible(current => togglePlotFilter(current, layers))} />
    </div>
    {canManage && viewingCurrent && orphans.isError && <p role="alert" className="bo2-plan-hint">Не удалось проверить осиротевшие линии. <button type="button" onClick={() => void orphans.refetch()}>Повторить</button></p>}
    {canManage && viewingCurrent && (orphans.data?.length ?? 0) > 0 && <Card><strong>Осиротевшие линии: {orphans.data!.length}</strong><p className="bo2-plan-hint">Удаляются только линии с отсутствующей конечной точкой; общие транзитные линии не трогаются. Выберите элементы явно.</p><ul>{orphans.data!.map(orphan => <li key={orphan.elementId}><label><input type="checkbox" checked={orphanSelection.includes(orphan.elementId)} onChange={event => setOrphanSelection(current => event.target.checked ? [...current, orphan.elementId] : current.filter(id => id !== orphan.elementId))} /> {orphan.label || orphan.elementId.slice(0, 8)} · {orphan.reason}</label></li>)}</ul><Button variant="danger" disabled={cleanupOrphans.isPending || orphanSelection.length === 0} onClick={() => { if (confirm(`Удалить выбранные осиротевшие линии: ${orphanSelection.length}?`)) cleanupOrphans.mutate({ planId: displayedPlan!.id, elementIds: orphanSelection }); }}>Удалить выбранные линии ({orphanSelection.length})</Button></Card>}
    <div className="bo2-plan-body">
      <div className="bo2-plan-canvas">
        {!viewingCurrent && <p className="bo2-plan-hint">Старая версия открыта для просмотра. Нажмите «Сделать текущей», чтобы продолжить редактирование.</p>}
        <StageCanvas key={data.id+data.zoneId} plan={data} elements={elements} models={models} visible={visible} editable={editMode} selectedId={selectedId} onSelect={setSelectedId}
          onDrag={(id, x, y) => setDrag(current => ({ ...current, [id]: { x, y } }))}
          onDrop={id => { const element = elements.find(item => item.id === id); if (!element) return; moveElements.mutate({ planId: data.id, items: [{ id, x: element.x, y: element.y, rotation: element.rotation }] }, { onSettled: () => setDrag(current => { const next = { ...current }; delete next[id]; return next; }) }); }} />
        {can("projects.reservation.manage") && <BookingCheck plan={plan.data!} models={models}/>}
        <PlanHealth elements={healthElements} models={models} power={power} conflicts={conflicts} onSelect={setSelectedId} />
      </div>
      <aside className="bo2-plan-side">
        <section aria-label={t("bo2.plan.element")}>
          <h3>{t("bo2.plan.element")}</h3>
          {selected && symbol ? <>
            <strong className="bo2-plan-name">{elementLabel(selected, modelOf(selected.modelId))}</strong>
            <span className="bo2-plan-layer">{t("bo2.plan.layer")} «{plotLayer(selected)==="rig"?"Подвес":plotLayer(selected)==="foh"?"FOH":plotLayer(selected)==="base"?"Архитектура":plotLayer(selected) === "other" ? "Другое" : LAYER_LABEL[selected.layer]}»</span>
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
