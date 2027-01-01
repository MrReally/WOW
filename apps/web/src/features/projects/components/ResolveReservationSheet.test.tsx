// @vitest-environment jsdom
import type { Projects } from "@sever/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ResolveReservationSheet } from "./ResolveReservationSheet.tsx";

const state = vi.hoisted(() => ({ get: {} as Record<string, unknown>, post: vi.fn(async (_path: string, _body: unknown) => ({})) }));
vi.mock("../../../lib/api.ts", async original => ({
  ...await original<typeof import("../../../lib/api.ts")>(),
  api: {
    get: (path: string) => { const answer = state.get[path.split("?")[0]!]; return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer ?? []); },
    post: state.post,
  },
}));

const UNITS = "/api/equipment/units", PROJECTS = "/api/projects";
const startsAt = "2026-06-11T05:00:00.000Z", endsAt = "2026-06-13T20:00:00.000Z";
const unit = (n: number, over: Record<string, unknown> = {}) => ({ id: `u${n}`, modelId: "mic", assetTag: `M-0${n}`, serial: null, status: "in_stock", currentProjectId: null, installedVenueId: null, ...over });
const booking = (qty: number, resolvedUnitIds: string[]) => ({ id: "r1", projectId: "p1", modelId: "mic", qty, isReserve: false, startsAt, endsAt, resolvedUnitIds, kitReservationId: null, createdAt: startsAt }) as unknown as Projects.ReservationDTO;

let location: ReturnType<typeof useLocation>;
function Where() { location = useLocation(); return null; }
async function open(reservation: Projects.ReservationDTO, assignedUnitIds?: string[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><Where /><ResolveReservationSheet reservation={reservation} model={null} assignedUnitIds={assignedUnitIds} onClose={() => undefined} /></MemoryRouter></QueryClientProvider>);
  await waitFor(() => expect(client.isFetching()).toBe(0));
  return client;
}
const save = () => screen.getByRole("button", { name: /^(Распределить|Снять распределение)/ }) as HTMLButtonElement;
const press = (tag: string) => fireEvent.click(screen.getByText(tag));
const sent = async () => { await waitFor(() => expect(state.post).toHaveBeenCalledTimes(1)); return state.post.mock.calls[0]![1]; };

beforeEach(() => {
  state.post.mockClear();
  state.get = { [UNITS]: [unit(1), unit(2), unit(3)], [PROJECTS]: [{ id: "p1", name: "Свадьба", venueId: "v1", startsAt, endsAt }] };
});
afterEach(cleanup);

