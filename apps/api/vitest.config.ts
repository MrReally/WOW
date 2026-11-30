import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    setupFiles: ["./test/setup.ts"],
    // Migration tests deliberately exercise legacy upgrades by changing DDL.
    // Keep files serial so those schema transitions cannot deadlock with an
    // otherwise independent suite migrating at the same time.
    fileParallelism: false,
  },
});
