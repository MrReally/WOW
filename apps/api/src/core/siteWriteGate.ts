import { env } from "../env.js";
import type { Sql } from "./db.js";

/** The dark release cannot accept writes even with an accidentally configured secret or flags. */
export class SiteWritesDisabledError extends Error {
  constructor() { super("Site writes are restricted to the isolated sever_test database outside production"); }
}

export function assertSiteWriteEnvironment(): void {
  if (env.isProd) throw new SiteWritesDisabledError();
}

/** Ask the actual connection, not the configured URL; never infer DB identity from a string. */
export async function assertSiteWriteDatabase(sql: Sql): Promise<void> {
  assertSiteWriteEnvironment();
  if ((await sql.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name !== "sever_test")
    throw new SiteWritesDisabledError();
}