describe("only a press takes a unit off a booking", () => {
  it("keeps units that the search hides", async () => {
    await open(booking(3, ["u1", "u2"]));
    fireEvent.change(screen.getByPlaceholderText(/Модель, производитель/), { target: { value: "M-03" } });
    expect(screen.queryByText("M-01")).toBeNull();
    press("M-03");
    expect(save().textContent).toBe("Распределить 3 / 3");
    fireEvent.click(save());
    expect(await sent()).toEqual({ unitIds: ["u1", "u2", "u3"], expectedUnitIds: ["u1", "u2"] });
  });

  it.each([
    ["in repair", { status: "in_repair" }, "В ремонте"],
    ["lost", { status: "lost" }, "Утеряно"],
    ["installed elsewhere", { status: "installed", installedVenueId: "v9" }, "Инсталлирована на другой площадке"],
  ])("blocks and explains when an assigned unit is %s", async (_name, over, reason) => {
    state.get[UNITS] = [unit(1, over), unit(2)];
    await open(booking(1, ["u1"]));
    expect(save().textContent).toBe("Распределить 1 / 1");
    expect(save().disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toContain(`M-01 (${reason})`);
    // Taken off and replaced on purpose.
    press("M-01");
    expect(save().textContent).toBe("Снять распределение");
    press("M-02");
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(save());
    expect(await sent()).toEqual({ unitIds: ["u2"], expectedUnitIds: ["u1"] });
  });

  it("replaces a repaired unit among five assigned serials without changing the four other IDs", async () => {
    const assigned = ["u1", "u2", "u3", "u4", "u5"];
    state.get[UNITS] = [unit(1, { status: "on_project", currentProjectId: "p1" }), unit(2, { status: "in_repair", currentProjectId: "p1" }), unit(3, { status: "on_project", currentProjectId: "p1" }), unit(4, { status: "on_project", currentProjectId: "p1" }), unit(5, { status: "on_project", currentProjectId: "p1" }), unit(6)];
    await open(booking(5, assigned));
    expect(save().disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toContain("M-02");
    press("M-02");
    press("M-06");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(save().disabled).toBe(false);
    fireEvent.click(save());
    expect(await sent()).toEqual({ unitIds: ["u1", "u3", "u4", "u5", "u6"], expectedUnitIds: assigned });
  });
  it("shows that an assigned unit was issued to another project over the same dates", async () => {
    state.get[UNITS] = [unit(1, { status: "on_project", currentProjectId: "p2" }), unit(2)];
    state.get[PROJECTS] = [...state.get[PROJECTS] as object[], { id: "p2", name: "Концерт", venueId: null, startsAt, endsAt }];
    await open(booking(1, ["u1"]));
    expect(screen.getByText("ВЫБРАНО · НЕДОСТУПНО")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("M-01 (Уже забронировано на «Концерт»)");
    expect(save().disabled).toBe(true);
    fireEvent.click(save());
    expect(state.post).not.toHaveBeenCalled();
  });

  it("still does not offer an unavailable unit that was not assigned", async () => {
    state.get[UNITS] = [unit(1, { status: "in_repair" }), unit(2, { status: "installed", installedVenueId: "v9" })];
    await open(booking(1, []));
    press("M-01");
    expect(screen.queryByText("M-02")).toBeNull();
    expect(save().textContent).toBe("Распределить 0 / 1");
    expect(save().disabled).toBe(true);
  });

  it("takes all units off only by an explicit button", async () => {
    await open(booking(2, ["u1", "u2"]));
    press("M-01");
    press("M-02");
    expect(save().textContent).toBe("Снять распределение");
    fireEvent.click(save());
    expect(await sent()).toEqual({ unitIds: [], expectedUnitIds: ["u1", "u2"] });
  });

  it("does not save with a unit the warehouse no longer lists until a person takes it off", async () => {
    await open(booking(2, ["gone-unit"]));
    press("M-01");
    expect(save().textContent).toBe("Распределить 2 / 2");
    expect(save().disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toContain("единица gone-u (нет в списке склада)");
    fireEvent.click(save());
    expect(state.post).not.toHaveBeenCalled();
    press("Единица gone-u");
    // Still in sight, so the press can be undone.
    expect(screen.getByText("Единица gone-u")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(save());
    expect(await sent()).toEqual({ unitIds: ["u1"], expectedUnitIds: ["gone-unit"] });
  });

  it("keeps the choice when the list is read again in the background", async () => {
    const client = await open(booking(3, ["u1", "u2"]));
    press("M-03");
    const reread = () => act(async () => { await client.invalidateQueries({ queryKey: ["equipment", "units"] }); });
    state.get[UNITS] = [unit(1)];
    await reread();
    await screen.findByText("Единица u2");
    expect(save().textContent).toBe("Распределить 3 / 3");
    expect(save().disabled).toBe(true);
    state.get[UNITS] = [unit(1), unit(2), unit(3)];
    await reread();
    await screen.findByText("M-02");
    fireEvent.click(save());
    expect(await sent()).toEqual({ unitIds: ["u1", "u2", "u3"], expectedUnitIds: ["u1", "u2"] });
  });

  it("saves nothing while the units cannot be read", async () => {
    state.get[UNITS] = new Error("нет связи");
    await open(booking(2, ["u1"]));
    expect(save().textContent).toBe("Распределить 1 / 2");
    expect(save().disabled).toBe(true);
    expect(screen.queryByText(/в архиве или удалена/)).toBeNull();
  });

  it("compares an unsaved choice with what was assigned, and passes both to the unit card", async () => {
    await open(booking(2, ["u2"]), ["u1"]);
    fireEvent.click(screen.getAllByRole("button", { name: "Открыть карточку единицы" })[0]!);
    expect(location.pathname).toBe("/warehouse/units/u1");
    expect(location.state).toMatchObject({ reopenReservationId: "r1", selectedUnitIds: ["u2"], assignedUnitIds: ["u1"] });
    fireEvent.click(save());
    expect(await sent()).toEqual({ unitIds: ["u2"], expectedUnitIds: ["u1"] });
  });
});
