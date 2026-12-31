// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { InvoicePage } from "./InvoicePage.tsx";
import { ProposalCreate } from "../../backoffice2/pages/ProposalCreate.tsx";

// Query results are controlled directly: a background refresh is a new result plus a rerender.
const state = vi.hoisted(() => ({ q: {} as Record<string, any>, save: null as any, fetch: null as any, replace: null as any }));
vi.mock("./hooks.ts", () => ({
  useCreateInvoiceVersion: () => ({ mutateAsync: state.save, isPending: false }),
  useFxRates: () => state.q.fx,
  useInvoiceCompanySettings: () => state.q.company,
  useInvoiceVersions: () => state.q.versions,
  useProjectEstimateLines: () => state.q.lines,
  useProjectEstimateSettings: () => state.q.settings,
  useSetInvoiceCompanySettings: () => ({ mutate: () => {} }),
  useReplaceProjectEstimateLines: () => ({ mutate: state.replace, mutateAsync: state.replace }),
}));
vi.mock("../projects/hooks.ts", () => ({ useProject: () => state.q.project, useClients: () => state.q.clients, useProjectInvoice: () => state.q.invoice }));
vi.mock("../plans/hooks.ts", () => ({ useVenues: () => state.q.venues }));
vi.mock("../../lib/api.ts", () => ({ authenticatedFetch: (...args: unknown[]) => state.fetch(...args) }));
vi.mock("../../app/session.ts", () => ({ useSession: () => ({ can: () => true, user: { telegramId: "1" } }) }));
vi.mock("../../app/platform/telegram.ts", () => ({ platform: { kind: "pwa" } }));

const ok = (data: unknown) => ({ data, isLoading: false, isFetching: false, isError: false, error: null, refetch: () => {} });
/** React Query keeps the cached data when a refresh fails. */
const failed = (query: any) => ({ ...query, isError: true, error: new Error("offline") });
const line = (over = {}) => ({ id: "row", projectId: "p", source: "equipment", sourceRefId: "ref", section: "Свет", name: "Прибор", qty: 1, priceEUR: 100, costEUR: 40, discountType: "percent", discountValue: 0, comment: "", hidden: false, clientExcluded: false, updatedAt: "1", ...over });
const live = (over = {}) => ({ refId: "row", source: "equipment", clientExcluded: false, section: "Свет", label: "Прибор", detail: "", qty: 1, unitEUR: 100, periods: 1, amountEUR: 100, costEUR: 40, ...over });
const invoice = (row = live(), over = {}) => ok({ projectId: "p", days: 2, rentalLines: [row], laborLines: [], discountEUR: 0, ...over });
const company = { name: "SEVER", requisites: "", phone: "1", email: "", telegram: "", website: "", logoDataUrl: null };
const old = { id: "old", projectId: "p", number: "OLD", documentTitle: "Старый", date: "2026-06-11", place: "Hall", clientName: "Client", totalEUR: 70, rateToEUR: 1, company, currency: "EUR", lang: "RU", lines: [{ id: "x", section: "Crew", name: "Историческая строка", count: "1", priceEUR: 70, originalPriceEUR: 70, discountType: "percent", discountValue: 0, costEUR: 5, comment: "Historical" }], totalDiscountType: "percent", totalDiscountValue: 0, note: "", rentalPeriodDays: 7, templateId: "legacy", templateVersion: 1, createdAt: "2026-06-01T00:00:00Z" };
const project = { id: "p", name: "Проект", clientId: null, venueId: null, startsAt: "2026-06-11T05:00:00.000Z", endsAt: "2026-06-12T05:00:00.000Z" };

const page = () => <MemoryRouter initialEntries={["/projects/p/invoice"]}><Routes><Route path="/projects/:id/invoice" element={<InvoicePage />} /></Routes></MemoryRouter>;
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const sent = () => state.fetch.mock.calls.map((call: any[]) => ({ path: call[0], body: JSON.parse(call[1].body) }));

