import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SiteOrderDetailDTO, SiteConversionPreviewDTO } from "@sever/contracts/site-integration";
import { useSession } from "../src/app/session.ts";
import { useTransportDebts } from "../src/features/finance/hooks.ts";
import { useBackofficeData } from "../src/features/backoffice/hooks.ts";
import { useOperationClients } from "../src/features/operations/hooks.ts";
import { useClients } from "../src/features/projects/hooks.ts";
import { useGlobalSearchData } from "../src/features/search/hooks.ts";
import { useProjectSiteOrder } from "../src/features/siteOrders/hooks.ts";
import { SiteOrderPanel } from "../src/features/siteOrders/SiteOrderPanel.tsx";
import { SiteOrdersEntry, SiteOrdersPage } from "../src/features/siteOrders/SiteOrdersPage.tsx";

/** Real hooks and screens over a stubbed network; every customer here is synthetic. */
const ALL = ["siteOrders.view", "siteOrders.manage", "projects.view", "projects.manage", "finance.view"];
const name = (ru: string) => ({ ru, sr: ru, en: ru });
const order = (change: Partial<SiteOrderDetailDTO> = {}): SiteOrderDetailDTO => ({
  id: "o1", externalOrderId: "site-1", state: "attention", status: "needs_review", receivedAt: "2026-11-08T12:00:00Z", projectId: null,
  source: {
    createdAt: "2026-11-08T12:00:00Z", lang: "ru",
    customer: { name: "Клиент Первый", phone: "+381600000001", telegram: "", instagram: "", other: "", preferred: ["call"] },
    delivery: { type: "delivery", address: "Тестовая 1" },
    rental: { start: "2030-05-10", end: "2030-05-12", pickupTime: "10:00", returnTime: "11:00", days: 2 },
    items: [{ lineId: "l1", name: name("Радиосистема"), quantity: 2 }],
  },
  quote: { currency: "EUR", lines: [{ lineId: "l1", name: name("Радиосистема"), quantity: 2, unitDailyPrice: 12.35 }], perDay: 24.7, rentalDays: 2, discountPercent: 0, total: 49.4, verified: false },
  quoteHidden: false, requestedEquipment: [],
  review: { code: "unknown_product_mapping", reasons: ["unknown_product"], canRetry: true, canDismiss: true },
  history: [], version: "v1", ...change,
});

type Reply = [status: number, body: unknown] | Promise<[number, unknown]>;
let me: { id: string; permissions: string[] };
let replies: Record<string, () => Reply>;
let calls: { method: string; path: string; body: unknown }[];
let client: QueryClient;

beforeEach(() => {
  me = { id: "u1", permissions: ALL };
  calls = [];
  replies = {
    "GET /api/people/me": () => [200, { user: { id: me.id }, permissions: me.permissions, isOwner: false }],
    "GET /api/site-orders/summary": () => [200, { enabled: true, needsAttention: 3 }],
    "GET /api/site-orders/o1": () => [200, order()],
  };
  client = new QueryClient();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace("http://localhost:4000", ""), key = `${init.method} ${path.split("?")[0]}`;
    calls.push({ method: init.method!, path, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const [status, body] = await (replies[key]?.() ?? [200, []]);
    return new Response(JSON.stringify(status < 400 ? body : { error: { code: "x", message: "refused" } }), { status });
  }));
});
afterEach(() => { client.clear(); vi.unstubAllGlobals(); });

const show = (ui: JSX.Element) => render(<QueryClientProvider client={client}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);
const openOrder = () => show(<SiteOrdersPage orderId="o1" onOpen={() => {}} />);
const refetch = (part: string) => act(async () => { await client.refetchQueries({ predicate: query => query.queryKey.includes(part) }).catch(() => undefined); });
const cached = () => JSON.stringify(client.getQueryCache().getAll().filter(query => query.queryKey[0] === "site-orders").map(query => query.state.data));
const block = (title: string) => within(screen.getByRole("region", { name: title }));
const sent = () => calls.filter(call => call.method === "POST");

