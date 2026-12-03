import { spawnSync } from "node:child_process";
import path from "node:path";
import pg from "pg";

const args = process.argv.slice(2);
if (args[0] === "--") args.shift();
const mode = args[0] === "run" || args[0] === "watch" ? args.shift() : null;
const watch = mode === "watch" || args.includes("--watch");
const vitestArgs = watch ? ["--watch", ...args.filter(arg => arg !== "--watch")] : ["run", ...args];
const fullRun = !watch && args.length === 0;
const databaseUrl = process.env.TEST_DATABASE_URL;
const expectedDataDir = process.env.SEVER_TEST_PGDATA;
if (!databaseUrl || !expectedDataDir || !path.isAbsolute(expectedDataDir)) {
  throw new Error("Set TEST_DATABASE_URL and absolute SEVER_TEST_PGDATA for the isolated test cluster.");
}
const target = new URL(databaseUrl);
const testPort = process.env.SEVER_TEST_PORT ?? "55432";
if (!/^\d+$/.test(testPort) || Number(testPort) < 1024 || Number(testPort) > 65535) throw new Error("Invalid SEVER_TEST_PORT.");
if (!["postgres:", "postgresql:"].includes(target.protocol) || target.hostname !== "127.0.0.1" || target.port !== testPort || target.pathname !== "/sever_test" || target.search || target.hash) {
  throw new Error("API tests require 127.0.0.1 at SEVER_TEST_PORT, with database sever_test and no URL options.");
}
const client = new pg.Client({ connectionString: databaseUrl });
await client.connect();
try {
  const { rows: [server] } = await client.query("SELECT current_setting('data_directory') AS data_dir, host(inet_server_addr()) AS address, inet_server_port() AS port");
  const normalize = value => path.resolve(value).replaceAll("\\", "/").toLowerCase();
  // Containerized CI sees the container's address and internal port, while
  // the client still connects only through the loopback URL checked above.
  const nativeEndpointMismatch = process.platform === "win32" && (server.address !== "127.0.0.1" || server.port !== Number(testPort));
  if (normalize(server.data_dir) !== normalize(expectedDataDir) || nativeEndpointMismatch) {
    throw new Error("Test server identity does not match SEVER_TEST_PGDATA on the requested loopback port.");
  }
} finally { await client.end(); }
const testEnv = { ...process.env, DATABASE_URL: databaseUrl, TEST_DATABASE_URL: databaseUrl };
function run(cli, cliArgs) {
  const result = spawnSync(process.execPath, [cli, ...cliArgs], { cwd: process.cwd(), env: testEnv, stdio: "inherit" });
  if (result.error) throw result.error;
  return result.status ?? 1;
}
const vitest = "./node_modules/vitest/vitest.mjs";
if (fullRun) {
  const ddl = run(vitest, ["run", "test/site-integration-postgres.test.ts", "--no-file-parallelism"]);
  process.exitCode = ddl || run(vitest, ["run", "--exclude", "test/site-integration-postgres.test.ts", "--no-file-parallelism"]);
} else {
  process.exitCode = run(vitest, vitestArgs);
}

