import type { Equipment } from "@sever/contracts";
import { query, type Sql } from "../../core/db.js";
import { peakBookedQuantity } from "./reservationAvailability.js";

type Booking = {model_id:string; project_id:string; starts_at:Date; ends_at:Date; qty:number; resolved_unit_ids:string[]};

// Read the target interval and currently active bookings together. A booking
// ending before the event can still explain a unit currently checked out.
export async function catalogAvailability(db:Sql, projectId:string, from:string, to:string,
  capacity:Map<string,Equipment.PlanningCapacity>, asOf:string) {
  const rows=await query<Booking>(db,`
    SELECT r.model_id,r.project_id,r.starts_at,r.ends_at,r.qty,r.resolved_unit_ids
    FROM projects.reservations r JOIN projects.projects p ON p.id=r.project_id
    WHERE r.model_id=ANY($1::uuid[]) AND p.status<>'cancelled'
      AND ((r.starts_at < $3 AND r.ends_at > $2) OR (r.starts_at <= $4 AND r.ends_at > $4))
  `,[[...capacity.keys()],from,to,asOf]);
  const grouped=new Map<string,Booking[]>();
  for(const row of rows){
    const list=grouped.get(row.model_id)??[];
    list.push(row);
    grouped.set(row.model_id,list);
  }
  const result=new Map<string,number|null>();
  const now=Date.parse(asOf), start=Date.parse(from), end=Date.parse(to);
  for(const [id,stock] of capacity){
    const bookings=grouped.get(id)??[];
    const active=bookings.filter(r=>+r.starts_at<=now && +r.ends_at>now);
    const linked=stock.issues.every(issue=>{
      if(!issue.projectId) return false;
      const matches=active.filter(r=>r.project_id===issue.projectId &&
        (!issue.unitId || r.resolved_unit_ids.includes(issue.unitId)));
      // A counted handover identifies a project, not a specific reservation.
      // Several candidate lines with different return times are ambiguous.
      if(!matches.length || new Set(matches.map(r=>+r.ends_at)).size!==1) return false;
      if(issue.unitId) return matches.length===1 && matches[0]!.qty>=matches[0]!.resolved_unit_ids.length;
      return matches.reduce((sum,r)=>sum+r.qty,0)>=issue.qty;
    });
    const other=bookings.filter(r=>r.project_id!==projectId && +r.starts_at<end && +r.ends_at>start);
    result.set(id,linked ? Math.max(0,stock.total-peakBookedQuantity(other)) : null);
  }
  return result;
}
