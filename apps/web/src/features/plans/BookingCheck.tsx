import { AppSettings } from "@sever/contracts";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { Equipment, Plans, Projects } from "@sever/contracts";
import { api } from "../../lib/api.ts";
import { useProject, useReservationAvailability } from "../projects/hooks.ts";
import { bookingPeriods, reconcile } from "./reconcile.ts";
import "./booking-check.css";

type Period = ReturnType<typeof bookingPeriods>[number];
const date = (value:string) => new Date(value).toLocaleString("ru-RU",{dateStyle:"short",timeStyle:"short",timeZone:AppSettings.SEVER_TIME_ZONE});

function Shortage({projectId,model,qty,period:p}:{projectId:string;model:Equipment.EquipmentModelDTO;qty:number;period:Period}) {
  const [choice, choose]=useState("");
  const [explain,show]=useState(false);
  const row=p.choices.length===1?p.choices[0]:p.choices.find(r=>r.id===choice);
  const start=p.startsAt??"",end=p.endsAt??"";
  const stock=useReservationAvailability(model.id,start,end,true,20000);
  const qc=useQueryClient();
  const mutation=useMutation({
    mutationFn:(body:Projects.PlanBookingInput)=>api.post<Projects.ReservationDTO>("/api/reservations/from-plan",body),
    onSettled:async()=>{await Promise.all(["projects","apex"].map(key=>qc.invalidateQueries({queryKey:[key]})));},
  });
  const free=stock.data?.free;
  const low=free!=null && free<p.missing;
  const warning="Нужно ещё "+p.missing+", свободно "+free+", не хватает "+(p.missing-(free??0));
  return <div className="booking-row">
    <strong>{model.name}</strong> · на схеме {qty}, забронировано {p.total}
    {start && end ? <>
      <small>{date(start)} — {date(end)} · Белград</small>
      {p.choices.length>1 && <select aria-label="Строка брони" value={choice} onChange={e=>choose(e.target.value)}>
        <option value="">Выберите строку</option>
        {p.choices.map(r=><option key={r.id} value={r.id}>× {r.qty} · {r.id.slice(0,6)}</option>)}
      </select>}
      {!p.create && !p.choices.length ? <small>Измените количество комплекта в бронях</small> :
        <button disabled={mutation.isPending || !stock.data || stock.isError || low || (!row && !p.create)}
          onClick={()=>mutation.mutate({projectId,modelId:model.id,reservationId:row?.id??null,
            startsAt:start,endsAt:end,expectedTotal:p.total,expectedQty:row?.qty??0,add:p.missing})}>
          {p.create?"Создать бронь":"Добавить"} +{p.missing}
        </button>}
      {low ? <span className="booking-warning">
        <button aria-label={warning} aria-expanded={explain} onClick={()=>show(!explain)} onBlur={()=>show(false)}>!</button>
        <span role="tooltip" data-open={explain}>{warning}</span>
      </span> : <small>{stock.isError?"Не удалось проверить остаток":free!=null?"Свободно "+free:"Проверка…"}</small>}
      {mutation.error && <small role="alert">{mutation.error.message}</small>}
    </> : <small>Укажите период в проекте или брони</small>}
  </div>;
}

export function BookingCheck({plan,models}:{plan:Plans.PlanDTO;models:Equipment.EquipmentModelDTO[]}) {
  const id=plan.projectId;
  const project=useProject(id);
  const rows=useQuery({queryKey:["projects","reservations",id],refetchInterval:20000,
    queryFn:()=>api.get<Projects.ReservationDTO[]>("/api/projects/"+id+"/reservations")});
  if (rows.isError || project.isError) return <small>Сверка недоступна. Обновите данные проекта.</small>;
  if (!project.data || !rows.data) return null;
  const {needs,unresolved}=reconcile(plan.elements,models);
  const gaps=needs.flatMap(n=>bookingPeriods(rows.data,n.model.id,n.qty,project.data).map(period=>({...n,period})));
  if (!gaps.length && !unresolved.length) return null;
  return <details className="booking-check">
    <summary>Чего не хватает · {gaps.length} {unresolved.length>0 && " · Уточнить "+unresolved.length}</summary>
    {gaps.map(g=><Shortage key={g.model.id+g.period.key} projectId={id} {...g}/>)}
    {unresolved.map(([name,n])=><div className="booking-row" key={name}>{name} × {n} · уточните модель</div>)}
  </details>;
}
