import { one, type Sql } from "../../core/db.js";
import { Forbidden } from "../../core/errors.js";

/** Called while holding the project movement lock; keeps an active assignment
 * locked until the entire physical movement commits. Pending invites do not count. */
export async function assertOperationsProjectScope(client: Sql, projectId: string, actorId: string, seesAll: boolean) {
  if (seesAll) return;
  const assignment = await one(client, "SELECT id FROM projects.assignments WHERE project_id=$1 AND user_id=$2 AND status IN ('added','accepted') ORDER BY id LIMIT 1 FOR SHARE", [projectId,actorId]);
  if (!assignment) throw Forbidden("Нет доступа к этому проекту");
}
