import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { CURRENCIES, type AppSettings, type AuthContext, type Finance } from "@sever/contracts";
import type { RouteContext } from "../../core/module.js";
import { requirePermission } from "../../core/auth.js";
import { AppError, BadRequest } from "../../core/errors.js";
import type { BillingService } from "./service.js";
import { renderEstimatePdf } from "./pdf.js";

const invoicePdfSchema = z.object({
  number: z.string(),
  documentTitle: z.string().trim().max(240).optional().default(""),
  date: z.string(),
  place: z.string(),
  clientName: z.string(),
  company: z.object({
    name: z.string(),
    requisites: z.string(),
    phone: z.string(),
    email: z.string(),
    telegram: z.string(),
    website: z.string().optional().default("https://severbeo.rs"),
    logoDataUrl: z.string().max(3_000_000).regex(/^data:image\/(?:png|jpeg);base64,/).nullable().optional().default(null),
  }),
  lang: z.enum(["EN", "RU", "RS"]),
  currency: z.enum(CURRENCIES as [string, ...string[]]),
  rateToEUR: z.number().positive().nullable(),
  note: z.string(),
  totalDiscountEUR: z.number().nonnegative(),
  rentalPeriodDays: z.number().int().positive().optional().default(1),
  templateId: z.enum(["legacy", "sever_a4"]).optional().default("legacy"),
  templateVersion: z.number().int().positive().optional().default(1),
  lines: z.array(z.object({
    id: z.string(),
    section: z.string(),
    name: z.string(),
    count: z.string(),
    priceEUR: z.number(),
    originalPriceEUR: z.number().nonnegative().optional(),
    discountType: z.enum(["percent", "fixed_rsd", "fixed_eur"]).optional(),
    discountValue: z.number().nonnegative().optional(),
    costEUR: z.number(),
    comment: z.string(),
  }).refine((line) => line.discountType !== "percent" || (line.discountValue ?? 0) <= 100, {
    message: "percentage discount cannot exceed 100",
    path: ["discountValue"],
  })),
});

function pdfFilename(number: string): string {
  // Normalize the EST prefix once, but retain a separate legacy КП/KP number
  // namespace so e.g. EST-4 and КП-4 don't silently get the same filename.
  const safeNumber = number.trim().replace(/^(?:SEVER[_-])?EST[_-]/i, "").replace(/^КП([_-])/i, "KP$1").replace(/[^a-z0-9_-]+/gi, "-").replace(/^[-_]+|[-_]+$/g, "").slice(0, 80);
  return `SEVER_EST-${safeNumber || "unnumbered"}.pdf`;
}

type SendTelegramDocument = (
  chatId: string | null,
  document: Buffer,
  filename: string,
  caption?: string,
  contentType?: string,
) => Promise<{ chatId: string; messageId: number } | null>;

const fullExportFilename = () => `sever-full-export-${new Date().toISOString().slice(0, 10)}.csv`;
const transactionExportFilename = (from: string, to: string) => `sever-cash-transactions-${from}-${to}.csv`;
const transactionExportQuery = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).refine(value => value.from <= value.to, { message: "дата начала не может быть позже даты окончания" });

