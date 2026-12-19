import type { Equipment } from "@sever/contracts";
import { query, type Sql } from "../../core/db.js";

// Include issues in the planning pool only provisionally. Projects must match
// each issue to an active booking before publishing any numeric forecast.
export async function planningCapacity(db: Sql, models: Pick<Equipment.EquipmentModelDTO,"id"|"trackingMode">[]) {
  const result = new Map<string,Equipment.PlanningCapacity>();
  for(const model of models) result.set(model.id,{total:0,issues:[]});
  if(!models.length) return result;
  const serial = models.filter(m=>m.trackingMode==="serial").map(m=>m.id);
  const counted = models.filter(m=>m.trackingMode==="quantity" || m.trackingMode==="cable").map(m=>m.id);
  const rows=await query<{model_id:string; total:number|null; project_id:string|null; unit_id:string|null; qty:number}>(db,`
    WITH totals AS (
      SELECT model_id,sum(total_qty) AS total FROM equipment.model_stock
      WHERE model_id=ANY($2::uuid[]) GROUP BY model_id
    ), unavailable AS (
      SELECT model_id,
        greatest(0,sum(CASE action WHEN 'sent_to_repair' THEN qty WHEN 'back_from_repair' THEN -qty ELSE 0 END)) +
        greatest(0,sum(CASE action WHEN 'sent_to_contractor' THEN qty WHEN 'back_from_contractor' THEN -qty ELSE 0 END)) AS qty
      FROM equipment.journal WHERE model_id=ANY($2::uuid[]) AND qty IS NOT NULL GROUP BY model_id
    ), serial AS (
      SELECT * FROM equipment.units
      WHERE model_id=ANY($1::uuid[]) AND archived_at IS NULL AND installed_venue_id IS NULL
        AND (status='on_project' OR (status IN ('in_stock','reserved') AND warehouse_id IS NOT NULL))
    )
    SELECT model_id,greatest(0,total-coalesce(qty,0)) AS total,NULL::uuid AS project_id,NULL::uuid AS unit_id,0 AS qty
      FROM totals LEFT JOIN unavailable USING(model_id)
    UNION ALL
    SELECT model_id,count(*),NULL,NULL,0 FROM serial GROUP BY model_id
    UNION ALL
    SELECT model_id,NULL,current_project_id,id,1 FROM serial
      WHERE status IN ('on_project','reserved') OR current_project_id IS NOT NULL
    UNION ALL
    SELECT model_id,NULL,project_id,NULL,
      sum(CASE WHEN action='issued' THEN qty ELSE -qty END)
      FROM equipment.journal WHERE model_id=ANY($2::uuid[]) AND qty IS NOT NULL
        AND action IN ('issued','returned','return_incomplete') GROUP BY model_id,project_id
  `,[serial,counted]);
  for(const row of rows){
    const capacity=result.get(row.model_id)!;
    if(row.total!==null) capacity.total=Number(row.total);
    else if(Number(row.qty)>0) capacity.issues.push({projectId:row.project_id,unitId:row.unit_id,qty:Number(row.qty)});
  }
  return result;
}
