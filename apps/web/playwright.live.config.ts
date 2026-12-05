import { defineConfig } from "@playwright/test";

/** Runs against a real API on an isolated, seeded database (LIVE_BASE_URL). Not part of CI. */
export default defineConfig({
  testDir: "./e2e-live",
  timeout: 60_000,
  use: { baseURL: process.env.LIVE_BASE_URL ?? "http://localhost:4500", reducedMotion: "reduce", colorScheme: "dark" },
  projects: [
    { name: "desktop-1440", use: { viewport: { width: 1440, height: 900 } } },
    { name: "desktop-1280", use: { viewport: { width: 1280, height: 800 } } },
  ],
});
