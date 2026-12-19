import {useMemo, useRef, useState} from "react";
import {useMutation,useQueryClient} from "@tanstack/react-query";
import {Plans} from "@sever/contracts";
import {api} from "../../lib/api.ts";
import "./zones.css";

export function useCanvasZone(plan?:Plans.PlanDTO|null){
  const [id,select]=useState("main");
  const data=useMemo(()=>plan?Plans.zoneView(plan,id):null,[plan,id]);
  return {data,select};
}

export function ZonePicker({plan,select,manage}:{plan:Plans.PlanDTO;select:(id:string)=>void;manage:boolean}){
  const zones=Plans.zonesOf(plan);
  const modal=useRef<HTMLDialogElement>(null);
  const [adding,add]=useState(false);
  const qc=useQueryClient();
  const change=useMutation({
    mutationFn:(input:Plans.ZoneChange)=>api.post<Plans.PlanDTO>("/api/plans/"+plan.id+"/zones",input),
    onSuccess:(next,input)=>{
      qc.setQueryData(["plans","current",plan.projectId],{...next,canMount:plan.canMount});
      qc.invalidateQueries({queryKey:["plans","versions",plan.projectId]});
      if(input.action==="add") select(Plans.zonesOf(next).at(-1)!.id);
      if(input.action==="delete") select("main");
      modal.current?.close();
    }
  });
  function open(create:boolean){
    modal.current?.querySelector("form")?.reset();
    change.reset();
    add(create);
    modal.current?.showModal();
  }
  if(!manage && zones.length===1) return null;
  return <div className="plan-zones">
    <select aria-label="Зона схемы" value={plan.zoneId} onChange={e=>select(e.target.value)}>
      {zones.map(z=><option key={z.id} value={z.id}>{z.name}</option>)}
    </select>
    {manage && <>
      <button type="button" onClick={()=>open(true)}>+ Зона</button>
      <button type="button" aria-label="Изменить зону" onClick={()=>open(false)}>•••</button>
      <dialog className="plan-files" ref={modal} onCancel={e=>{if(change.isPending)e.preventDefault()}}>
        <form key={String(adding)+plan.zoneId+plan.name+plan.stageW+":"+plan.stageH} onSubmit={e=>{
          e.preventDefault();
          const form=new FormData(e.currentTarget);
          const values={name:String(form.get("name")).trim(),stageW:Number(form.get("stageW")),stageH:Number(form.get("stageH"))};
          if(values.name) change.mutate(adding?{action:"add",...values}:{action:"edit",id:plan.zoneId!,...values});
        }}>
          <strong>{adding?"Новая зона":"Изменить зону"}</strong>
          <label>Название<input required maxLength={120} name="name" defaultValue={adding?"":plan.name}/></label>
          {(["stageW","stageH"] as const).map(k=><label key={k}>{k==="stageW"?"Ширина":"Глубина"}, см
            <input required type="number" min={1} max={9999999} name={k} readOnly={!adding && !!plan.baseVersion} defaultValue={plan[k]}/>
          </label>)}
          {!adding && plan.baseVersion && <small>Размеры закреплены основой v{plan.baseVersion}</small>}
          {change.error && <p role="alert">{change.error.message}</p>}
          <button disabled={change.isPending} className="plan-file-button primary">{adding?"Добавить":"Сохранить"}</button>
          {!adding && zones.length>1 && <button type="button" disabled={change.isPending} onClick={()=>{
            if(confirm("Удалить зону «"+plan.name+"» и все её элементы из этой версии?")) change.mutate({action:"delete",id:plan.zoneId!});
          }}>Удалить зону</button>}
          <button type="button" disabled={change.isPending} onClick={()=>modal.current?.close()}>Отмена</button>
        </form>
      </dialog>
    </>}
  </div>;
}