describe("site order screen", () => {
  it("keeps the site quote, the request and the bookings apart", async () => {
    replies["GET /api/site-orders/o1"] = () => [200, order({
      projectId: "p1", state: "imported", review: { code: null, reasons: [], canRetry: false, canDismiss: false },
      requestedEquipment: [{ id: "r1", lineId: "l1", targetKind: "own_model", name: "AKG SR40", contractorName: null, siteQuantity: 2, requestedQuantity: 2 }, { id: "r2", lineId: "l1", targetKind: "own_model", name: "AKG HT40", contractorName: null, siteQuantity: 2, requestedQuantity: 2 }],
      quote: { ...order().quote!, verified: true },
    })];
    replies["GET /api/projects/p1/reservations"] = () => [200, [{ id: "b1", modelId: "m1", qty: 7, isReserve: false }]];
    replies["GET /api/projects/p1/contractor-items"] = () => [200, [{ id: "c1", name: "Подтверждённый экран", qty: 1, booked: true }, { id: "c2", name: "Плановый экран", qty: 1, booked: false }]];
    replies["GET /api/equipment/models"] = () => [200, [{ id: "m1", name: "Забронированный пульт" }]];
    openOrder();
    expect(await screen.findByText("Забронированный пульт")).toBeTruthy();

    // One priced line for the pair that the catalog splits in two.
    expect(block("Расчёт с сайта").getAllByRole("listitem")).toHaveLength(1);
    expect(block("Расчёт с сайта").getByText("Проверен")).toBeTruthy();
    expect(block("Запрошено").getAllByRole("listitem")).toHaveLength(2);
    expect(block("Запрошено").getByText("Не бронь")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Запрошено" }).textContent).not.toContain("€");
    expect(block("Забронировано").getAllByRole("listitem").map(item => item.textContent)).toEqual(["Забронированный пульт7 шт.", "Подтверждённый экранПодрядчик, бронь подтверждена1 шт."]);
    expect(screen.queryByRole("button", { name: /Повторить|Отклонить/ })).toBeNull();
  });

  it("hides the sums without finance.view and marks an unchecked quote", async () => {
    openOrder();
    expect(await screen.findByText("Не проверен")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Забронировано" }).textContent).toContain("Проекта ещё нет");
    replies["GET /api/site-orders/o1"] = () => [200, order({ quote: null, quoteHidden: true })];
    await refetch("one");
    expect(await screen.findByText("Нет доступа к суммам")).toBeTruthy();
    expect(document.body.textContent).not.toContain("€");
  });

  it("says so when the signed data is damaged", async () => {
    replies["GET /api/site-orders/o1"] = () => [200, order({ source: null, quote: null, review: { code: "signed_body_digest_mismatch", reasons: [], canRetry: false, canDismiss: true } })];
    openOrder();
    expect(await screen.findByText("Данные заявки повреждены")).toBeTruthy();
    expect(screen.getByText("Состав недоступен")).toBeTruthy();
    expect(screen.getByText("Расчёт недоступен")).toBeTruthy();
  });
});

describe("site order decisions", () => {
  it("retries once with the version on screen and asks again after a conflict", async () => {
    let version = "v1";
    replies["GET /api/site-orders/o1"] = () => [200, order({ version })];
    replies["POST /api/site-orders/o1/retry"] = () => { version = "v2"; return [409, null]; };
    openOrder();
    fireEvent.click(await screen.findByRole("button", { name: "Повторить проверку" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Заявка уже изменилась");
    expect(sent()).toEqual([{ method: "POST", path: "/api/site-orders/o1/retry", body: { version: "v1" } }]);

    replies["POST /api/site-orders/o1/retry"] = () => [200, order()];
    await waitFor(() => expect((screen.getByRole("button", { name: "Повторить проверку" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Повторить проверку" }));
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1]!.body).toEqual({ version: "v2" });
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("dismisses only after a reason is given, and can be cancelled", async () => {
    replies["POST /api/site-orders/o1/dismiss"] = () => [200, order({ state: "dismissed" })];
    openOrder();
    fireEvent.click(await screen.findByRole("button", { name: "Отклонить" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Отмена" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Отклонить" }));
    const dialog = within(screen.getByRole("dialog"));
    const confirm = dialog.getByRole("button", { name: "Отклонить заявку" }) as HTMLButtonElement;
    fireEvent.change(dialog.getByLabelText("Причина"), { target: { value: "  ab " } });
    expect(confirm.disabled).toBe(true);
    expect(sent()).toEqual([]);

    // The order changes behind the open dialog: the decision still names what the user saw.
    replies["GET /api/site-orders/o1"] = () => [200, order({ version: "v2" })];
    await refetch("one");
    fireEvent.change(dialog.getByLabelText("Причина"), { target: { value: " Дубль " } });
    fireEvent.click(confirm);
    await waitFor(() => expect(sent()).toEqual([{ method: "POST", path: "/api/site-orders/o1/dismiss", body: { version: "v1", reason: "Дубль" } }]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("site order access", () => {
  it("offers no entry and asks nothing without the queue permissions or the queue itself", async () => {
    const asked = () => calls.filter(call => call.path.startsWith("/api/site-orders"));
    for (const permissions of [["projects.view", "projects.manage"], ["projects.view", "siteOrders.view"]]) {
      me = { id: "u1", permissions };
      client.clear();
      const view = show(<><SiteOrdersEntry /><SiteOrdersPage orderId="o1" onOpen={() => {}} /></>);
      await waitFor(() => expect(client.getQueryState(["me"])?.status).toBe("success"));
      expect(await screen.findByText("Заявки с сайта недоступны")).toBeTruthy();
      expect(screen.queryByRole("link")).toBeNull();
      expect(asked()).toEqual([]);
      view.unmount();
    }
    me = { id: "u1", permissions: ALL };
    client.clear();
    replies["GET /api/site-orders/summary"] = () => [200, { enabled: false, needsAttention: 0 }];
    const view = show(<SiteOrdersEntry />);
    await waitFor(() => expect(asked()).toHaveLength(1));
    expect(screen.queryByRole("link")).toBeNull();
    view.unmount();
    client.clear();
    replies["GET /api/site-orders/summary"] = () => [200, { enabled: true, needsAttention: 3 }];
    show(<SiteOrdersEntry />);
    expect((await screen.findByRole("link")).textContent).toBe("Заявки с сайта · 3");
  });

  it("shows the next account nothing of the previous one, even before its own answer", async () => {
    openOrder();
    expect(await screen.findByText("Клиент Первый")).toBeTruthy();
    replies["GET /api/site-orders/o1"] = () => new Promise(() => {});
    me = { id: "u2", permissions: ALL };
    await refetch("me");
    await waitFor(() => expect(screen.queryByText("Клиент Первый")).toBeNull());
    await waitFor(() => expect(cached()).not.toContain("Клиент Первый"));
  });

  it("does not leave site customers in the ordinary client list, card list or search for the next account", async () => {
    const real = { id: "c1", name: "Клиент Первый", contacts: "+381600000001", createdAt: "2026-11-08T12:00:00Z" };
    function Consumers() {
      const { can } = useSession();
      const lists = [useClients().data, useOperationClients().data, useBackofficeData(can).clients.data, useGlobalSearchData(true).clients.data];
      return <p>{JSON.stringify(lists)}</p>;
    }
    const everything = () => JSON.stringify(client.getQueryCache().getAll().map(query => query.state.data));
    replies["GET /api/clients"] = () => [200, [real]];
    const view = show(<Consumers />);
    await waitFor(() => expect(document.body.textContent!.split("Клиент Первый")).toHaveLength(5));

    // The existing prefixes still refresh every consumer.
    const asked = () => calls.filter(call => call.path === "/api/clients").length;
    const before = asked();
    await act(() => client.invalidateQueries({ queryKey: ["clients"] }));
    expect(asked()).toBe(before + 1);
    await act(() => client.invalidateQueries({ queryKey: ["bo"] }));
    expect(asked()).toBe(before + 2);

    // A different user, whose own answer has not arrived yet.
    replies["GET /api/clients"] = () => new Promise(() => {});
    me = { id: "u2", permissions: ["projects.view"] };
    await refetch("me");
    await waitFor(() => expect(document.body.textContent).toBe("[null,null,null,null]"));
    await waitFor(() => expect(everything()).not.toMatch(/Клиент Первый|600000001/));
    view.unmount();

    // The same user after a refusal.
    me = { id: "u1", permissions: ALL };
    client.clear();
    replies["GET /api/clients"] = () => [200, [real]];
    show(<Consumers />);
    await waitFor(() => expect(document.body.textContent).toContain("Клиент Первый"));
    replies["GET /api/clients"] = () => [403, null];
    await refetch("clients");
    await waitFor(() => expect(document.body.textContent).toBe("[null,null,null,null]"));
  });

  it("drops the quote as soon as finance.view is taken away", async () => {
    openOrder();
    expect(await screen.findByText("Не проверен")).toBeTruthy();
    replies["GET /api/site-orders/o1"] = () => new Promise(() => {});
    me = { id: "u1", permissions: ALL.filter(key => key !== "finance.view") };
    await refetch("me");
    await waitFor(() => expect(document.body.textContent).not.toContain("€"));
    await waitFor(() => expect(cached()).not.toContain("49.4"));
  });

  it.each([401, 403, 404, 500])("hides an order and a list already on screen when a refetch answers %i", async status => {
    openOrder();
    expect(await screen.findByText("Клиент Первый")).toBeTruthy();
    replies["GET /api/site-orders/o1"] = () => [status, null];
    void client.refetchQueries({ predicate: query => query.queryKey.includes("one") });
    await waitFor(() => expect(screen.queryByText("Клиент Первый")).toBeNull(), { timeout: 5_000 });
    if (status !== 500) expect(calls.filter(call => call.path === "/api/site-orders/o1")).toHaveLength(2);
  });

  it("hides the list when its refetch is refused", async () => {
    replies["GET /api/site-orders"] = () => [200, { nextCursor: null, items: [{ id: "o1", externalOrderId: "site-1", state: "attention", status: "needs_review", code: null, projectId: null, receivedAt: "2026-11-08T12:00:00Z", summary: { customerName: "Клиент Первый", itemCount: 1, rentalStart: "2030-05-10", rentalEnd: "2030-05-12" } }] }];
    show(<SiteOrdersPage orderId={null} onOpen={() => {}} />);
    expect(await screen.findByText("Клиент Первый")).toBeTruthy();
    replies["GET /api/site-orders"] = () => [403, null];
    await refetch("list");
    await waitFor(() => expect(screen.queryByText("Клиент Первый")).toBeNull());
  });

  it("keeps nothing in the cache after the screen is closed", async () => {
    const view = openOrder();
    expect(await screen.findByText("Клиент Первый")).toBeTruthy();
    view.unmount();
    await waitFor(() => expect(cached()).toBe("[]"));
  });

  it("reads the order of a project only with both permissions and only for a site project", async () => {
    replies["GET /api/projects/p1/site-order"] = () => [200, order()];
    function Tab({ sourceImportId }: { sourceImportId: string | null }) {
      const { data } = useProjectSiteOrder({ id: "p1", sourceImportId });
      return data ? <SiteOrderPanel order={data} /> : <p>нет вкладки</p>;
    }
    const asked = () => calls.filter(call => call.path === "/api/projects/p1/site-order").length;
    const cases: [string[], string | null][] = [[["siteOrders.view"], "o1"], [["projects.view"], "o1"], [["siteOrders.view", "projects.view"], null]];
    for (const [permissions, sourceImportId] of cases) {
      me = { id: "u1", permissions };
      client.clear();
      const view = show(<Tab sourceImportId={sourceImportId} />);
      await waitFor(() => expect(client.getQueryState(["me"])?.status).toBe("success"));
      expect(screen.getByText("нет вкладки")).toBeTruthy();
      expect(asked()).toBe(0);
      view.unmount();
    }
    me = { id: "u1", permissions: ["siteOrders.view", "projects.view"] };
    client.clear();
    show(<Tab sourceImportId="o1" />);
    expect(await screen.findByText("Клиент Первый")).toBeTruthy();
    replies["GET /api/projects/p1/site-order"] = () => [404, null];
    await refetch("project");
    expect(await screen.findByText("нет вкладки")).toBeTruthy();
  });
});

describe("manual site conversion", () => {
  const imported = () => order({ projectId: "p1", state: "imported", status: "imported", review: { code: null, reasons: [], canRetry: false, canDismiss: false }, conversion: { canPrepare: true, converted: false } });
  const validPlan: SiteConversionPreviewDTO = {
    version: "v1", fingerprint: "a".repeat(64), projectId: "p1", startsAt: "2030-05-10T08:00:00Z", endsAt: "2030-05-12T08:00:00Z", quoteTotalEUR: 49.4, blockers: [], canConvert: true,
    lines: [{ requestId: "r1", siteLineId: "l1", targetKind: "own_model", name: "AKG", quantity: 2, freeQuantity: 5, priceEUR: 29.4, supplierReferenceEUR: null, blockers: [] }, { requestId: "r2", siteLineId: "l2", targetKind: "contractor_catalog", name: "RCF", quantity: 1, freeQuantity: 2, priceEUR: 20, supplierReferenceEUR: 5, blockers: [] }],
  };
  function enable() {
    me.permissions = [...ALL, "finance.manage"];
    replies["GET /api/site-orders/o1"] = () => [200, imported()];
    replies["GET /api/site-orders/o1/conversion"] = () => [200, validPlan];
  }
  it("requires explicit supplier total and acknowledgement, then sends one exact fingerprint", async () => {
    enable();
    replies["POST /api/site-orders/o1/convert"] = () => {
      replies["GET /api/site-orders/o1"] = () => [200, { ...imported(), conversion: { canPrepare: false, converted: true } }];
      return [200, { projectId: "p1" }];
    };
    openOrder();
    fireEvent.click(await screen.findByRole("button", { name: "Проверить доступность и перенести" }));
    const dialog = within(await screen.findByRole("dialog"));
    const confirm = await dialog.findByRole("button", { name: "Подтвердить перенос" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    expect(sent()).toHaveLength(0);
    fireEvent.change(dialog.getByLabelText(/Фактическая стоимость подрядчика/), { target: { value: "37,25" } });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(dialog.getByRole("checkbox"));
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(confirm);
    await waitFor(() => expect(sent()).toEqual([{ method: "POST", path: "/api/site-orders/o1/convert", body: { version: "v1", fingerprint: "a".repeat(64), supplierCostsEUR: { r2: 37.25 }, acknowledgeSupplierPlanning: true } }]));
    expect(await screen.findByText("Перенесено в брони и планы подрядчиков")).toBeTruthy();
  });
  it("does not convert a blocked preview or when the manager cancels", async () => {
    enable();
    replies["GET /api/site-orders/o1/conversion"] = () => [200, { ...validPlan, canConvert: false, blockers: ["finance_exists"] }];
    openOrder();
    fireEvent.click(await screen.findByRole("button", { name: "Проверить доступность и перенести" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(await dialog.findByText("В проекте уже есть финансовые записи")).toBeTruthy();
    expect((dialog.getByRole("button", { name: "Подтвердить перенос" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(dialog.getByRole("button", { name: "Отмена" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent()).toHaveLength(0);
  });
  it("does not turn a stale plan into an automatic retry", async () => {
    enable();
    replies["POST /api/site-orders/o1/convert"] = () => [409, null];
    openOrder();
    fireEvent.click(await screen.findByRole("button", { name: "Проверить доступность и перенести" }));
    const dialog = within(await screen.findByRole("dialog"));
    await dialog.findByRole("button", { name: "Подтвердить перенос" });
    fireEvent.change(dialog.getByLabelText(/Фактическая стоимость подрядчика/), { target: { value: "37" } });
    fireEvent.click(dialog.getByRole("checkbox"));
    fireEvent.click(dialog.getByRole("button", { name: "Подтвердить перенос" }));
    expect(await dialog.findByText("План изменился. Закройте окно и проверьте заявку заново.")).toBeTruthy();
    expect(sent()).toHaveLength(1);
    expect((dialog.getByRole("button", { name: "Подтвердить перенос" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("transport debts site privacy", () => {
  it("does not show cached payee/note after user switch, permission loss or denied refetch", async () => {
    const secret = "private synthetic transport note";
    replies["GET /api/finance/transport-debts"] = () => [200, [{id:"f1",payee:secret,note:secret}]];
    function Debts() { const debt = useTransportDebts(); return <p>{JSON.stringify(debt.data ?? null)}</p>; }
    show(<Debts/>);
    await waitFor(()=>expect(document.body.textContent).toContain(secret));
    replies["GET /api/finance/transport-debts"] = () => [403, {}];
    await refetch("transport-debts");
    await waitFor(()=>expect(document.body.textContent).not.toContain(secret));
    replies["GET /api/finance/transport-debts"] = () => [200, [{id:"f1",payee:secret}]];
    await refetch("transport-debts");
    await waitFor(()=>expect(document.body.textContent).toContain(secret));
    replies["GET /api/finance/transport-debts"] = () => new Promise(()=>{});
    me = {id:"u2", permissions:["finance.view"]};
    await refetch("me");
    await waitFor(()=>expect(document.body.textContent).not.toContain(secret));
    await waitFor(()=>expect(JSON.stringify(client.getQueryCache().getAll().filter(x=>x.queryKey.includes("transport-debts")).map(x=>x.state.data))).not.toContain(secret));
    me = {id:"u2", permissions:["projects.view"]};
    await refetch("me");
    expect(document.body.textContent).not.toContain(secret);
  });
});
