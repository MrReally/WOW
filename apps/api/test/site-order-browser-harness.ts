/** Dedicated test-only loopback server. Never invokes main.ts or schedulers. */
import { assertSiteQaDb, siteQaConnection } from "./siteQaDatabaseGuard.js";
const connection = siteQaConnection();
const listenPort = ({ 55486: 4587, 55523: 4593 } as Record<number,number>)[connection.port];
if (!listenPort) throw new Error("Requires designated site browser QA port");
for (const key of ["TELEGRAM_BOT_TOKEN", "GOOGLE_MAPS_API_KEY", "SEVER_SITE_WEBHOOK_TEST_SECRET", "SYSTEM_OWNER_EMAIL", "SYSTEM_OWNER_PASSWORD"]) if (process.env[key]) throw new Error(`Unexpected provider or credential: ${key}`);
if (process.env.AUTH_DEV_BYPASS !== "false" || process.env.NODE_ENV === "production" || process.env.SEVER_SITE_WORKER_ENABLED !== "false" || process.env.SEVER_SITE_IMPORT_ENABLED !== "false") throw new Error("Requires real synthetic auth and disabled workers");
// No outbound HTTP, including from a route accidentally contacted by the browser.
globalThis.fetch = async () => { throw new Error("Outbound HTTP is disabled in browser QA"); };
const { pool, closePool } = await import("../src/core/db.js");
const { buildApp } = await import("../src/app.js");
await assertSiteQaDb(pool, "browser");
const { app } = await buildApp();
await app.listen({ host: "127.0.0.1", port: listenPort });
for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, async () => { await app.close(); await closePool(); process.exit(0); });
