import { isDeepStrictEqual } from "node:util";
import { Plans } from "@sever/contracts";
import { one, query, tx, type Sql } from "../../core/db.js";
import { randomUUID } from "node:crypto";
import { Conflict, BadRequest, NotFound } from "../../core/errors.js";
import { validateCableShape, validatePlanAttrs, validatePlanGeometry } from "./validation.js";

interface PlanRow {
  base_version: number | null;
  id: string;
  project_id: string;
  venue_id: string | null;
  name: string;
  version: number;
  is_current: boolean;
  stage_w: number;
  stage_h: number;
  created_at: Date;
}
interface ElementRow {
  zone_id?: string;
  locked: boolean;
  floor_id: string | null;
  mounted: boolean;
  id: string;
  plan_id: string;
  layer: Plans.PlanLayer;
  kind: Plans.PlanElementKind;
  label: string;
  x: string;
  y: string;
  rotation: string;
  w: string | null;
  h: string | null;
  from_id: string | null;
  to_id: string | null;
  model_id: string | null;
  unit_id: string | null;
  attrs: Record<string, unknown> | null;
  created_at: Date;
}

const elementDTO = (r: ElementRow): Plans.PlanElementDTO => ({
  id: r.id,
  planId: r.plan_id,
  zoneId:r.zone_id ?? "main",
  locked: r.locked,
  floorId: r.floor_id,
  mounted: r.mounted,
  layer: r.layer,
  kind: r.kind,
  label: r.label,
  x: Number(r.x),
  y: Number(r.y),
  rotation: Number(r.rotation),
  w: r.w === null ? null : Number(r.w),
  h: r.h === null ? null : Number(r.h),
  fromId: r.from_id,
  toId: r.to_id,
  modelId: r.model_id,
  unitId: r.unit_id,
  attrs: r.attrs,
  createdAt: r.created_at.toISOString(),
});

const planBase = (r: PlanRow) => ({
  id: r.id,
  baseVersion: r.base_version,
  projectId: r.project_id,
  venueId: r.venue_id,
  name: r.name,
  version: r.version,
  isCurrent: r.is_current,
  stageW: r.stage_w,
  stageH: r.stage_h,
  createdAt: r.created_at.toISOString(),
});

