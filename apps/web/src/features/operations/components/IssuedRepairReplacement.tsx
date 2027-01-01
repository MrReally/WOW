import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { projectServiceSkipsStage, type Equipment, type Projects } from "@sever/contracts";
import { Button, Card, Field, Input, Loading, Select, Sheet } from "../../../ui-kit/index.ts";
import { useSession } from "../../../app/session.ts";
import { api } from "../../../lib/api.ts";
import { useAllUnits, useEquipmentModels, useOverlappingReservations, useReservations } from "../../projects/hooks.ts";

type Choice={old:Equipment.EquipmentUnitDTO;booking:Projects.ReservationDTO;requestId:string;stage:Projects.ProjectChecklistGroup};
type Confirmed=Projects.ReplaceIssuedRepairInput["confirmed"];
const emptyConfirmed:Confirmed={checked:false,packed:false,picked:false,delivered:false,mounted:false,heldInReserve:false};
const stages=["prep","pickup","delivery","mount","show"];
/** Visible only when exactly a booked, already-failed serial is still linked
 * to the project. Never offer a generic warehouse movement. */
export function IssuedRepairReplacement({project}:{project:Projects.ProjectDTO}) {
  const {can}=useSession();
  const units=useAllUnits(), models=useEquipmentModels(), reservations=useReservations(project.id);
  const qc=useQueryClient();
  const [choice,setChoice]=useState<Choice|null>(null);
  const [next,setNext]=useState("");
  const [reason,setReason]=useState<string|null>(null);
  const [confirmed,setConfirmed]=useState<Confirmed>({...emptyConfirmed});
  const overlap=useOverlappingReservations(choice?.booking??null);
  const repairs=useQuery({queryKey:["equipment","unit",choice?.old.id,"repairs"],enabled:!!choice,queryFn:()=>api.get<Equipment.RepairDTO[]>(`/api/equipment/units/${choice!.old.id}/repairs`)});
  const mutation=useMutation({mutationFn:(body:Omit<Projects.ReplaceIssuedRepairInput,"actorId"|"seesAll"|"projectId">)=>api.post(`/api/projects/${project.id}/replace-issued-repair`,body),onSuccess:async()=>{setChoice(null);await Promise.all([qc.invalidateQueries({queryKey:["projects"]}),qc.invalidateQueries({queryKey:["equipment"]}),qc.invalidateQueries({queryKey:["apex"]}),qc.invalidateQueries({queryKey:["operations"]})]);}});
  if(!can("warehouse.issue")||!can("warehouse.unit.status")||!can("projects.reservation.manage")||!can("operations.view")||!stages.includes(project.operationStage)||project.warehouseTurnoverCompletedAt||!["confirmed","in_progress"].includes(project.status))return null;
  const list=(reservations.data??[]).flatMap(booking=>{
    const model=(models.data??[]).find(m=>m.id===booking.modelId);
    if(!model||model.archivedAt||model.trackingMode!=="serial"||(model.effectiveReservationAssignmentMode??"planning")!=="planning"||booking.kitReservationId||booking.isReserve||!booking.startsAt||!booking.endsAt||booking.resolvedUnitIds.length!==booking.qty)return [];
    return (units.data??[]).filter(u=>booking.resolvedUnitIds.includes(u.id)&&u.currentProjectId===project.id&&u.status==="in_repair"&&!u.archivedAt&&!u.installedVenueId).map(old=>({old,booking}));
  });
  const open=(old:Equipment.EquipmentUnitDTO,booking:Projects.ReservationDTO)=>{mutation.reset();setNext("");setReason(null);setConfirmed({...emptyConfirmed});setChoice({old,booking:{...booking,resolvedUnitIds:[...booking.resolvedUnitIds]},requestId:crypto.randomUUID(),stage:project.operationStage});};
  const close=()=>{if(!mutation.isPending){setChoice(null);mutation.reset();}};
  const stageIndex=stages.indexOf(project.operationStage);
  const showDelivery=stageIndex>=2&&!projectServiceSkipsStage(project.serviceMode,"delivery");
  const showMount=stageIndex>=3&&!projectServiceSkipsStage(project.serviceMode,"mount");
  const candidates=choice&&overlap.isSuccess?(units.data??[]).filter(u=>u.modelId===choice.booking.modelId&&u.status==="in_stock"&&!u.currentProjectId&&!u.archivedAt&&!u.installedVenueId&&!!u.warehouseId&&!choice.booking.resolvedUnitIds.includes(u.id)&&!(reservations.data??[]).some(b=>b.resolvedUnitIds.includes(u.id))&&!(overlap.data??[]).some(b=>b.id!==choice.booking.id&&b.resolvedUnitIds.includes(u.id))):[];
  const openRepairs=repairs.data?.filter(r=>r.status==="open")??[];
  const repairReason=openRepairs.length===1?openRepairs[0]?.problem??"":"";
  const validReason=(reason??repairReason).trim();
  const canSubmit=!!choice&&choice.stage===project.operationStage&&!!validReason&&openRepairs.length===1&&candidates.some(u=>u.id===next)&&confirmed.picked&&(!confirmed.packed||confirmed.checked)&&(stageIndex<=1||confirmed.checked&&confirmed.packed)&&(stageIndex<=2||!showDelivery||confirmed.delivered)&&(stageIndex<=3||!showMount||confirmed.mounted);
  const checks:Array<{key:keyof Confirmed;label:string}>=[{key:"checked",label:"Комплект проверен"},{key:"packed",label:"В зоне забора"},{key:"picked",label:"Новый прибор фактически забран"}];
  if(showDelivery)checks.push({key:"delivered",label:"Новый прибор доставлен"});
  if(showMount)checks.push({key:"mounted",label:"Новый прибор установлен"});
  if(!list.length&&!choice)return null;
  return <>
    <Card>
      {list.map(({old,booking})=><div key={old.id} className="row row--between"><span>{old.assetTag} · В ремонте</span><Button variant="secondary" onClick={()=>open(old,booking)}>Заменить прибор</Button></div>)}
    </Card>
    {choice&&<Sheet open title={`Замена ${choice.old.assetTag}`} onClose={close}>
      <p className="card__subtitle">Неисправный прибор останется в ремонте; смета и остальные приборы не изменятся.</p>
      {repairs.isLoading||overlap.isLoading?<Loading/>:repairs.isError||overlap.isError||openRepairs.length!==1?<p role="alert">Не удалось подтвердить ремонт или доступность. Повторите после обновления.</p>:<>
        <Field label="Исправный прибор"><Select aria-label="Исправный прибор" value={next} onChange={e=>setNext(e.target.value)} options={[{value:"",label:"Выберите прибор"},...candidates.map(u=>({value:u.id,label:u.assetTag}))]}/></Field>
        {candidates.length===0&&<p className="card__subtitle">Свободного прибора этой же модели нет.</p>}
        <Field label="Причина"><Input aria-label="Причина" value={reason??repairReason} onChange={e=>setReason(e.target.value)}/></Field>
        <p className="card__subtitle">Отметьте только то, что фактически сделано с новым прибором:</p>
        <div className="stack">{checks.map(c=><label key={c.key} className="row"><input type="checkbox" checked={confirmed[c.key]} onChange={e=>setConfirmed(prev=>({...prev,[c.key]:e.target.checked}))}/>{c.label}</label>)}</div>
        {mutation.error&&<p role="alert">{String(mutation.error)}</p>}
        <Button block disabled={!canSubmit||mutation.isPending} onClick={()=>mutation.mutate({reservationId:choice.booking.id,modelId:choice.booking.modelId,oldUnitId:choice.old.id,newUnitId:next,requestId:choice.requestId,expectedStage:choice.stage,expectedAssignedIds:choice.booking.resolvedUnitIds,reason:validReason,confirmed})}>Подтвердить замену</Button>
      </>}
      <Button block variant="secondary" disabled={mutation.isPending} onClick={close}>Отмена</Button>
    </Sheet>}
  </>;
}