export function registerBillingRoutes(
  app: FastifyInstance,
  ctx: RouteContext,
  service: BillingService,
  appSettings: AppSettings.AppSettingsService,
  sendTelegramDocument: SendTelegramDocument,
  authorizeProject?: (auth: AuthContext, projectId: string) => Promise<void>, excludedSiteFinanceProjects?: (auth: AuthContext) => Promise<string[]>
): void {
  app.get<{ Params: { id: string } }>("/api/projects/:id/invoice", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.view", "finance.manage", "operations.finance.view", "operations.finance.manage", "operations.finance.writeoff");
    await authorizeProject?.(auth, req.params.id);
    return service.projectInvoice(req.params.id);
  });
  app.post<{ Params: { id: string } }>("/api/projects/:id/invoice/pdf", async (req, reply) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.view", "finance.manage");
    const body = invoicePdfSchema.parse(req.body) as Finance.EstimatePdfRequestDTO;
    const pdf = await renderEstimatePdf(body, await appSettings.getDateTimeSettings());
    return reply
      .header("Content-Type", "application/pdf")
      .header("Content-Disposition", `attachment; filename="${pdfFilename(body.number)}"`)
      .send(pdf);
  });
  app.post<{ Params: { id: string } }>("/api/projects/:id/invoice/pdf/telegram", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.view", "finance.manage");
    if (!auth.telegramId) throw BadRequest("К аккаунту не привязан Telegram");
    const body = invoicePdfSchema.parse(req.body) as Finance.EstimatePdfRequestDTO;
    const pdf = await renderEstimatePdf(body, await appSettings.getDateTimeSettings());
    const filename = pdfFilename(body.number);
    const sent = await sendTelegramDocument(auth.telegramId, pdf, filename);
    if (!sent) throw new AppError("telegram_delivery_failed", "Не удалось отправить PDF в Telegram. Убедитесь, что бот запущен и может писать вам.", 502);
    return { sent: true, filename };
  });
  app.get("/api/billing/client-debts", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.view", "finance.manage");
    const skip=await excludedSiteFinanceProjects?.(auth)??[]; return (await service.outstandingClientDebts()).filter(row=>!skip.includes(row.projectId));
  });
  app.get("/api/contractor-debts", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.view", "finance.manage");
    return service.contractorDebts(await excludedSiteFinanceProjects?.(auth));
  });
  app.get("/api/reports/full-export.csv", async (req, reply) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.view", "finance.manage");
    const csv = await service.fullExportCsv(auth.permissions.includes("projects.note.view"), await excludedSiteFinanceProjects?.(auth));
    return reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", `attachment; filename="${fullExportFilename()}"`)
      .send(csv);
  });
  app.get<{ Querystring: { from?: string; to?: string } }>("/api/reports/transaction-export.csv", async (req, reply) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.view", "finance.manage");
    const filter = transactionExportQuery.parse(req.query);
    if ((await excludedSiteFinanceProjects?.(auth))?.length) throw new AppError("forbidden", "Site finance access is required for complete cash-book export", 403); const csv = await service.transactionCashExportCsv(filter);
    return reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header("Content-Disposition", `attachment; filename="${transactionExportFilename(filter.from, filter.to)}"`)
      .send(csv);
  });
  app.post<{ Querystring: { from?: string; to?: string } }>("/api/reports/transaction-export.csv/telegram", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.view", "finance.manage");
    if (!auth.telegramId) throw BadRequest("К аккаунту не привязан Telegram");
    const filter = transactionExportQuery.parse(req.query);
    if ((await excludedSiteFinanceProjects?.(auth))?.length) throw new AppError("forbidden", "Site finance access is required for complete cash-book export", 403); const csv = await service.transactionCashExportCsv(filter);
    const filename = transactionExportFilename(filter.from, filter.to);
    const sent = await sendTelegramDocument(
      auth.telegramId,
      Buffer.from(csv, "utf8"),
      filename,
      `Выписка по транзакциям SEVER за ${filter.from} — ${filter.to}`,
      "text/csv; charset=utf-8",
    );
    if (!sent) throw new AppError("telegram_delivery_failed", "Не удалось отправить CSV в Telegram. Убедитесь, что бот запущен и может писать вам.", 502);
    return { sent: true, filename };
  });
  app.post("/api/reports/full-export.csv/telegram", async (req) => {
    const auth = await ctx.auth(req);
    requirePermission(auth, "finance.view", "finance.manage");
    if (!auth.telegramId) throw BadRequest("К аккаунту не привязан Telegram");
    const csv = await service.fullExportCsv(auth.permissions.includes("projects.note.view"), await excludedSiteFinanceProjects?.(auth));
    const filename = fullExportFilename();
    const sent = await sendTelegramDocument(
      auth.telegramId,
      Buffer.from(csv, "utf8"),
      filename,
      "Полный экспорт проектов SEVER",
      "text/csv; charset=utf-8",
    );
    if (!sent) throw new AppError("telegram_delivery_failed", "Не удалось отправить CSV в Telegram. Убедитесь, что бот запущен и может писать вам.", 502);
    return { sent: true, filename };
  });
}