export function createPlansService(db: Sql): Plans.PlansService {
  async function getPlanRow(id: string, sql: Sql = db): Promise<PlanRow> {
    const row = await one<PlanRow>(sql, `SELECT * FROM plans.plans WHERE id=$1`, [id]);
    if (!row) throw NotFound("plan", id);
    return row;
  }

  async function validateCable(
    sql: Sql,
    planId: string,
    zone:string,
    layer: Plans.PlanLayer,
    kind: Plans.PlanElementKind,
    fromId: string | null,
    toId: string | null,
  ): Promise<void> {
    validateCableShape(layer, kind, fromId, toId);
    if (kind !== "cable") return;
    const endpoints = await query<{ id: string; kind: Plans.PlanElementKind }>(
      sql,
      `SELECT id,kind FROM plans.all_elements WHERE zone_id=$3 AND plan_id=$1 AND id=ANY($2::uuid[])`,
      [planId, [fromId, toId],zone],
    );
    if (endpoints.length !== 2) throw BadRequest("точки подключения должны принадлежать этому плану");
    if (endpoints.some((endpoint) => endpoint.kind === "cable")) throw BadRequest("кабель нельзя подключить к другому кабелю");
  }

  async function insertElement(sql: Sql, plan: PlanRow, input: Plans.AddElementInput, floorId: string | null = null) {
    const extra = input.zoneId && input.zoneId !== "main";
    validatePlanGeometry(plan, input);
    validatePlanAttrs(input.attrs);
    await validateCable(sql, input.planId, input.zoneId ?? "main", input.layer, input.kind, input.fromId ?? null, input.toId ?? null);
    const row = await one<ElementRow>(
      sql,
      `INSERT INTO ${table(input.zoneId)} (plan_id, layer, kind, label, x, y, rotation, w, h, from_id, to_id, model_id, unit_id, attrs, locked, floor_id${extra?", zone_id":""})
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16${extra?", $17":""}) RETURNING *`,
      [
        input.planId,
        input.layer,
        input.kind,
        input.label,
        input.x,
        input.y,
        input.rotation ?? 0,
        input.w ?? null,
        input.h ?? null,
        input.fromId ?? null,
        input.toId ?? null,
        input.modelId ?? null,
        input.unitId ?? null,
        input.attrs ? JSON.stringify(input.attrs) : null, floorId !== null, floorId, ...(extra?[input.zoneId]:[]),
      ]
    );
    return elementDTO(row!);
  }


  const table = (zone?:string) => zone && zone !== "main" ? "plans.zone_elements" : "plans.elements";
  async function previewOrphans(sql: Sql, planId: string): Promise<Plans.PlanOrphanDTO[]> {
    const plan = await getPlanRow(planId, sql);
    const elements = await query<ElementRow>(sql, `SELECT * FROM plans.all_elements WHERE plan_id=$1`, [plan.id]);
    const byZone = new Map<string, Set<string>>();
    for (const element of elements) {
      if (!byZone.has(element.zone_id ?? "main")) byZone.set(element.zone_id ?? "main", new Set());
      byZone.get(element.zone_id ?? "main")!.add(element.id);
    }
    return elements
      .filter(element => {
        // A line with no endpoints can be an intentional standalone route.
        // Only offer lines with at least one endpoint that now points nowhere.
        const hasEndpoint = Boolean(element.from_id || element.to_id);
        return hasEndpoint && element.kind === "cable" &&
          (!element.from_id || !element.to_id || !byZone.get(element.zone_id ?? "main")?.has(element.from_id) || !byZone.get(element.zone_id ?? "main")?.has(element.to_id));
      })
      .map(element => ({
        elementId: element.id,
        zoneId: element.zone_id ?? "main",
        label: element.label,
        fromId: element.from_id,
        toId: element.to_id,
        reason: "конечная точка линии отсутствует в этой зоне",
      }));
  }
  async function zones(sql:Sql, p:PlanRow):Promise<Plans.Zone[]> {
    const extra = await query<Plans.Zone>(sql, 'SELECT id,name,stage_w AS "stageW",stage_h AS "stageH",base_version AS "baseVersion" FROM plans.zones WHERE plan_id=$1 ORDER BY position,id',[p.id]);
    return [{id:"main",name:p.name,stageW:p.stage_w,stageH:p.stage_h,baseVersion:p.base_version},...extra];
  }
  async function canvas(sql:Sql,p:PlanRow,id="main") {
    if(id==="main") return p;
    const z=(await zones(sql,p)).find(z=>z.id===id);
    if(!z) throw BadRequest("Зона не найдена");
    return {...p,stage_w:z.stageW,stage_h:z.stageH,base_version:z.baseVersion??null};
  }
  async function addZone(sql:Sql,planId:string,z:Plans.Zone,position:number){
    await query(sql,"INSERT INTO plans.zones(plan_id,id,position,name,stage_w,stage_h,base_version) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [planId,z.id,position,z.name,z.stageW,z.stageH,z.baseVersion??null]);
  }
  async function withElements(plan: PlanRow, sql: Sql = db): Promise<Plans.PlanDTO> {
    const els = await query<ElementRow>(sql, `SELECT * FROM plans.all_elements WHERE plan_id=$1 ORDER BY created_at`, [plan.id]);
    return { ...planBase(plan), zones:await zones(sql,plan), elements: els.map(elementDTO) };
  }


  async function populate(client:Sql,row:PlanRow,zoneId:string,input:Plans.CreatePlanInput,base?:{file:Plans.PlanFile}) {
    const ids = new Map<string, string>();
    const floor = new Map<string,string>();
    for (const node of base?.file.elements ?? []) {
      const saved = await insertElement(client,row,{...node,zoneId,planId:row.id},node.id);
      floor.set(node.id,saved.id);
    }
    let dx = 0, dy = 0;
    // Reserve explicit source ids first. Legacy exports used database UUIDs,
    // so match the remaining nodes by their complete normalized shape once each.
    if (base && input.elements) {
      const remaining = new Map(base.file.elements.map(e=>[e.id,e]));
      const shape = (e: Plans.PlanFile["elements"][number]) => ({
        kind:e.kind, layer:e.layer, label:e.label, x:e.x, y:e.y,
        rotation:e.rotation ?? 0, w:e.w ?? null, h:e.h ?? null, attrs:e.attrs ?? null,
      });
      const candidates = input.elements.filter(e=>!e.modelId && (e.kind==="label" || e.kind==="power" || e.kind==="truss"));
      for (const node of candidates) {
        if (remaining.get(node.id)?.kind !== node.kind) continue;
        ids.set(node.id,floor.get(node.id)!);
        remaining.delete(node.id);
      }
      for (const node of candidates) {
        if (ids.has(node.id)) continue;
        for (const original of remaining.values()) {
          if (!isDeepStrictEqual(shape(original),shape(node))) continue;
          ids.set(node.id,floor.get(original.id)!);
          remaining.delete(original.id);
          break;
        }
      }
      // Reuse the exact-match map before resolving both endpoints of every cable.
      const layout = Plans.outletLayout(base.file.elements, input.elements, row.stage_w, row.stage_h);
      dx = layout.dx;
      dy = layout.dy;
      for (const [source, target] of layout.aliases) {
        if (!ids.has(source) && (remaining.has(target) || ids.get(target) === floor.get(target))) ids.set(source, floor.get(target)!);
      }
    }
    const resolve = (id?: string | null) => {
      if (id == null) return null;
      const mapped = ids.get(id);
      if (!mapped) throw BadRequest("Unknown endpoint " + id);
      return mapped;
    };
    // Insert nodes before cables, regardless of file order.
    for (const cable of [false, true]) {
      for (const { id, fromId, toId, ...item } of input.elements ?? []) {
        if ((item.kind === "cable") !== cable) continue;
        if (ids.has(id)) continue;
        if (!cable) { item.x += dx; item.y += dy; }
        validateCableShape(item.layer, item.kind, fromId ?? null, toId ?? null);
        const element = await insertElement(client, row, {
          ...item, zoneId,planId: row.id, fromId: resolve(fromId), toId: resolve(toId),
        });
        ids.set(id, element.id);
      }
    }
  }

  // Regenerate every id before copying cables. References never leave this canvas.
  async function clone(sql:Sql,src:string,dst:string,from:string,to=from,projectCopy=false){
    const rows=await query<ElementRow>(sql,"SELECT * FROM plans.all_elements WHERE plan_id=$1 AND zone_id=$2",[src,from]);
    const ids=new Map(rows.map(e=>[e.id,randomUUID()]));
    const copies=rows.map(e=>({...e,id:ids.get(e.id),plan_id:dst,
      from_id:e.from_id && ids.get(e.from_id),to_id:e.to_id && ids.get(e.to_id),
      unit_id:projectCopy?null:e.unit_id,mounted:!projectCopy && e.mounted,zone_id:to}));
    const target=table(to);
    if(copies.length) await query(sql,`INSERT INTO ${target} SELECT * FROM jsonb_populate_recordset(NULL::${target},$1::jsonb)`,[JSON.stringify(copies)]);
  }
  async function copyZones(sql:Sql,src:PlanRow,dst:PlanRow,projectCopy=false){
    let i=0;
    for(const z of await zones(sql,src)){
      if(i) await addZone(sql,dst.id,z,i);
      await clone(sql,src.id,dst.id,z.id,z.id,projectCopy);
      i++;
    }
    return withElements(dst,sql);
  }
  async function lock(sql:Sql,id:string){
    const p=await getPlanRow(id,sql);
    await query(sql,"SELECT pg_advisory_xact_lock(hashtext($1))",[p.project_id]);
    const current=await getPlanRow(id,sql);
    if(!current.is_current) throw Conflict("Версия изменилась. Обновите схему");
    return current;
  }
  return {
    async changeZone(id,change){
      return tx(async sql=>{
        const p=await lock(sql,id);
        const list=await zones(sql,p);
        if(change.action==="add"){
          const next=await one<{pos:number}>(sql,"SELECT coalesce(max(position),0)+1 AS pos FROM plans.zones WHERE plan_id=$1",[id]);
          await addZone(sql,id,{...change,id:randomUUID()},next!.pos);
        }else{
          const z=list.find(z=>z.id===change.id);
          if(!z) throw BadRequest("Зона не найдена");
          if(change.action==="delete"){
            if(list.length===1) throw BadRequest("Нельзя удалить последнюю зону");
            const remove=z.id==="main"?list[1]!:z;
            if(z.id==="main"){
              await query(sql,"DELETE FROM plans.elements WHERE plan_id=$1",[id]);
              await clone(sql,id,id,remove.id,"main");
              await query(sql,"UPDATE plans.plans SET name=$2,stage_w=$3,stage_h=$4,base_version=$5 WHERE id=$1",[id,remove.name,remove.stageW,remove.stageH,remove.baseVersion]);
            }
            await query(sql,"DELETE FROM plans.zones WHERE plan_id=$1 AND id=$2",[id,remove.id]);
          }else{
            if(z.baseVersion && (z.stageW!==change.stageW || z.stageH!==change.stageH)) throw BadRequest("Основа закреплена");
            if(await one(sql,"SELECT id FROM plans.all_elements WHERE plan_id=$1 AND zone_id=$2 AND (x>$3 OR y>$4 OR w>$3 OR h>$4) LIMIT 1",[id,z.id,change.stageW,change.stageH])) throw BadRequest("Элементы выходят за границы");
            const values=[id,change.name,change.stageW,change.stageH];
            if(z.id==="main") await query(sql,"UPDATE plans.plans SET name=$2,stage_w=$3,stage_h=$4 WHERE id=$1",values);
            else await query(sql,"UPDATE plans.zones SET name=$2,stage_w=$3,stage_h=$4 WHERE plan_id=$1 AND id=$5",[...values,z.id]);
          }
        }
        return withElements(await getPlanRow(id,sql),sql);
      });
    },
    async venueHistory(id) {
      return query<Plans.VenueVersion>(db, 'SELECT version, file, extra,is_default AS "isDefault", created_at AS "createdAt" FROM plans.venue_versions WHERE venue_id=$1 ORDER BY is_default DESC,version DESC', [id]);
    },
    async defaultVenue(id,version){
      await tx(async sql=>{
        await query(sql,"SELECT pg_advisory_xact_lock(hashtext($1))",[id]);
        await query(sql,"UPDATE plans.venue_versions SET is_default=false WHERE venue_id=$1",[id]);
        if(!await one(sql,"UPDATE plans.venue_versions SET is_default=true WHERE venue_id=$1 AND version=$2 RETURNING version",[id,version])) throw NotFound("venue version",String(version));
      });
    },
    async saveVenue(id,source,extra=[]){
      const files=[source,...extra].map(Plans.venueCopy);
      for(const file of files){
        if(!file.elements.length) throw BadRequest("Нет объектов площадки в зоне "+file.name);
        for(const e of file.elements){
          validatePlanGeometry({stage_w:file.stageW,stage_h:file.stageH},e);
          validatePlanAttrs(e.attrs);
        }
      }
      return tx(async sql=>{
        await query(sql,"SELECT pg_advisory_xact_lock(hashtext($1))",[id]);
        await query(sql,"UPDATE plans.venue_versions SET is_default=false WHERE venue_id=$1",[id]);
        return (await one<Plans.VenueVersion>(sql,
          'INSERT INTO plans.venue_versions(venue_id,file,extra,is_default) VALUES ($1,$2,$3,true) RETURNING version,file,extra,is_default AS "isDefault",created_at AS "createdAt"',
          [id,JSON.stringify(files[0]),JSON.stringify(files.slice(1))]))!;
      });
    },
    async deleteVenueVersion(id,version){
      await tx(async sql=>{
        await query(sql,"SELECT pg_advisory_xact_lock(hashtext($1))",[id]);
        const removed=await one(sql,"DELETE FROM plans.venue_versions WHERE venue_id=$1 AND version=$2 RETURNING is_default",[id,version]);
        if(!removed) throw NotFound("venue version",String(version));
        if(removed.is_default) await query(sql,"UPDATE plans.venue_versions SET is_default=true WHERE version=(SELECT max(version) FROM plans.venue_versions WHERE venue_id=$1)",[id]);
      });
    },

    async setMounted(projectId, elementId, mounted) {
      return tx(async sql=>{
        await query(sql,"SELECT pg_advisory_xact_lock(hashtext($1))",[projectId]);
        for(const target of ["plans.elements","plans.zone_elements"]){
          const row=await one<ElementRow>(sql,`UPDATE ${target} e SET mounted=$3 FROM plans.plans p
            WHERE e.id=$1 AND e.plan_id=p.id AND p.project_id=$2 AND p.is_current
            AND e.kind IN ('fixture','audio') RETURNING e.*`,[elementId,projectId,mounted]);
          if(row) return elementDTO(row);
        }
        throw NotFound("current fixture",elementId);
      });
    },

    async listPlans(projectId) {
      const rows = await query<PlanRow & { n: string }>(
        db,
        `SELECT p.*, (SELECT count(*) FROM plans.all_elements e WHERE e.plan_id=p.id)::text AS n
         FROM plans.plans p WHERE p.project_id=$1 ORDER BY p.version DESC`,
        [projectId]
      );
      return rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        name: r.name,
        version: r.version,
        isCurrent: r.is_current,
        elementCount: Number(r.n),
        createdAt: r.created_at.toISOString(),
      }));
    },

    async findProjectId(kind, id) {
      const row = await one<{ project_id: string }>(db, kind === "plan"
        ? "SELECT project_id FROM plans.plans WHERE id=$1"
        : "SELECT p.project_id FROM plans.all_elements e JOIN plans.plans p ON p.id=e.plan_id WHERE e.id=$1", [id]);
      return row?.project_id ?? null;
    },
    async getPlan(id) {
      const row = await one<PlanRow>(db, `SELECT * FROM plans.plans WHERE id=$1`, [id]);
      return row ? withElements(row) : null;
    },

    async getCurrentPlan(projectId) {
      const row = await one<PlanRow>(
        db,
        `SELECT * FROM plans.plans WHERE project_id=$1 AND is_current=true ORDER BY version DESC LIMIT 1`,
        [projectId]
      );
      return row ? withElements(row) : null;
    },

    async createPlan(input) {
      return tx(async (client) => {
        await query(client, `SELECT pg_advisory_xact_lock(hashtext($1))`, [input.projectId]);
        const prev=await one<PlanRow>(client,"SELECT * FROM plans.plans WHERE project_id=$1 AND is_current",[input.projectId]);
        if(input.planId && input.planId!==prev?.id) throw Conflict("Версия изменилась. Обновите схему");
        const selected=input.zoneId ?? "main";
        const original=prev && await withElements(prev,client);
        const venue=!prev && input.venueId ? await one<Plans.VenueVersion>(client,
          "SELECT version,file,extra FROM plans.venue_versions WHERE venue_id=$1 ORDER BY is_default DESC,version DESC LIMIT 1",[input.venueId]):null;
        const files=venue?[venue.file,...venue.extra??[]]:[];
        const list:Plans.Zone[]=original ? Plans.zonesOf(original) : venue ? files.map((f,i)=>({
          id:i?randomUUID():"main",name:f.name,stageW:f.stageW,stageH:f.stageH,baseVersion:venue.version
        })) : [{id:"main",name:input.name,stageW:input.stageW??400,stageH:input.stageH??560}];
        const z=list.find(z=>z.id===selected);
        if(!z) throw Conflict("Зона удалена. Обновите схему");
        if(!z.baseVersion){
          z.stageW=input.stageW??z.stageW;
          z.stageH=input.stageH??z.stageH;
          if(!input.zoneId && list.length===1) z.name=input.name;
        }
        const main=list[0]!;
        await query(client,"UPDATE plans.plans SET is_current=false WHERE project_id=$1",[input.projectId]);
        const row=await one<PlanRow>(client,
          `INSERT INTO plans.plans(project_id,venue_id,name,version,is_current,stage_w,stage_h,base_version)
           SELECT $1::uuid,$2,$3,coalesce(max(version),0)+1,true,$4,$5,$6 FROM plans.plans WHERE project_id=$1 RETURNING *`,
          [input.projectId,prev?prev.venue_id:input.venueId??null,main.name,main.stageW,main.stageH,main.baseVersion??null]);
        for(const [i,zone] of list.entries()){
          if(i) await addZone(client,row!.id,zone,i);
          if(prev && zone.id!==selected){
            await clone(client,prev.id,row!.id,zone.id);
            continue;
          }
          const floor=original && zone.baseVersion ? Plans.pinnedFloor(Plans.zoneView(original,zone.id)) : files[i];
          await populate(client,{...row!,stage_w:zone.stageW,stage_h:zone.stageH},zone.id,
            zone.id===selected?input:{...input,elements:[]},floor?{file:floor}:undefined);
        }
        return withElements(row!,client);
      });
    },

    async copyCurrentPlan(sourceProjectId, projectId) {
      const src = await one<PlanRow>(db,
        `SELECT * FROM plans.plans WHERE project_id=$1 AND is_current=true ORDER BY version DESC LIMIT 1`,
        [sourceProjectId]
      );
      if (!src) return null;
      return tx(async (client) => {
        const dst = await one<PlanRow>(client,
          `INSERT INTO plans.plans (project_id, venue_id, name, version, is_current, stage_w, stage_h, base_version)
           VALUES ($1,$2,$3,1,true,$4,$5,$6) RETURNING *`,
          [projectId, src.venue_id, src.name, src.stage_w, src.stage_h, src.base_version]
        );
        return copyZones(client,src,dst!,true);
      });
    },

    async newVersion(planId) {
      return tx(async (client) => {
        const src = await one<PlanRow>(client, `SELECT * FROM plans.plans WHERE id=$1`, [planId]);
        if (!src) throw NotFound("plan", planId);
        await query(client, `SELECT pg_advisory_xact_lock(hashtext($1))`, [src.project_id]);
        await query(client, `UPDATE plans.plans SET is_current=false WHERE project_id=$1`, [src.project_id]);
        const max = await one<{ v: number }>(client, `SELECT max(version) AS v FROM plans.plans WHERE project_id=$1`, [src.project_id]);
        const version = (max?.v ?? src.version) + 1;
        const dst = await one<PlanRow>(
          client,
          `INSERT INTO plans.plans (project_id, venue_id, name, version, is_current, stage_w, stage_h, base_version)
           VALUES ($1,$2,$3,$4,true,$5,$6,$7) RETURNING *`,
          [src.project_id, src.venue_id, src.name, version, src.stage_w, src.stage_h, src.base_version]
        );
        return copyZones(client,src,dst!);
      });
    },

    async setCurrent(id) {
      return tx(async (client) => {
        const plan = await one<PlanRow>(client, `SELECT * FROM plans.plans WHERE id=$1`, [id]);
        if (!plan) throw NotFound("plan", id);
        await query(client, `SELECT pg_advisory_xact_lock(hashtext($1))`, [plan.project_id]);
        await query(client, `UPDATE plans.plans SET is_current=false WHERE project_id=$1`, [plan.project_id]);
        const row = await one<PlanRow>(client, `UPDATE plans.plans SET is_current=true WHERE id=$1 RETURNING *`, [id]);
        return withElements(row!, client);
      });
    },

    async updatePlan(id, input) {
      return tx(async client=>{
        const existing = await lock(client,id);
        if (!existing) throw NotFound("plan", id);
        const nextW = input.stageW ?? existing.stage_w;
        const nextH = input.stageH ?? existing.stage_h;
        if (existing.base_version && (nextW !== existing.stage_w || nextH !== existing.stage_h ||
          (input.venueId !== undefined && input.venueId !== existing.venue_id))) throw BadRequest("Основа закреплена");
        const outside = await one<{ id: string }>(client, `SELECT id FROM plans.elements WHERE plan_id=$1 AND (x>$2 OR y>$3 OR w>$2 OR h>$3) LIMIT 1`, [id, nextW, nextH]);
        if (outside) throw BadRequest("сначала переместите элементы внутрь нового размера сцены");
        const row = await one<PlanRow>(
          client,
          `UPDATE plans.plans SET
             name=COALESCE($2,name),
             venue_id=$3,
             stage_w=COALESCE($4,stage_w),
             stage_h=COALESCE($5,stage_h)
           WHERE id=$1 RETURNING *`,
          [id, input.name ?? null, input.venueId === undefined ? existing.venue_id : input.venueId, input.stageW ?? null, input.stageH ?? null]
        );
        return withElements(row!,client);
      });
    },

    async deletePlan(id) {
      await tx(async (client) => {
        const plan = await getPlanRow(id, client);
        await query(client, `SELECT pg_advisory_xact_lock(hashtext($1))`, [plan.project_id]);
        await query(client, `DELETE FROM plans.plans WHERE id=$1`, [id]);
        if (plan.is_current) await query(client, `UPDATE plans.plans SET is_current=true WHERE id=(SELECT id FROM plans.plans WHERE project_id=$1 ORDER BY version DESC LIMIT 1)`, [plan.project_id]);
      });
    },

    async previewOrphanedConnections(planId) {
      return previewOrphans(db, planId);
    },
    async cleanupOrphanedConnections(planId, elementIds) {
      let removed = 0;
      await tx(async client => {
        const plan = await getPlanRow(planId, client);
        await query(client, `SELECT pg_advisory_xact_lock(hashtext($1))`, [plan.project_id]);
        if (!plan.is_current) throw Conflict("очистка доступна только для текущей версии схемы");
        const preview = await previewOrphans(client, planId);
        const allowed = new Set(preview.map(item => item.elementId));
        if (elementIds.some(id => !allowed.has(id))) throw BadRequest("можно удалить только линии из актуального предпросмотра");
        for (const orphan of preview.filter(item => elementIds.includes(item.elementId))) {
          const result = await query<{ id: string }>(client, `DELETE FROM ${table(orphan.zoneId)} WHERE plan_id=$1 AND id=$2 AND kind='cable' AND locked=false RETURNING id`, [planId, orphan.elementId]);
          removed += result.length;
        }
      });
      return { removed };
    },

    async addElement(input) {
      return tx(async sql=>insertElement(sql,await canvas(sql,await lock(sql,input.planId),input.zoneId),input));
    },

    async updateElement(id, input) {
      return tx(async client=>{
        const existing = await one<ElementRow>(client, `SELECT * FROM plans.all_elements WHERE id=$1`, [id]);
        if (!existing) throw NotFound("element", id);
        if (existing.locked) throw BadRequest("Основа закреплена");
        const plan = await canvas(client,await lock(client,existing.plan_id),existing.zone_id);
        const next = {
          x: input.x ?? Number(existing.x),
          y: input.y ?? Number(existing.y),
          w: input.w === undefined ? (existing.w === null ? null : Number(existing.w)) : input.w,
          h: input.h === undefined ? (existing.h === null ? null : Number(existing.h)) : input.h,
        };
        validatePlanGeometry(plan, next);
        validatePlanAttrs(input.attrs === undefined ? existing.attrs as Plans.PlanElementAttrs | null : input.attrs);
        await validateCable(
          client,
          existing.plan_id, existing.zone_id ?? "main",
          input.layer ?? existing.layer,
          existing.kind,
          input.fromId === undefined ? existing.from_id : input.fromId,
          input.toId === undefined ? existing.to_id : input.toId,
        );
        const row = await one<ElementRow>(
          client,
          `UPDATE ${table(existing.zone_id)} SET
             layer=COALESCE($2,layer), label=COALESCE($3,label),
             x=COALESCE($4,x), y=COALESCE($5,y), rotation=COALESCE($6,rotation),
             w=$7, h=$8, from_id=$9, to_id=$10, model_id=$11, unit_id=$12, attrs=$13
           WHERE id=$1 RETURNING *`,
          [
            id,
            input.layer ?? null,
            input.label ?? null,
            input.x ?? null,
            input.y ?? null,
            input.rotation ?? null,
            input.w === undefined ? existing.w : input.w,
            input.h === undefined ? existing.h : input.h,
            input.fromId === undefined ? existing.from_id : input.fromId,
            input.toId === undefined ? existing.to_id : input.toId,
            input.modelId === undefined ? existing.model_id : input.modelId,
            input.unitId === undefined ? existing.unit_id : input.unitId,
            input.attrs === undefined ? existing.attrs : input.attrs ? JSON.stringify(input.attrs) : null,
          ]
        );
        return elementDTO(row!);
      });
    },

    async moveElements(planId, items) {
      if (items.length === 0) return;
      await tx(async (client) => {
        const plan = await lock(client,planId);
        const ids = [...new Set(items.map((item) => item.id))];
        if (ids.length !== items.length) throw BadRequest("элемент указан для перемещения более одного раза");
        const found = await query<{ id: string;zone_id:string }>(client, `SELECT id,zone_id FROM plans.all_elements WHERE plan_id=$1 AND NOT locked AND id=ANY($2::uuid[])`, [planId, ids]);
        if (found.length !== ids.length) throw BadRequest("в запросе есть элементы другого плана");
        const owners=new Map(found.map(e=>[e.id,e.zone_id]));
        const sizes=new Map((await zones(client,plan)).map(z=>[z.id,{stage_w:z.stageW,stage_h:z.stageH}]));
        for (const it of items) {
          const zone=owners.get(it.id)!;
          validatePlanGeometry(sizes.get(zone)!, it);
          await query(
            client,
            `UPDATE ${table(zone)} SET x=$2, y=$3, rotation=COALESCE($4,rotation) WHERE id=$1 AND plan_id=$5`,
            [it.id, it.x, it.y, it.rotation ?? null, planId]
          );
        }
      });
    },

    async deleteElement(id) {
      await tx(async (client) => {
        const existing = await one<ElementRow>(client, `SELECT * FROM plans.all_elements WHERE id=$1`, [id]);
        if (!existing) throw NotFound("element", id);
        await lock(client,existing.plan_id);
        if (existing.locked) throw BadRequest("Основа закреплена");
        if (existing.kind !== "cable") {
          await query(client, `DELETE FROM ${table(existing.zone_id)} WHERE plan_id=$1 AND kind='cable' AND (from_id=$2 OR to_id=$2)`, [existing.plan_id, id]);
        }
        await query(client, `DELETE FROM ${table(existing.zone_id)} WHERE id=$1`, [id]);
      });
    },
  };
}
