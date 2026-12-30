import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_DATE_TIME_SETTINGS, type AppSettings, type AuthContext } from "@sever/contracts";
import { registerBillingRoutes } from "../src/modules/billing/routes.js";
import type { BillingService } from "../src/modules/billing/service.js";

describe("billing report delivery", () => {
  it.each([["EST-4","SEVER_EST-4.pdf"],["КП-4","SEVER_EST-KP-4.pdf"],["SEVER_EST-456","SEVER_EST-456.pdf"]])("uses one client document identifier in download and Telegram filename (%s)", async (number,filename) => {
    const app=Fastify();
    const deliver=vi.fn(async()=>({chatId:"123456",messageId:1}));
    registerBillingRoutes(app,{auth:async()=>({permissions:["finance.view","finance.manage"],telegramId:"123456"} as AuthContext)},{} as BillingService,{getDateTimeSettings:async()=>DEFAULT_DATE_TIME_SETTINGS} as AppSettings.AppSettingsService,deliver);
    const body={number,documentTitle:"Private title must not become filename",date:"2037-01-01",place:"Test",clientName:"Test",company:{name:"SEVER",requisites:"",phone:"",email:"",telegram:"",website:"",logoDataUrl:null},lang:"EN",currency:"EUR",rateToEUR:1,note:"",totalDiscountEUR:0,rentalPeriodDays:1,templateId:"sever_a4",templateVersion:1,lines:[{id:"1",section:"Equipment",name:"Test",count:"1",priceEUR:700,costEUR:0,comment:""}]};
    try {
      const download=await app.inject({method:"POST",url:"/api/projects/private-project-id/invoice/pdf",payload:body});
      expect(download.statusCode,download.body).toBe(200);
      expect(download.headers["content-disposition"]).toBe(`attachment; filename="${filename}"`);
      const telegram=await app.inject({method:"POST",url:"/api/projects/private-project-id/invoice/pdf/telegram",payload:body});
      expect(telegram.statusCode,telegram.body).toBe(200);
      expect(telegram.json()).toEqual({sent:true,filename});
      expect(deliver).toHaveBeenCalledWith("123456",expect.any(Buffer),filename);
    }finally{await app.close();}
  });
  it("sends the requested transaction statement to the linked Telegram chat", async () => {
    const app = Fastify();
    const transactionCashExportCsv = vi.fn(async () => "Date;Amount\r\n2026-11-01;10");
    const sendTelegramDocument = vi.fn(async () => ({ chatId: "123456", messageId: 7 }));
    registerBillingRoutes(
      app,
      { auth: async () => ({ permissions: ["finance.view"], telegramId: "123456" } as AuthContext) },
      { transactionCashExportCsv } as unknown as BillingService,
      {} as AppSettings.AppSettingsService,
      sendTelegramDocument,
    );

    const response = await app.inject({
      method: "POST",
      url: "/api/reports/transaction-export.csv/telegram?from=2026-11-01&to=2026-11-24",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ sent: true, filename: "sever-cash-transactions-2026-11-01-2026-11-24.csv" });
    expect(transactionCashExportCsv).toHaveBeenCalledWith({ from: "2026-11-01", to: "2026-11-24" });
    expect(sendTelegramDocument).toHaveBeenCalledWith(
      "123456",
      Buffer.from("Date;Amount\r\n2026-11-01;10", "utf8"),
      "sever-cash-transactions-2026-11-01-2026-11-24.csv",
      "Выписка по транзакциям SEVER за 2026-11-01 — 2026-11-24",
      "text/csv; charset=utf-8",
    );
    await app.close();
  });
});
