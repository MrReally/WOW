import { ApiError } from "../lib/api.ts";
import { useSession } from "./session.ts";

// Answers with site customers in them depend on who asks. These helpers keep
// one account's answer from ever being shown to the next one in the same tab.

/** Query-key part for one user with one exact set of permissions. Put it last to keep prefix invalidation working. */
export function useSessionScope(): readonly [string | null, string] {
  const { user, permissions } = useSession();
  return [user?.id ?? null, [...(permissions ?? [])].sort().join(",")];
}

export const isDenied = (error: unknown) => error instanceof ApiError && [401, 403, 404].includes(error.status);

/** A refusal is final at once: a retry would leave the old data on screen meanwhile. */
export const retryUnlessDenied = (failures: number, error: unknown) => failures < 1 && !isDenied(error);
