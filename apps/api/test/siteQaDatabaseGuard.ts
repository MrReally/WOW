import type { Pool } from "pg";
import { resolve } from "node:path";

// Test-only: a distinct isolated loopback cluster is required, and identity is
// verified against the actual data_directory before any fixture writes.
const normalized = (p: string) => resolve(p).replaceAll("\\", "/").toLowerCase();
export function siteQaConnection(): { port: number; data: string } {
  if (process.env.NODE_ENV !== "test") throw new Error("Site QA requires NODE_ENV=test");
  const url = new URL(process.env.DATABASE_URL ?? "");
  const data = process.env.SEVER_TEST_PGDATA;
  if (url.protocol !== "postgres:" || url.hostname !== "127.0.0.1" || url.pathname !== "/sever_test" || url.username !== "sever" || !data) throw new Error("Site QA requires explicit isolated database");
  return { port: Number(url.port), data: normalized(data) };
}
export async function assertSiteQaDb(pool: Pool, kind: "bridge" | "browser"): Promise<void> {
  const expected = siteQaConnection();
  const legacy = kind === "bridge" ? expected.port >= 50000 && expected.data.includes("/site-staging-31dec/") : expected.port === 55486 && (expected.data.includes("/site-integration-31dec/") || expected.data.includes("/site-integration-codex-qa-31dec-v2/"));
  const release = expected.port === 55523 && expected.data.endsWith("/site-release-jan1/_qa/state/isolated-pg17");
  if (!legacy && !release) throw new Error("Site QA requires its designated independent workspace/port");
  const current = (await pool.query<{ name: string; addr: string; port: number; data: string }>("SELECT current_database() AS name, host(inet_server_addr()) AS addr, inet_server_port() AS port, current_setting('data_directory') AS data")).rows[0];
  if (!current || current.name !== "sever_test" || current.addr !== "127.0.0.1" || current.port !== expected.port || normalized(current.data) !== expected.data) throw new Error("Site QA database identity mismatch");
}
