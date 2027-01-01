import { planSerialReplacement } from "./serialReplacementPlan.js";
import { one, query, type Sql } from "../../core/db.js";
import { BadRequest, Conflict, NotFound } from "../../core/errors.js";
import type { EquipmentTransactionService } from "../equipment/index.js";
import { assertOperationsProjectScope } from "./projectScope.js";
import { projectServiceSkipsStage, type Equipment, type Projects } from "@sever/contracts";

/** Isolated transactional candidate. The first slice requires a repair already
 * opened on the failed serial. No fake warehouse return or repair closure. */
export async function replaceIssuedRepairSerial(client: Sql, input: Projects.ReplaceIssuedRepairInput, movement: EquipmentTransactionService, issueDocument: (unitId:string)=>Promise<void>) {
  const fingerprint = JSON.stringify({...input, seesAll:undefined, expectedAssignedIds:[...input.expectedAssignedIds].sort()});
  await query(client,"SELECT pg_advisory_xact_lock(hashtextextended($1, 14))",[input.requestId]);
  await query(client,"SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",["projects.allocation:"+input.modelId.toLowerCase()]);
  await query(client,"SELECT pg_advisory_xact_lock(hashtextextended($1, 2))",[input.projectId]);
  const p=await one<{id:string;status:string;operation_stage:Projects.ProjectChecklistGroup;warehouse_turnover_completed_at:Date|null;service_mode:Projects.ProjectServiceMode}>(client,"SELECT * FROM projects.projects WHERE id=$1 FOR NO KEY UPDATE",[input.projectId]);
  if(!p) throw NotFound("project",input.projectId);
  await assertOperationsProjectScope(client,input.projectId,input.actorId,input.seesAll);
  const saved=await one<{same:boolean;result:{assignedIds:string[];requestId:string}}>(client,"SELECT fingerprint=$2::jsonb AS same,result FROM projects.serial_replacement_events WHERE id=$1",[input.requestId,fingerprint]);
  if(saved){
    if(!saved.same)throw Conflict("replacement request already used");
    const booking=await one<{starts_at:Date|null;ends_at:Date|null}>(client,"SELECT starts_at,ends_at FROM projects.reservations WHERE id=$1 AND model_id=$2 AND project_id=$3",[input.reservationId,input.modelId,input.projectId]);
    return {result:saved.result,newlyIssued:[] as Equipment.EquipmentUnitDTO[],window:booking?.starts_at&&booking.ends_at?{modelId:input.modelId,from:booking.starts_at.toISOString(),to:booking.ends_at.toISOString()}:null};
  }
  const booking=await one<{id:string;project_id:string;model_id:string;qty:number;is_reserve:boolean;kit_reservation_id:string|null;starts_at:Date|null;ends_at:Date|null;resolved_unit_ids:string[]}>(client,"SELECT * FROM projects.reservations WHERE id=$1 FOR UPDATE",[input.reservationId]);
  if(!booking || booking.project_id!==input.projectId || booking.model_id!==input.modelId || booking.kit_reservation_id || !booking.starts_at || !booking.ends_at || booking.is_reserve) throw BadRequest("replacement booking unsupported");
  const {model,units,complete}=await movement.lockModelUnitsInTransaction(client,input.modelId,[input.oldUnitId,input.newUnitId]);
  const old=units.find(u=>u.id===input.oldUnitId), next=units.find(u=>u.id===input.newUnitId);
  if(!complete || !model || !old || !next || !next.warehouseId || old.installedVenueId || next.installedVenueId || model.archivedAt || model.trackingMode!=="serial" || (model.effectiveReservationAssignmentMode??"planning")!=="planning") throw Conflict("replacement model or serial unavailable");
  const repairs=await query<{id:string;unit_id:string}>(client,"SELECT id,unit_id FROM equipment.repairs WHERE unit_id=ANY($1::uuid[]) AND status='open'",[[old.id,next.id]]);
  const oldRepairs=repairs.filter(r=>r.unit_id===old.id);
  // The serial's old project link must be backed by a real prior issue, not an assignment alone.
  if(oldRepairs.length!==1 || old.status!=="in_repair" || !await one(client,"SELECT id FROM equipment.journal WHERE unit_id=$1 AND project_id=$2 AND action='issued' LIMIT 1",[old.id,p.id])) throw BadRequest("replacement requires an existing repair and actual issue");
  const assignments=await query<{id:string}>(client,"SELECT id FROM projects.reservations WHERE project_id=$1 AND $2=ANY(resolved_unit_ids)",[p.id,old.id]);
  const otherAssignment=await one(client,"SELECT r.id FROM projects.reservations r JOIN projects.projects p ON p.id=r.project_id WHERE r.id<>$1 AND p.status<>'cancelled' AND $2=ANY(r.resolved_unit_ids) AND (r.project_id=$3 OR r.starts_at IS NULL OR r.ends_at IS NULL OR (r.starts_at<$5 AND r.ends_at>$4)) LIMIT 1",[booking.id,next.id,p.id,booking.starts_at,booking.ends_at]);
  const priorNew=await one(client,"SELECT id FROM projects.operation_unit_marks WHERE project_id=$1 AND unit_id=$2 LIMIT 1",[p.id,next.id]);
  const priorOld=await query<{stage:string;status:string}>(client,"SELECT * FROM projects.operation_unit_marks WHERE project_id=$1 AND unit_id=$2 ORDER BY id",[p.id,old.id]);
  if(priorNew || priorOld.some(m=>["return","dismantle"].includes(m.stage))) throw Conflict("replacement has later or ambiguous marks");
  let plan:ReturnType<typeof planSerialReplacement>;
  try { plan=planSerialReplacement({projectId:p.id,active:["confirmed","in_progress"].includes(p.status),turnoverClosed:!!p.warehouse_turnover_completed_at,stage:p.operation_stage,bookingQty:booking.qty,assignedIds:booking.resolved_unit_ids,modelId:booking.model_id,serialPlanningOwned:true,isReserve:false,old:{...old,archived:!!old.archivedAt,hasOpenRepair:true},next:{...next,archived:!!next.archivedAt,hasOpenRepair:repairs.some(r=>r.unit_id===next.id)},replacementHasOverlap:!!otherAssignment,oldAssignedUnambiguously:assignments.length===1&&assignments[0]?.id===booking.id,newHasAnotherAssignment:false}, {...input,sendOldToRepair:false}); }
  catch(error) {throw Conflict(error instanceof Error?error.message:"replacement rejected");}
  const stageIndex=["prep","pickup","delivery","mount","show"].indexOf(p.operation_stage);
  if(plan.marks.some(m=>projectServiceSkipsStage(p.service_mode,m.stage)) || stageIndex>1 && (!input.confirmed.checked || !input.confirmed.packed) || stageIndex>2 && !projectServiceSkipsStage(p.service_mode,"delivery") && !input.confirmed.delivered || stageIndex>3 && !projectServiceSkipsStage(p.service_mode,"mount") && !input.confirmed.mounted) throw BadRequest("replacement physical stage confirmations incomplete");
  // Save complete prior mark rows as immutable evidence before changing the live projection.
  const result={assignedIds:plan.assignedIds,requestId:input.requestId};
  // Bind history to immutable issue document IDs, not an editable document date.
  const retiredDocs=await query<{id:string}>(client,"SELECT id FROM operations.documents WHERE kind='issue' AND status IN ('draft','posted') AND payload->>'projectId'=$1 AND (payload->'unitIds') ? $2 ORDER BY id",[p.id,old.id]);
  await query(client,"INSERT INTO projects.serial_replacement_events(id,project_id,reservation_id,old_unit_id,new_unit_id,repair_id,actor_id,fingerprint,prior_marks,result,retired_issue_document_ids) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",[input.requestId,p.id,booking.id,old.id,next.id,oldRepairs[0]!.id,input.actorId,fingerprint,JSON.stringify(priorOld),JSON.stringify(result),retiredDocs.map(d=>d.id)]);
  await query(client,"UPDATE equipment.units SET current_project_id=NULL WHERE id=$1 AND current_project_id=$2 AND status='in_repair'",[old.id,p.id]);
  await query(client,"INSERT INTO equipment.journal(unit_id,action,from_status,to_status,project_id,actor_id,note) VALUES($1,'replacement_detached','in_repair','in_repair',$2,$3,$4)",[old.id,p.id,input.actorId,plan.reason]);
  await query(client,"UPDATE projects.reservations SET resolved_unit_ids=$2,auto_allocate=false WHERE id=$1",[booking.id,plan.assignedIds]);
  const issue=await movement.issueUnitsInTransaction(client,{projectId:p.id,unitIds:[next.id],actorId:input.actorId,note:plan.reason});
  if(issue.newlyIssued.length!==1)throw Conflict("replacement did not issue exactly one serial");
  await issueDocument(next.id);
  await query(client,"DELETE FROM projects.operation_unit_marks WHERE project_id=$1 AND unit_id=$2",[p.id,old.id]);
  for(const mark of plan.marks)await query(client,"INSERT INTO projects.operation_unit_marks(project_id,stage,unit_id,status,actor_id,note) VALUES($1,$2,$3,$4,$5,$6)",[p.id,mark.stage,next.id,mark.status,input.actorId,plan.reason]);
  return {result,newlyIssued:issue.newlyIssued,window:{modelId:booking.model_id,from:booking.starts_at.toISOString(),to:booking.ends_at.toISOString()}};
}
