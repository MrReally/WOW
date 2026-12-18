import { useState } from "react";
import { PLAN_LAYERS, Plans, type Venues } from "@sever/contracts";
import { StageCanvas } from "./StageCanvas.tsx";
import { ElementInspector } from "./StagePlanPage.tsx";
import { useVenuePreview, useVenueHistory, useVenueWrite } from "./hooks.ts";
import { readPlan } from "./planFile.ts";
import "./venue-plan.css";

type FilePlan = Plans.PlanFile;
const tools = {wall:"Стена",zone:"Вход",column:"Колонна",window:"Окно",stairs:"Лестница",power:"Розетка"};
function Canvas({file,change}:{file:FilePlan;change?:(file:FilePlan)=>void}) {
  const [id,select] = useState<string|null>(null);
  const elements = file.elements.map(e => ({
    rotation:0,w:null,h:null,fromId:null,toId:null,modelId:null,unitId:null,attrs:null,
    planId:"draft",createdAt:"",...e
  }));
  const plan = {...file,elements,id:"draft",projectId:"",venueId:null,isCurrent:false,version:0,createdAt:""};
  const selected = elements.find(e=>e.id===id);
  function patch(key:string, input:Plans.UpdateElementInput) {
    const {unitId,fromId,toId,modelId,w,h,...props} = input;
    change?.({...file,elements:file.elements.map(e=>e.id!==key ? e : {...e,...props,
      ...(w !== undefined && {w:w ?? undefined}), ...(h !== undefined && {h:h ?? undefined})})});
  }
  function add(symbol:string,label:string) {
    const key = crypto.randomUUID();
    const power = symbol==="power";
    change?.({...file,elements:[...file.elements,{
      id:key,label,kind:power?"power":"label",layer:power?"power":"light",
      x:Math.floor(file.stageW/2),y:Math.floor(file.stageH/2),
      ...(power?{attrs:{availableOutlets:1,voltage:230}}:{
        w:Math.min(file.stageW,120),h:Math.min(file.stageH,symbol==="wall"?8:40),attrs:{symbol}})
    }]});
    select(key);
  }
  return <>
    {change && <div className="venue-tools">
      {(["stageW","stageH"] as const).map(k=><label key={k}>{k==="stageW"?"Ширина":"Глубина"}, см
        <input type="number" min="1" value={file[k] || ""} onChange={e=>change({...file,[k]:Number(e.target.value)})}/></label>)}
      {Object.entries(tools).map(([symbol,label])=><button key={symbol} onClick={()=>add(symbol,label)}>+ {label}</button>)}
    </div>}
    <div className="venue-workspace">
      <div className="venue-map">{file.stageW>0 && file.stageH>0 && <StageCanvas plan={plan} elements={elements} models={[]} visible={new Set(PLAN_LAYERS)}
        editable={!!change} selectedId={id} onSelect={select} onDrag={(key,x,y)=>patch(key,{x:Math.round(x),y:Math.round(y)})} onDrop={()=>{}}/>}</div>
      {selected && change && <div>
        {(["x","y"] as const).map(k=><label key={k}>{k.toUpperCase()} <input type="number" value={selected[k]} onChange={e=>patch(selected.id,{[k]:Number(e.target.value)})}/></label>)}
        <ElementInspector venueMode key={selected.id} element={selected} elements={elements} models={[]} units={[]} editable saving={false}
          onSave={input=>{patch(selected.id,input);select(null)}} onDelete={()=>{change({...file,elements:file.elements.filter(e=>e.id!==id)});select(null)}}/>
      </div>}
    </div>
  </>;
}

