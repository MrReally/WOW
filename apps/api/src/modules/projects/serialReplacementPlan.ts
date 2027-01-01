/**
 * Pure admission/mark plan for the future transactional direct replacement command.
 * It must be called only after locking and re-reading state; it performs no movement.
 */
export type ReplaceStage = "prep" | "pickup" | "delivery" | "mount" | "show" | "dismantle" | "return";
export interface ReplacementUnit {
  id: string; modelId: string; status: string; currentProjectId: string | null;
  archived: boolean; hasOpenRepair: boolean;
}
export interface SerialReplacementState {
  projectId: string; active: boolean; turnoverClosed: boolean; stage: ReplaceStage;
  bookingQty: number; assignedIds: readonly string[]; modelId: string;
  serialPlanningOwned: boolean; isReserve: boolean;
  old: ReplacementUnit; next: ReplacementUnit;
  replacementHasOverlap: boolean; oldAssignedUnambiguously: boolean; newHasAnotherAssignment: boolean;
}
export interface SerialReplacementRequest {
  expectedStage: ReplaceStage; expectedAssignedIds: readonly string[]; reason: string;
  sendOldToRepair: boolean;
  confirmed: { checked: boolean; packed: boolean; picked: boolean; delivered: boolean; mounted: boolean; heldInReserve: boolean };
}
const sameIds = (left: readonly string[], right: readonly string[]) => left.length === right.length && new Set(left).size === left.length && new Set(right).size === right.length && left.every(id => right.includes(id));

export function planSerialReplacement(s: SerialReplacementState, r: SerialReplacementRequest) {
  const reject = (code: string) => { throw new Error(code); };
  if (!r.reason.trim()) reject("replacement_reason_required");
  if (!s.active || s.turnoverClosed || !["prep", "pickup", "delivery", "mount", "show"].includes(s.stage)) reject("replacement_stage_closed");
  if (s.stage !== r.expectedStage || !sameIds(s.assignedIds, r.expectedAssignedIds)) reject("replacement_stale");
  if (!s.serialPlanningOwned || !s.oldAssignedUnambiguously || s.assignedIds.length !== s.bookingQty || !s.assignedIds.includes(s.old.id)) reject("replacement_assignment_ambiguous");
  if (s.old.id === s.next.id || s.assignedIds.includes(s.next.id) || s.old.modelId !== s.modelId || s.next.modelId !== s.modelId || s.old.archived || s.next.archived) reject("replacement_model_or_identity");
  if (s.old.currentProjectId !== s.projectId || !(s.old.status === "in_repair" && s.old.hasOpenRepair || s.old.status === "on_project" && !s.old.hasOpenRepair && r.sendOldToRepair)) reject("replacement_old_disposition_unconfirmed");
  if (s.next.status !== "in_stock" || s.next.currentProjectId !== null || s.next.hasOpenRepair || s.replacementHasOverlap || s.newHasAnotherAssignment) reject("replacement_new_unavailable");
  const c = r.confirmed;
  if (!c.picked) reject("replacement_not_physically_issued");
  if (c.packed && !c.checked || c.delivered && !c.picked || (c.mounted || c.heldInReserve) && !c.delivered || c.mounted && c.heldInReserve || c.heldInReserve && !s.isReserve || c.mounted && s.isReserve) reject("replacement_marks_inconsistent");
  const marks: Array<{stage:ReplaceStage;status:string}> = [];
  if (c.checked) marks.push({stage:"prep",status:"ready"});
  if (c.packed) marks.push({stage:"prep",status:"packed"});
  if (c.picked) marks.push({stage:"pickup",status:"picked"});
  if (c.delivered) marks.push({stage:"delivery",status:"delivered"});
  if (c.mounted) marks.push({stage:"mount",status:"mounted"});
  if (c.heldInReserve) marks.push({stage:"mount",status:"held_in_reserve"});
  // Deliberately never claim return, collection, kit check or mount without explicit confirmation.
  return { assignedIds: s.assignedIds.map(id=>id===s.old.id?s.next.id:id), openRepair: s.old.status === "on_project", detachExistingRepair: s.old.status === "in_repair", marks, reason:r.reason.trim() };
}
