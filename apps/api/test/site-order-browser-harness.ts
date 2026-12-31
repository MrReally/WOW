/** Dedicated test-only loopback server. Never invokes main.ts or schedulers. */
const connection = new URL(process.env.DATABASE_URL ?? "");
if (connection.protocol !== "postgres:" || connection.hostname !== "127.0.0.1" || connection.port !== "55486" || connection.pathname !== "/sever_test") throw new Error("Requires isolated 55486 sever_test");
for (const key of ["TELEGRAM_BOT_TOKEN", "GOOGLE_MAPS_API_KEY", "SEVER_SITE_WEBHOOK_TEST_SECRET", "SYSTEM_OWNER_EMAIL", "SYSTEM_OWNER_PASSWORD"]) if (process.env[key]) throw new Error(`Unexpected provider or credential: ${key}`);
if (process.env.AUTH_DEV_BYPASS !== "false" || process.env.NODE_ENV === "production" || process.env.SEVER_SITE_WORKER_ENABLED !== "false" || process.env.SEVER_SITE_IMPORT_ENABLED !== "false") throw new Error("Requires real synthetic auth and disabled workers");
// No outbound HTTP, including from a route accidentally contacted by the browser.
globalThis.fetch = async () => { throw new Error("Outbound HTTP is disabled in browser QA"); };
const { pool, closePool } = await import("../src/core/db.js");
const { buildApp } = await import("../src/app.js");
const db = (await pool.query<{ name: string; port: number }>("SELECT current_database() AS name, inet_server_port() AS port")).rows[0];
if (db?.name !== "sever_test" || db.port !== 55486) throw new Error("Database identity mismatch");
const { app } = await buildApp();
await app.listen({ host: "127.0.0.1", port: 4587 });
for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, async () => { await app.close(); await closePool(); process.exit(0); });