beforeEach(() => {
  localStorage.clear();
  state.q = { fx: ok([{ currency: "RSD", rateToEUR: 0.0085 }]), company: ok(company), versions: ok([old]), lines: ok([line()]), settings: ok({ projectId: "p", totalDiscountType: "percent", totalDiscountValue: 0 }), project: ok(project), clients: ok([]), venues: ok([]), invoice: invoice() };
  state.save = vi.fn(async (input: any) => ({ ...input, id: "new", projectId: "p", createdAt: "2026-06-20T00:00:00Z" }));
  state.fetch = vi.fn(async () => new Response("PDF"));
  state.replace = vi.fn();
  URL.createObjectURL = () => "blob:test";
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function openPreview() {
  const view = render(page());
  fireEvent.click(button("Preview"));
  await screen.findByRole("button", { name: "Редактировать" });
  return view;
}

it("keeps the rental period and terms of a restored version in Preview, the copy, PDF and Telegram", async () => {
  // The live sources have moved on and even fail; history does not depend on them.
  state.q.lines = failed(state.q.lines);
  state.q.fx = failed(state.q.fx);
  const { container } = render(page());
  fireEvent.click(button("Итог"));
  fireEvent.click(button(/OLD/));
  fireEvent.click(button("Preview"));
  await screen.findByRole("button", { name: "Редактировать" });
  expect(container.querySelector(".estimate-period")?.textContent).toContain("7");
  fireEvent.click(button("Скачать PDF"));
  await waitFor(() => expect(state.fetch).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(button("В Telegram").disabled).toBe(false));
  fireEvent.click(button("В Telegram"));
  await waitFor(() => expect(state.fetch).toHaveBeenCalledTimes(2));
  const [pdf, telegram] = sent();
  expect(pdf.body).toMatchObject({ rentalPeriodDays: 7, templateId: "legacy", totalDiscountEUR: 0, lines: old.lines });
  expect(telegram.path).toContain("/telegram");
  expect(telegram.body).toEqual(pdf.body);
  for (const [input] of state.save.mock.calls) expect(input).toMatchObject({ rentalPeriodDays: 7, totalEUR: 70, lines: old.lines });
});

it.each<[string, () => void]>([
  ["title", () => { state.q.lines = ok([line({ name: "Другой прибор" })]); state.q.invoice = invoice(live({ label: "Другой прибор" })); }],
  ["amount", () => { state.q.lines = ok([line({ priceEUR: 100.01 })]); state.q.invoice = invoice(live({ amountEUR: 100.01 })); }],
  ["project discount", () => { state.q.settings = ok({ projectId: "p", totalDiscountType: "percent", totalDiscountValue: 10 }); state.q.invoice = invoice(live(), { discountEUR: 10 }); }],
  ["rental period", () => { state.q.invoice = invoice(live(), { days: 3 }); }],
])("blocks export when a background refresh changes the %s after Preview", async (_name, change) => {
  const view = await openPreview();
  expect(button("Скачать PDF").disabled).toBe(false);
  change();
  view.rerender(page());
  expect((await screen.findByRole("alert")).textContent).toContain("изменился после предпросмотра");
  expect(button("Скачать PDF").disabled).toBe(true);
  expect(button("В Telegram").disabled).toBe(true);
  expect(state.save).toHaveBeenCalledTimes(1);
  expect(state.fetch).not.toHaveBeenCalled();
  // Returning and opening Preview again confirms the current document.
  fireEvent.click(button("Редактировать"));
  fireEvent.click(button("Preview"));
  await screen.findByRole("button", { name: "Редактировать" });
  expect(button("Скачать PDF").disabled).toBe(false);
});

it("still lets the user change language and currency in Preview, but not a silent rate change", async () => {
  const view = await openPreview();
  const [lang, currency] = screen.getAllByRole("combobox") as HTMLSelectElement[];
  fireEvent.change(lang!, { target: { value: "RU" } });
  fireEvent.change(currency!, { target: { value: "RSD" } });
  expect(button("Скачать PDF").disabled).toBe(false);
  fireEvent.click(button("Скачать PDF"));
  await waitFor(() => expect(state.fetch).toHaveBeenCalledTimes(1));
  expect(sent()[0].body).toMatchObject({ lang: "RU", currency: "RSD", rateToEUR: 0.0085 });
  state.q.fx = ok([{ currency: "RSD", rateToEUR: 0.009 }]);
  view.rerender(page());
  await waitFor(() => expect(button("Скачать PDF").disabled).toBe(true));
});

it.each(["lines", "settings", "fx"])("mobile blocks a new document when refreshing %s failed over cached data", key => {
  state.q[key] = failed(state.q[key]);
  render(page());
  expect(screen.getByRole("alert").textContent).toContain("Не удалось обновить");
  expect(button("Preview").disabled).toBe(true);
  expect(button("Скачать PDF").disabled).toBe(true);
});

it("mobile replaces the page with an error when the invoice refresh failed", () => {
  state.q.invoice = failed(state.q.invoice);
  render(page());
  expect(screen.queryByRole("button", { name: "Preview" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Скачать PDF" })).toBeNull();
});

it.each(["lines", "settings", "fx", "invoice"])("V2 blocks a new version when refreshing %s failed over cached data", key => {
  const element = <ProposalCreate project={project as never} client="Client" venue="Hall" count={0} onCreated={() => {}} />;
  const view = render(element);
  fireEvent.click(button("Создать версию"));
  expect(button("Сохранить версию").disabled).toBe(false);
  state.q[key] = failed(state.q[key]);
  view.rerender(<ProposalCreate project={project as never} client="Client" venue="Hall" count={0} onCreated={() => {}} />);
  expect(screen.getByRole("alert").textContent).toContain("Не удалось обновить");
  expect(button("Сохранить версию").disabled).toBe(true);
  fireEvent.click(button("Сохранить версию"));
  expect(state.save).not.toHaveBeenCalled();
  expect(state.replace).not.toHaveBeenCalled();
});