export function VenuePreview({plan,venueId,close}:{plan:Plans.PlanDTO;venueId:string;close:(success:boolean)=>void}) {
  const [source] = useState(()=>Plans.venueCopy(Plans.portablePlan({...plan,elements:plan.elements.filter(e=>!e.unitId)})));
  const [excluded,exclude] = useState<string[]>([]);
  const file = {...source,elements:source.elements.filter(e=>!excluded.includes(e.id))};
  const save = useVenueWrite(venueId);
  return <section className="venue-editor">
    <strong>Предпросмотр плана площадки</strong>
    <p>{file.stageW} × {file.stageH} см · объектов {file.elements.length} · исключено {plan.elements.length-file.elements.length}</p>
    {!file.elements.length && <p>Нет объектов площадки для сохранения.</p>}
    <Canvas file={file}/>
    <details><summary>Состав копии</summary>
      <p>Снимите отметки с временных объектов.</p>
      {source.elements.map(e=><label className="venue-choice" key={e.id}>
        <input type="checkbox" disabled={save.isPending} checked={!excluded.includes(e.id)}
          onChange={event=>exclude(event.target.checked ? excluded.filter(id=>id!==e.id) : [...excluded,e.id])}/>
        {e.label} · {e.x}, {e.y} {e.attrs?.circuit}
      </label>)}
    </details>
    {save.error && <p role="alert">{save.error.message}</p>}
    <div className="venue-tools"><button disabled={save.isPending || !file.elements.length} onClick={()=>save.mutate(file,{onSuccess:()=>close(true)})}>Сохранить новую версию</button>
    <button disabled={save.isPending} onClick={()=>close(false)}>Отмена</button></div>
  </section>;
}

export function VenuePlans({venue,edit}:{venue:Venues.VenueDTO;edit:boolean}) {
  const savePreview = useVenuePreview();
  const history = useVenueHistory(venue.id);
  const save = useVenueWrite(venue.id);
  const [draft,set] = useState<FilePlan>();
  const [error,report] = useState("");
  const latest = history.data?.[0];
  const file = draft ?? latest?.file;
  const failure = error || save.error?.message || history.error?.message;
  return <section className="venue-editor">
    <h2>План площадки {latest && "· v"+latest.version}</h2>
    {failure && <p role="alert">{failure}</p>}
    {edit && <div className="venue-tools">
      {!draft && <button disabled={!history.isSuccess || savePreview.isPending} onClick={()=>set(latest?.file ?? {format:"sever.plan.v1",name:venue.name,
        stageW:Math.round((venue.widthM||10)*100),stageH:Math.round((venue.depthM||8)*100),elements:[]})}>{latest?"Изменить план":"Создать план"}</button>}
      {!draft && <label>Импорт .sever.json <input type="file" disabled={savePreview.isPending} accept=".json" onChange={async e=>{
        const source=e.target.files?.[0]; e.target.value="";
        if (!source) return;
        try {
          const value=await savePreview.mutateAsync(await readPlan(source));
          if (!value.elements.length) throw Error("Нет объектов площадки");
          report(""); set(value);
        } catch(err) {report((err as Error).message)}
      }}/></label>}
      {draft && <><button disabled={!draft.elements.length || save.isPending} onClick={()=>save.mutate(draft,{onSuccess:()=>set(undefined)})}>Сохранить новую версию</button>
      <button disabled={save.isPending} onClick={()=>set(undefined)}>Отмена</button></>}
    </div>}
    {draft && <p>Черновик · перетащите объект или задайте координаты. Примените изменения свойств перед сохранением версии.</p>}
    {file && <Canvas key={draft?"draft":"saved"} file={file} change={draft?set:undefined}/>}
    {!draft && history.data?.map(v=><div className="venue-tools" key={v.version}>
      <strong>v{v.version} · {new Date(v.createdAt).toLocaleString("ru")}</strong>
      <span>{v.file.stageW} × {v.file.stageH} см · {v.file.elements.length} объектов</span>
      {edit && latest!==v && <button disabled={save.isPending} onClick={()=>confirm("Восстановить v"+v.version+" как новую версию?") && save.mutate(v.file)}>Восстановить</button>}
      {edit && <button disabled={save.isPending} onClick={()=>confirm("Удалить только версию v"+v.version+"? Схемы мероприятий сохранятся.") && save.mutate(v.version)}>Удалить версию</button>}
    </div>)}
  </section>;
}
