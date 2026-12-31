import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";
const seed = process.env.SITE_ORDER_SEED;
if (!seed) throw new Error("SITE_ORDER_SEED must identify a synthetic seed");
export default defineConfig({
  testDir: "./e2e-live", testMatch: "site-orders.spec.ts", timeout: 45_000, workers: 1,
  use: { baseURL: "http://127.0.0.1:4587", reducedMotion: "reduce", colorScheme: "dark", serviceWorkers: "block" },
  projects: [
    { name: "desktop-1440", use: { viewport: { width: 1440, height: 900 } } },
    { name: "desktop-1280", use: { viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    command: "node --import tsx test/site-order-browser-harness.ts", cwd: resolve("../api"), url: "http://127.0.0.1:4587/health", reuseExistingServer: false, timeout: 30_000,
    env: { DATABASE_URL: "postgres://sever:sever@127.0.0.1:55486/sever_test", NODE_ENV: "test", AUTH_DEV_BYPASS: "false", TELEGRAM_BOT_TOKEN: "", GOOGLE_MAPS_API_KEY: "", SEVER_SITE_WEBHOOK_TEST_SECRET: "", SYSTEM_OWNER_EMAIL: "", SYSTEM_OWNER_PASSWORD: "", SEVER_SITE_WORKER_ENABLED: "false", SEVER_SITE_IMPORT_ENABLED: "false", SEVER_SITE_CONVERSION_ENABLED: "true", WEB_DIST: resolve("dist") },
  },
});
