import { assertOperationsProjectScope } from "../projects/index.js";
import type { AppSettings, Operations, Projects, Venues } from "@sever/contracts";
import type { EquipmentTransactionService } from "../equipment/index.js";
import { one, query, tx, type Sql } from "../../core/db.js";
import { BadRequest, NotFound } from "../../core/errors.js";
import { createInventoryService } from "./inventoryService.js";
import { documentDelta } from "./documentDelta.js";
type Row={id:string;number:string;kind:Operations.OperationDocumentKind;status:Operations.OperationDocumentStatus;payload:Operations.OperationPayload;document_at:Date;version:number;created_by:string;created_at:Date;updated_by:string;updated_at:Date;posted_at:Date|null;reversed_at:Date|null};
type RevisionRow={id:string;document_id:string;version:number;action:Operations.OperationRevisionAction;payload:Operations.OperationPayload;document_at:Date;actor_id:string;created_at:Date};
const dto=(r:Row):Operations.OperationDocumentDTO=>({id:r.id,number:r.number,kind:r.kind,status:r.status,payload:r.payload,documentAt:r.document_at.toISOString(),version:r.version,createdBy:r.created_by,createdAt:r.created_at.toISOString(),updatedBy:r.updated_by,updatedAt:r.updated_at.toISOString(),postedAt:r.posted_at?.toISOString()??null,reversedAt:r.reversed_at?.toISOString()??null});
const revisionDto=(r:RevisionRow):Operations.OperationRevisionDTO=>({id:r.id,documentId:r.document_id,version:r.version,action:r.action,payload:r.payload,documentAt:r.document_at.toISOString(),actorId:r.actor_id,createdAt:r.created_at.toISOString()});
export function createOperationsService(db:Sql,equipment:EquipmentTransactionService,projects:Projects.ProjectsService,venues:Venues.VenuesService,settings:AppSettings.AppSettingsService):Operations.OperationsService{
 const inventory=createInventoryService(db,equipment,settings);
 const load=async(id:string)=>one<Row>(db,`SELECT * FROM operations.documents WHERE id=$1`,[id]);
 const enrich=async(payload:Operations.OperationPayload)=>{let enriched=payload;if(payload.kind==="transfer"){const unit=await equipment.getUnit(payload.unitId);if(!unit)throw NotFound("unit",payload.unitId);enriched={...payload,fromWarehouseId:unit.warehouseId};}if(payload.kind==="inventory"){enriched={...payload,lines:await Promise.all(payload.lines.map(async line=>{const unit=await equipment.getUnit(line.unitId);if(!unit)throw NotFound("unit",line.unitId);return{...line,beforeStatus:unit.status};}))};}return enriched;};
 const revision=(documentId:string,version:number,action:Operations.OperationRevisionAction,payload:Operations.OperationPayload,documentAt:Date,actorId:string)=>query(db,`INSERT INTO operations.document_revisions(document_id,version,action,payload,document_at,actor_id) VALUES($1,$2,$3,$4,$5,$6)`,[documentId,version,action,JSON.stringify(payload),documentAt,actorId]);
 const accountingPayload=(payload:Operations.OperationPayload)=>{const {note:_,...accounting}=payload;return accounting;};
 const preservePostedEnrichment=(payload:Operations.OperationPayload,current:Operations.OperationPayload):Operations.OperationPayload=>{if(payload.kind==="transfer"&&current.kind==="transfer")return{...payload,fromWarehouseId:current.fromWarehouseId};if(payload.kind==="inventory"&&current.kind==="inventory"){const before=new Map(current.lines.map(line=>[line.unitId,line.beforeStatus]));return{...payload,lines:payload.lines.map(line=>({...line,beforeStatus:before.get(line.unitId)}))};}return payload;};
 const dateValue=(value?:string)=>{const date=value?new Date(value):new Date();if(Number.isNaN(date.getTime()))throw BadRequest("некорректная дата документа");return date;};
 const assertIssueDocumentNotRetired=async(r:Row)=>{
  if(r.kind==='issue'&&await one(db,"SELECT id FROM projects.serial_replacement_events WHERE $1=ANY(retired_issue_document_ids) LIMIT 1",[r.id]))throw BadRequest("Cannot modify or reverse a historical issue document after equipment replacement");
 };
 const apply=async(payload:Operations.OperationPayload,actorId:string,reverse=false,requestPrefix?:string,issueReversalDocumentId?:string)=>{
  if(payload.kind==="issue") {
   const project=await projects.getProject(payload.projectId);
   if(!reverse&&project?.operationStage!==(payload.reservationId?"prep":"pickup"))throw BadRequest(payload.reservationId?"выбор единиц доступен только на этапе «Сбор»":"выдача доступна только на этапе «Забор»");
   const units=await Promise.all(payload.unitIds.map(unitId=>equipment.getUnit(unitId)));
   if(payload.reservationId){
    const reservation=(await projects.listReservations(payload.projectId)).find(item=>item.id===payload.reservationId);
    if(!reservation)throw BadRequest("позиция брони не относится к этому проекту");
    if(!reverse){const model=await equipment.getModel(reservation.modelId);if(model?.effectiveReservationAssignmentMode!=="operations")throw BadRequest("эта модель распределяется заранее в Planning");}
    if(units.some(unit=>unit?.modelId!==reservation.modelId))throw BadRequest("выбрана единица другой модели");
    if(new Set([...reservation.resolvedUnitIds,...payload.unitIds]).size>reservation.qty)throw BadRequest("выбрано больше единиц, чем запланировано");
   }
   const installedElsewhere=units.find(unit=>unit?.status==="installed"&&(!project?.venueId||unit.installedVenueId!==project.venueId));
   if(!reverse&&installedElsewhere)throw BadRequest(`${installedElsewhere.assetTag}: инсталлирован на другой площадке`);
   const movableUnitIds=payload.unitIds.filter((_,index)=>units[index]?.status!=="installed");
   let result:unknown=null;
   if(movableUnitIds.length)result=reverse?await equipment.returnUnits({projectId:payload.projectId,returnedUnitIds:movableUnitIds,expectedUnitIds:movableUnitIds,actorId,note:"Сторно документа",confirmRecovery:false},issueReversalDocumentId):await equipment.issueUnits({projectId:payload.projectId,unitIds:movableUnitIds,actorId,note:payload.note??undefined});
   if(payload.reservationId){
    if(reverse)await projects.unassignReservationUnits(payload.reservationId,payload.unitIds);
    else await projects.assignReservationUnits(payload.reservationId,payload.unitIds);
   }
   for(const [lineIndex,line] of (payload.quantityLines??[]).entries()){if(reverse)await equipment.returnQuantity({projectId:payload.projectId,modelId:line.modelId,warehouseId:line.warehouseId??undefined,qty:line.qty,actorId,note:"Сторно документа"});else await equipment.issueQuantity({projectId:payload.projectId,modelId:line.modelId,warehouseId:line.warehouseId??undefined,qty:line.qty,actorId,note:payload.note??undefined,requestId:requestPrefix ? requestPrefix+":"+lineIndex : undefined});}
   return result;
  }
  if(payload.kind==="return") {let result:unknown=null;let destinationWarehouseId=payload.warehouseId??undefined;if(payload.venueId){const [venue,project]=await Promise.all([venues.get(payload.venueId),projects.getProject(payload.projectId)]);if(!venue||(!reverse&&(venue.archivedAt||!venue.isVenue||project?.venueId!==venue.id)))throw BadRequest("площадка возврата недоступна для этого проекта");destinationWarehouseId=(await equipment.ensurePlaceWarehouse({placeId:venue.id,name:venue.name,address:venue.address})).id;}if(reverse?payload.returnedUnitIds.length:payload.expectedUnitIds.length)result=reverse?await equipment.issueUnits({projectId:payload.projectId,unitIds:payload.returnedUnitIds,actorId,note:"Сторно документа"}):await equipment.returnUnits({projectId:payload.projectId,returnedUnitIds:payload.returnedUnitIds,expectedUnitIds:payload.expectedUnitIds,warehouseId:destinationWarehouseId,actorId,note:payload.note??undefined,confirmRecovery:!reverse});for(const [lineIndex,line] of (payload.quantityLines??[]).entries()){const warehouseId=destinationWarehouseId??line.warehouseId??undefined;if(reverse)await equipment.issueQuantity({projectId:payload.projectId,modelId:line.modelId,warehouseId,qty:line.qty,actorId,note:"Сторно документа"});else await equipment.returnQuantity({projectId:payload.projectId,modelId:line.modelId,warehouseId,qty:line.qty,actorId,note:payload.note??undefined,requestId:requestPrefix ? requestPrefix+":"+lineIndex : undefined});}return result;}
  if(payload.kind==="transfer"){const target=reverse?payload.fromWarehouseId:payload.warehouseId;if(!target)throw BadRequest("source warehouse is required for reversal");return equipment.transferUnit(payload.unitId,target,actorId,reverse?"Сторно документа":payload.note??null);}
  for(const line of payload.lines){if(reverse){if(line.beforeStatus)await equipment.changeStatus(line.unitId,line.beforeStatus,actorId,"Сторно инвентаризации");}else if(!line.present)await equipment.changeStatus(line.unitId,"lost",actorId,payload.note??"Не найдено при инвентаризации");}
 };
 return {
  ...inventory,
  async list(){return(await query<Row>(db,`SELECT * FROM operations.documents ORDER BY document_at DESC,created_at DESC LIMIT 500`)).map(dto);},
  async listForBackoffice(includeDeleted){
   const [rows,count]=await Promise.all([query<Row>(db,`SELECT * FROM operations.documents WHERE ($1::boolean OR status <> 'reversed') ORDER BY document_at DESC,created_at DESC LIMIT 500`,[includeDeleted]),one<{count:string}>(db,`SELECT COUNT(*)::text AS count FROM operations.documents WHERE status='reversed'`)]);
   return {items:rows.map(dto),deletedCount:Number(count?.count??0)};
  },
  async get(id){const r=await load(id);return r?dto(r):null;},
  async history(id){return(await query<RevisionRow>(db,`SELECT * FROM operations.document_revisions WHERE document_id=$1 ORDER BY created_at DESC,version DESC,id DESC`,[id])).map(revisionDto);},
  async create(payload,actorId,documentAt){const enriched=await enrich(payload);const at=dateValue(documentAt);const prefix={issue:"ISS",return:"RET",transfer:"TRN",inventory:"INV"}[payload.kind];const number=`${prefix}-${at.toISOString().slice(0,10).replaceAll("-","")}-${Math.random().toString(36).slice(2,6).toUpperCase()}`;const r=await one<Row>(db,`INSERT INTO operations.documents(number,kind,payload,document_at,created_by,updated_by) VALUES($1,$2,$3,$4,$5,$5) RETURNING *`,[number,payload.kind,JSON.stringify(enriched),at,actorId]);await revision(r!.id,r!.version,"created",enriched,r!.document_at,actorId);return dto(r!);},
  async update(id,payload,actorId,documentAt){const current=await load(id);if(!current)throw NotFound("operation document",id);if(current.status==="reversed")throw BadRequest("сторнированный документ нельзя редактировать");const enriched=current.status==="draft"?await enrich(payload):preservePostedEnrichment(payload,current.payload);if(current.status==="posted"&&JSON.stringify(accountingPayload(enriched))!==JSON.stringify(accountingPayload(current.payload)))throw BadRequest("в проведённом документе можно изменить только дату и комментарий");const at=documentAt?dateValue(documentAt):current.document_at;const updated=await one<Row>(db,`UPDATE operations.documents SET kind=$2,payload=$3,document_at=$4,version=version+1,updated_by=$5,updated_at=now() WHERE id=$1 AND status IN ('draft','posted') RETURNING *`,[id,payload.kind,JSON.stringify(enriched),at,actorId]);await revision(id,updated!.version,"edited",enriched,updated!.document_at,actorId);return dto(updated!);},
  async postQuickQuantity(payload,actorId,requestId,seesAll){
   if ((payload.kind!=="issue"&&payload.kind!=="return") || !payload.quantityLines?.length || (payload.kind==="issue"?payload.unitIds.length:payload.expectedUnitIds.length||payload.returnedUnitIds.length)) throw BadRequest("Только количественные позиции");
   return tx(async client=>{
    await query(client,"SELECT pg_advisory_xact_lock(hashtextextended($1, 14))",[requestId]);
    await query(client,"SELECT pg_advisory_xact_lock(hashtextextended($1, 2))",[payload.projectId]);
    const project=await one<{operation_stage:string;venue_id:string|null}>(client,"SELECT operation_stage,venue_id FROM projects.projects WHERE id=$1 FOR UPDATE",[payload.projectId]);
    if(!project)throw NotFound("project",payload.projectId);
    await assertOperationsProjectScope(client,payload.projectId,actorId,seesAll);
    const row=await one<Row>(client,"SELECT * FROM operations.documents WHERE id=$1",[requestId]);
    if (row) {
      const comparison=await one<{same:boolean}>(client,"SELECT payload=$2::jsonb AND created_by=$3 AS same FROM operations.documents WHERE id=$1",[requestId,JSON.stringify(payload),actorId]);
      if (!comparison?.same || row.status!=="posted") throw BadRequest("Этот запрос уже использован для другого документа");
      return dto(row);
    }

    if (project.operation_stage !== (payload.kind==="issue"?"pickup":"return")) throw BadRequest("Движение оборудования доступно только на соответствующем этапе проекта");
    let venueWarehouse:string|undefined;
    if(payload.kind==="return"&&payload.venueId){
      if(project.venue_id!==payload.venueId)throw BadRequest("Площадка проекта изменилась");
      const venue=await one<{id:string;name:string;address:string|null;archived_at:Date|null;is_venue:boolean}>(client,"SELECT id,name,address,archived_at,is_venue FROM venues.venues WHERE id=$1 FOR SHARE",[payload.venueId]);
      if(!venue||venue.archived_at||!venue.is_venue)throw BadRequest("Площадка возврата недоступна для этого проекта");
      venueWarehouse=(await equipment.ensurePlaceWarehouseInTransaction(client,{placeId:venue.id,name:venue.name,address:venue.address})).id;
    }
    // Stable order prevents two large documents from deadlocking on model locks.
    for(const line of [...payload.quantityLines!].sort((a,b)=>a.modelId.localeCompare(b.modelId))){
      const warehouseId=(payload.kind==="return"?venueWarehouse??payload.warehouseId:undefined)??line.warehouseId??(await one<{id:string}>(client,"SELECT id FROM equipment.warehouses ORDER BY is_default DESC,created_at LIMIT 1"))?.id;
      if (!warehouseId || !await one(client,"SELECT id FROM equipment.warehouses WHERE id=$1",[warehouseId])) throw BadRequest("Выберите действующий склад");
      const input={projectId:payload.projectId,modelId:line.modelId,warehouseId,qty:line.qty,actorId,note:payload.note??undefined};
      if(payload.kind==="issue") {
        const reserved=await one<{qty:string}>(client,"SELECT COALESCE(SUM(qty),0)::text qty FROM projects.reservations WHERE project_id=$1 AND model_id=$2",[payload.projectId,line.modelId]);
        const issued=await one<{qty:string}>(client,"SELECT COALESCE(SUM(CASE WHEN action='issued' THEN qty WHEN action IN ('returned','return_incomplete') THEN -qty ELSE 0 END),0)::text qty FROM equipment.journal WHERE project_id=$1 AND model_id=$2",[payload.projectId,line.modelId]);
        if(line.qty>Number(reserved?.qty??0)-Math.max(0,Number(issued?.qty??0))) throw BadRequest("Количество превышает оставшуюся бронь проекта");
        await equipment.issueQuantityInTransaction(client,input,warehouseId);
      } else await equipment.returnQuantityInTransaction(client,input,warehouseId);
    }
    const prefix=payload.kind==="issue"?"ISS":"RET"; const at=new Date(); const number=prefix+"-"+at.toISOString().slice(0,10).replaceAll("-","")+"-"+requestId.slice(0,8).toUpperCase();
    const created=await one<Row>(client,`INSERT INTO operations.documents(id,number,kind,status,payload,document_at,created_by,updated_by,posted_at,version) VALUES($1,$2,$3,'posted',$4,$5,$6,$6,now(),2) RETURNING *`,[requestId,number,payload.kind,JSON.stringify(payload),at,actorId]);
    await query(client,`INSERT INTO operations.document_revisions(document_id,version,action,payload,document_at,actor_id) VALUES($1,1,'created',$2,$3,$4),($1,2,'posted',$2,$3,$4)`,[requestId,JSON.stringify(payload),at,actorId]);
    return dto(created!);
   });
  },
  async post(id,actorId){const r=await load(id);if(!r)throw NotFound("operation document",id);if(r.status!=="draft")throw BadRequest("only draft documents can be posted");await assertIssueDocumentNotRetired(r);await apply(r.payload,actorId,false,"document:"+id+":"+r.version);const updated=await one<Row>(db,`UPDATE operations.documents SET status='posted',posted_at=now(),version=version+1,updated_by=$2,updated_at=now() WHERE id=$1 AND status='draft' RETURNING *`,[id,actorId]);await revision(id,updated!.version,"posted",updated!.payload,updated!.document_at,actorId);return dto(updated!);},
  /** New version of a posted issue/return: moves only the difference against the current version. */
  async revise(id,payload,actorId,documentAt,expectedVersion){
   const current=await load(id);if(!current)throw NotFound("operation document",id);
   if(current.status!=="posted")throw BadRequest("новую версию можно создать только для проведённого документа");
   if(expectedVersion!==undefined&&expectedVersion!==current.version)throw BadRequest("документ изменили, обновите страницу");
   await assertIssueDocumentNotRetired(current);
   const previous=current.payload;
   if(previous.kind!==payload.kind||(payload.kind!=="issue"&&payload.kind!=="return"))throw BadRequest("версии поддерживаются только для выдачи и возврата");
   let delta;try{delta=documentDelta(previous as never,payload as never);}catch(error){throw BadRequest(error instanceof Error?error.message:"некорректное изменение документа");}
   const lines=(sign:1|-1)=>delta.quantities.filter(row=>Math.sign(row.delta)===sign).map(row=>({modelId:row.modelId,warehouseId:row.warehouseId,qty:Math.abs(row.delta)}));
   const part=(base:Operations.OperationPayload,unitIds:string[],quantityLines:{modelId:string;warehouseId:string|null;qty:number}[])=>base.kind==="issue"?{...base,unitIds,quantityLines}:base.kind==="return"?{...base,returnedUnitIds:unitIds,expectedUnitIds:unitIds,quantityLines}:base;
   const added=part(payload,delta.addedUnitIds,lines(1)),removed=part(previous,delta.removedUnitIds,lines(-1));
   const has=(item:Operations.OperationPayload)=>item.kind==="issue"?item.unitIds.length>0||(item.quantityLines?.length??0)>0:item.kind==="return"?item.returnedUnitIds.length>0||(item.quantityLines?.length??0)>0:false;
   const addedDone=has(added),removedDone=has(removed);
   if(addedDone)await apply(added,actorId);
   if(removedDone){try{await apply(removed,actorId,true,undefined,current.id);}catch(error){if(addedDone)await apply(added,actorId,true).catch(()=>undefined);throw error;}}
   const at=documentAt?dateValue(documentAt):current.document_at;
   const updated=await one<Row>(db,`UPDATE operations.documents SET payload=$2,document_at=$3,version=version+1,updated_by=$4,updated_at=now() WHERE id=$1 AND status='posted' AND version=$5 RETURNING *`,[id,JSON.stringify(payload),at,actorId,current.version]);
   if(!updated)throw BadRequest("статус или версия документа изменились");
   await revision(id,updated.version,"edited",payload,updated.document_at,actorId);
   return dto(updated);
  },
  async deleteDraft(id,actorId){
   const updated=await one<Row>(db,`WITH changed AS (UPDATE operations.documents SET status='reversed',reversed_at=now(),version=version+1,updated_by=$2,updated_at=now() WHERE id=$1 AND status='draft' RETURNING *), recorded AS (INSERT INTO operations.document_revisions(document_id,version,action,payload,document_at,actor_id) SELECT id,version,'reversed',payload,document_at,$2 FROM changed RETURNING document_id) SELECT changed.* FROM changed JOIN recorded ON recorded.document_id=changed.id`,[id,actorId]);
   if(!updated)throw BadRequest("статус документа изменился");return dto(updated);
  },
  async reverse(id,actorId){const r=await load(id);if(!r)throw NotFound("operation document",id);if(r.status==="draft")return this.deleteDraft(id,actorId);
  if(r.status!=="posted")throw BadRequest("only draft or posted documents can be deleted");await assertIssueDocumentNotRetired(r);await apply(r.payload,actorId,true,undefined,r.id);const updated=await one<Row>(db,`UPDATE operations.documents SET status='reversed',reversed_at=now(),version=version+1,updated_by=$2,updated_at=now() WHERE id=$1 AND status='posted' RETURNING *`,[id,actorId]);await revision(id,updated!.version,"reversed",updated!.payload,updated!.document_at,actorId);return dto(updated!);},
  async restore(id,actorId){
   const original=await load(id);if(!original)throw NotFound("operation document",id);if(original.status!=="reversed")throw BadRequest("восстановить можно только удалённый документ");if(original.kind!=="issue"&&original.kind!=="return")throw BadRequest("восстановление этого типа пока недоступно");
   const prefix={issue:"ISS",return:"RET",transfer:"TRN",inventory:"INV"}[original.kind];const number=`${prefix}-${new Date().toISOString().slice(0,10).replaceAll("-","")}-${Math.random().toString(36).slice(2,6).toUpperCase()}`;
   const created=await one<Row>(db,`WITH copied AS (INSERT INTO operations.documents(number,kind,payload,document_at,created_by,updated_by) SELECT $2,kind,payload,document_at,$3,$3 FROM operations.documents WHERE id=$1 AND status='reversed' RETURNING *), recorded AS (INSERT INTO operations.document_revisions(document_id,version,action,payload,document_at,actor_id) SELECT id,version,'created',payload,document_at,$3 FROM copied RETURNING document_id) SELECT copied.* FROM copied JOIN recorded ON recorded.document_id=copied.id`,[id,number,actorId]);
   if(!created)throw BadRequest("статус документа изменился");return dto(created);
  },
  async relocateReturnedUnit(projectId,unitId,warehouseId,actorId){const [unit,journal]=await Promise.all([equipment.getUnit(unitId),equipment.listJournal({projectId,limit:2000})]);if(!unit)throw NotFound("unit",unitId);if(unit.status!=="in_stock"||!journal.some(entry=>entry.unitId===unitId&&(entry.action==="returned"||entry.action==="return_incomplete")))throw BadRequest("можно изменить склад только у возвращённой единицы этого проекта");await equipment.transferUnit(unitId,warehouseId,actorId,`Корректировка места возврата · ${projectId}`);},
  async reverseReturn(projectId,unitId,actorId){const project=await projects.getProject(projectId);if(!project)throw NotFound("project",projectId);if(project.operationStage!=="return")throw BadRequest("отмена возврата доступна только на этапе «Возврат»");const unit=await equipment.reverseReturn({projectId,unitId,actorId,note:"Отмена возврата · этап: Возврат [return]"});await projects.clearOperationUnitMark({projectId,stage:"return",unitId,status:"returned"});return unit;}
 };
}

