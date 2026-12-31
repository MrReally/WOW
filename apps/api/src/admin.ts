import type { FastifyInstance } from "fastify";
import { createReadStream } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { AuthContext } from "@sever/contracts";
import type { RouteContext } from "./core/module.js";
import { requirePermission } from "./core/auth.js";
import { AppError, BadRequest, Conflict, Forbidden } from "./core/errors.js";
import { resetSchemas } from "./core/reset.js";
import { runMigrations } from "./core/migrate.js";
import { seedDemo } from "./seedData.js";
import type { Wiring } from "./registry.js";
import { env } from "./env.js";
import { createDatabaseBackup, databaseToolsStatus, MAX_RESTORE_BYTES, restoreDatabaseBackup } from "./core/databaseBackup.js";
import { startMaintenance, stopMaintenance } from "./core/maintenance.js";
import { sendTelegramDocument } from "./core/telegram.js";

const resetSchema = z.object({ mode: z.enum(["demo", "empty"]) });

function dataResetStatus() {
  const available = !env.isProd || env.allowDataReset;
  return {
    available,
    reason: available ? null : "disabled_in_production",
  };
}

// Operational endpoints that span all modules (not a domain module). Lives at
// the composition layer because only the host knows the whole graph.
export function registerAdminRoutes(app: FastifyInstance, ctx: RouteContext, wiring: Wiring): void {
  let restoreRunning = false;
  /** A dump holds the signed site orders with customer contacts, so once any exist only the owner may take one. */
  const requireBackupAccess = async (auth: AuthContext) => {
    requirePermission(auth, "data.backup");
    if (!auth.isOwner && await wiring.siteIntegration.service.hasStoredOrders()) throw Forbidden("backup with site orders is available to the owner only");
  };

  app.get("/api/admin/backup-status", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "data.backup");
    const tools = await databaseToolsStatus();
    return {
      available: tools.available,
      restoreAvailable: tools.available && (!env.isProd || env.allowDataRestore),
      reason: tools.available ? null : "postgres_tools_missing",
      restoreReason: tools.available && env.isProd && !env.allowDataRestore ? "restore_disabled_in_production" : null,
      maxRestoreBytes: MAX_RESTORE_BYTES,
    };
  });

  app.get("/api/admin/backup", async (req, reply) => {
    const auth = await ctx.auth(req);
    await requireBackupAccess(auth);
    const tools = await databaseToolsStatus();
    if (!tools.available) throw new AppError("backup_unavailable", "На сервере не установлены PostgreSQL backup tools", 503);
    const backup = await createDatabaseBackup();
    reply.raw.once("close", () => void backup.cleanup());
    return reply
      .header("content-type", "application/vnd.postgresql.custom")
      .header("content-disposition", `attachment; filename="${backup.filename}"`)
      .header("content-length", String(backup.size))
      .header("cache-control", "no-store")
      .send(createReadStream(backup.file));
  });

  app.post("/api/admin/backup/telegram", async (req) => {
    const auth = await ctx.auth(req);
    await requireBackupAccess(auth);
    if (!auth.telegramId) throw BadRequest("К аккаунту не привязан Telegram");
    const tools = await databaseToolsStatus();
    if (!tools.available) throw new AppError("backup_unavailable", "На сервере не установлены PostgreSQL backup tools", 503);
    const backup = await createDatabaseBackup();
    try {
      const sent = await sendTelegramDocument(
        auth.telegramId,
        await readFile(backup.file),
        backup.filename,
        `Резервная копия PostgreSQL SEVER · ${(backup.size / 1024 / 1024).toFixed(2)} МБ`,
        "application/vnd.postgresql.custom",
      );
      if (!sent) throw new AppError("telegram_delivery_failed", "Не удалось отправить резервную копию в Telegram. Проверьте, что бот запущен, может писать вам и размер файла поддерживается Telegram.", 502);
      return { sent: true, filename: backup.filename, size: backup.size };
    } finally {
      await backup.cleanup();
    }
  });

  app.post("/api/admin/restore", { bodyLimit: MAX_RESTORE_BYTES }, async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "data.restore");
    if (env.isProd && !env.allowDataRestore) throw Forbidden("database restore is disabled in production");
    if (restoreRunning) throw Conflict("database restore is already running");
    if (req.headers["x-sever-restore-confirm"] !== "RESTORE") throw BadRequest("restore confirmation is required");
    if (!Buffer.isBuffer(req.body) || req.body.length < 5) throw BadRequest("backup file is empty");
    if (req.body.length > MAX_RESTORE_BYTES) throw new AppError("backup_too_large", "backup file is too large", 413);
    const tools = await databaseToolsStatus();
    if (!tools.available) throw new AppError("restore_unavailable", "На сервере не установлены PostgreSQL backup tools", 503);

    const dir = await mkdtemp(join(tmpdir(), "sever-restore-"));
    const file = join(dir, "uploaded.dump");
    restoreRunning = true;
    startMaintenance("database_restore");
    try {
      await writeFile(file, req.body);
      const result = await restoreDatabaseBackup(file);
      return { ok: true, safetyBackupFile: result.safetyBackupFile, restoredAt: new Date().toISOString() };
    } finally {
      restoreRunning = false;
      stopMaintenance();
      await rm(dir, { recursive: true, force: true });
    }
  });

  app.get("/api/admin/reset-status", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "data.reset");
    return dataResetStatus();
  });

  app.post("/api/admin/reset", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "data.reset");
    if (!dataResetStatus().available) {
      throw Forbidden("data reset is disabled in production");
    }
    const { mode } = resetSchema.parse(req.body);

    await resetSchemas();
    await runMigrations();
    if (mode === "demo") {
      await seedDemo({
        people: wiring.people.service,
        equipment: wiring.equipment.service,
        projects: wiring.projects.service,
        finance: wiring.finance.service,
        venues: wiring.venues.service,
        plans: wiring.plans.service,
        catalog: wiring.catalog.service,
        supplies: wiring.supplies.service,
      });
    }
    return { ok: true, mode };
  });
}
