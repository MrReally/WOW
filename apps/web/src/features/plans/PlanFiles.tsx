import { StageCanvas } from "./StageCanvas.tsx";
import { defaultPlotLayers } from "./plotLayers.ts";
import { useEffect, useRef, useState } from "react";
import { Plans, type Equipment } from "@sever/contracts";
import { VenuePreview } from "./VenuePlans.tsx";
import { useProjectVenue, useCreatePlan, usePlanFiles } from "./hooks.ts";
import { downloadPlan, portablePlan, readPlan, template } from "./planFile.ts";
import "./plan-files.css";

export function PlanFiles({ projectId, plan, canUpdate,snapshot,models=[] }: { models?:Equipment.EquipmentModelDTO[]; snapshot?:Plans.PlanDTO|null; canUpdate?: boolean; projectId: string; plan: Plans.PlanDTO | null }) {
  const [showPreview,toggle] = useState(false);
  const [saved,setSaved] = useState(false);
  const venue = useProjectVenue(projectId);
  const current = venue.data?.current;
  const venueId = venue.data?.venueId;
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<Plans.PlanFile>();
  const [error, setError] = useState("");
  const {catalog,preview,delivery,telegram}=usePlanFiles();
  const availabilityWindow=telegram?delivery.data?.availabilityWindow:catalog.data?.availabilityWindow;
  const generation=useRef(0);
  const [checked,setChecked]=useState<Plans.ImportCheck>();
  const [reading,setReading]=useState(false);
  const resetSelection=()=>{
    generation.current++;
    setFile(undefined);
    setChecked(undefined);
    setReading(false);
    setError("");
    preview.reset();
  };
  useEffect(()=>()=>{generation.current++},[]);
  const summary=useRef<HTMLParagraphElement>(null);
  useEffect(()=>{
    if(checked) summary.current?.scrollIntoView?.({block:"start"});
  },[checked]);
  const sending = telegram && delivery.isPending;
  function deliver(document: Plans.DocumentRequest) {
    if (telegram) {
      if (!sending) delivery.mutate(document);
      return;
    }
    if (document.kind === "catalog") {
      catalog.mutate(projectId,{onSuccess:data=>downloadPlan(data,"catalog")});
    } else if (document.kind === "template") {
      downloadPlan(template,"template");
    } else if (document.kind==="venue" && plan?.baseVersion) {
      downloadPlan(Plans.pinnedFloor(plan),"venue");
    } else if (document.kind==="venue" && current) {
      downloadPlan(current.file,"venue");
    } else if (plan) {
      downloadPlan(portablePlan(plan),"stage");
    }
  }
  const create = useCreatePlan(projectId);
  return <>
    <button type="button" className="plan-file-button" onClick={() => { resetSelection(); if (telegram && !sending) delivery.reset(); dialog.current?.showModal(); }}>Импорт / экспорт</button>
    <dialog className="plan-files" ref={dialog} aria-label="Файлы схемы"
      onCancel={event => { if (create.isPending) event.preventDefault(); else resetSelection(); }}
      onClose={() => { if(!dialog.current?.open){toggle(false); setSaved(false); resetSelection();} }}>
      {showPreview && plan && venueId ? <VenuePreview snapshot={snapshot} plan={plan} venueId={venueId} close={success=>{toggle(false);setSaved(success)}}/> : <>
      {saved && <p role="status">Новая версия площадки сохранена. Основа мероприятия не изменилась.</p>}
      <strong>Схема · .sever.json</strong>
      <p>Шаблон расстановки и каталог моделей с режимами DMX скачиваются отдельно. Закреплённая основа доступна только для чтения.</p>
      {plan && <p>Зона «{plan.name}». Остальные зоны сохранятся.</p>}
      <p>Импорт создаст новую текущую версию. Прежние версии сохранятся. Модели сохраняются без инвентарных номеров. Брони не меняются.</p>
      <button type="button" className="plan-file-button" disabled={sending} onClick={() => deliver({kind:"template"})}>Скачать шаблон</button>
      <button type="button" className="plan-file-button" disabled={sending || catalog.isPending}
        onClick={()=>deliver({kind:"catalog",projectId})}>Скачать каталог для схемы</button>
      {venue.error && <p role="alert">{venue.error.message}</p>}
      {venue.data && <p>{!venueId?"Площадка не выбрана":!current?"У площадки пока нет плана":"План площадки · v"+current.version}
        {plan?.baseVersion && " · Закреплена основа v"+plan.baseVersion}</p>}
      {plan?.baseVersion ? <button className="plan-file-button" disabled={sending} onClick={()=>deliver({kind:"venue",projectId,planId:plan.id,zoneId:plan.zoneId})}>Скачать план площадки</button>
        : current && venueId && <button className="plan-file-button" disabled={sending} onClick={()=>deliver({kind:"venue",venueId,version:current.version})}>Скачать план площадки</button>}
      {canUpdate && plan && venueId && (!plan.venueId || plan.venueId===venueId) && <button className="plan-file-button" onClick={()=>toggle(true)}>Обновить план площадки из мероприятия</button>}
      {availabilityWindow && availabilityWindow.status!=="forecast" &&
        <p role="status">Каталог без расчёта доступности. Проверьте даты и статус проекта.</p>}
      {catalog.error && <p role="alert">{catalog.error.message}</p>}
      {!!plan?.elements.length && <button type="button" className="plan-file-button" disabled={sending} onClick={() => deliver({kind:"stage",projectId,planId:plan.id,zoneId:plan.zoneId})}>Экспорт схемы</button>}
      {telegram && <p aria-live="polite" role={delivery.error ? "alert" : "status"}>
        {sending ? "Отправляем документ в личный чат…" : delivery.error ?
          ("status" in delivery.error ? delivery.error.message : "Не удалось подтвердить отправку. Проверьте личный чат с ботом.") :
          delivery.data ? delivery.data.filename + " отправлен в личный чат с ботом" :
          "Файлы придут в личный чат с ботом"}
      </p>}
      <input ref={input} hidden type="file" accept=".json,application/json" onChange={async event => {
        const selected = event.target.files?.[0];
        event.target.value = "";
        if (!selected) return;
        resetSelection();
        const token=generation.current;
        setReading(true);
        try {
          const parsed=await readPlan(selected);
          if(token!==generation.current) return;
          setFile(parsed);
          const result=await preview.mutateAsync(parsed);
          if(token===generation.current) setChecked(result);
        } catch(e) {
          if(token===generation.current) setError(e instanceof SyntaxError ? "Некорректный JSON" : (e as Error).message);
        } finally {
          if(token===generation.current) setReading(false);
        }
      }} />
      {reading && <p role="status">Читаем и проверяем схему…</p>}
      <button type="button" className="plan-file-button" disabled={create.isPending} onClick={() => input.current?.click()}>Выбрать файл</button>
      {file && <>
        <p ref={summary}>{file.name} · элементов {file.elements.length}</p>
        {file.elements.some(e => e?.kind === "fixture") && <p>
          Без адреса DMX · {file.elements.filter(e => e?.kind === "fixture" && !e.attrs?.dmxAddress).length}
          <br/>Без режима · {file.elements.filter(e => e?.kind === "fixture" && !e.attrs?.dmxMode && !e.attrs?.mode).length}
        </p>}
        {checked && <>
          {!checked.errors.length && <ImportPreview file={file} models={models}/>}
          <p>Сопоставлено с каталогом · {checked.matched}</p>
          {checked.errors.map((msg,i)=><p role="alert" key={i}>{msg}</p>)}
          {!!checked.warnings.length && <details><summary>Предупреждения · {checked.warnings.length}</summary>
            {checked.warnings.map((msg,i)=><p key={i}>{msg}</p>)}</details>}
        </>}
        <button type="button" className="plan-file-button primary" disabled={create.isPending || !checked || !!checked.errors.length}
          onClick={() => create.mutate({ file,planId:plan?.id,zoneId:plan?.zoneId }, {
            onSuccess: () => dialog.current?.close(),
            onError: e => setError(e.message),
          })}>{create.isPending ? "Импорт…" : "Импортировать как новую версию"}</button>
      </>}
      {error && <p role="alert">{error}</p>}
      <button type="button" className="plan-file-button" disabled={create.isPending} onClick={() => {resetSelection(); dialog.current?.close()}}>Закрыть</button>
      </>}
    </dialog>
  </>;
}

function ImportPreview({file,models}:{file:Plans.PlanFile;models:Equipment.EquipmentModelDTO[]}){
  const elements=file.elements.map(e=>({
    planId:"preview",createdAt:"",rotation:0,w:null,h:null,modelId:null,unitId:null,
    fromId:null,toId:null,attrs:null,...e
  }));
  const plan={...file,createdAt:"",id:"preview",venueId:null,projectId:"",version:0,isCurrent:false,elements};
  const links=elements.filter(e=>e.kind==="cable");
  const quantity=links.reduce((n,e)=>n+(e.attrs?.cableQuantity??1),0);
  return <div className="import-preview">
    <p>Приборы · {elements.filter(e=>e.kind==="fixture").length} · Связи · {links.length} · Кабели · {quantity}</p>
    <StageCanvas preview plan={plan} elements={elements} models={models} visible={defaultPlotLayers()} editable={false}
      selectedId={null} onDrag={()=>{}} onDrop={()=>{}} onSelect={()=>{}}/>
  </div>;
}
