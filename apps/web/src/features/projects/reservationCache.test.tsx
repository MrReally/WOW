// @vitest-environment jsdom
import type { ReactNode } from "react";
import type { Projects } from "@sever/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCreateReservation, useReservations, useResolveReservation, useUpdateReservation } from "./hooks.ts";

type Row = Projects.ReservationDTO;
interface Answer { resolve(value: unknown): void; reject(error: Error): void }
const server = vi.hoisted(() => ({ gets: [] as Answer[], saves: [] as Answer[] }));
vi.mock("../../lib/api.ts", async original => {
  const held = (list: Answer[]) => new Promise<unknown>((resolve, reject) => { list.push({ resolve, reject }); });
  const save = () => held(server.saves);
  return {
    ...await original<typeof import("../../lib/api.ts")>(),
    // Every answer is given by the test. Anything but the list of the first project is an error.
    api: { get: (path: string) => path === "/api/projects/p1/reservations" ? held(server.gets) : Promise.reject(new Error(`unexpected ${path}`)), post: save, patch: save },
  };
});

const startsAt = "2026-06-11T05:00:00.000Z", endsAt = "2026-06-13T20:00:00.000Z";
const booking = (id: string, over: Partial<Row> = {}) => ({ id, projectId: "p1", modelId: "mic", qty: 2, isReserve: false, startsAt, endsAt, resolvedUnitIds: ["u1"], createdAt: startsAt, ...over }) as Row;
const list = (projectId = "p1") => ["projects", "reservations", projectId];
const initial = () => [booking("r1"), booking("r2", { resolvedUnitIds: ["u2"] })];

let client: QueryClient;
function open() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => ({ rows: useReservations("p1"), create: useCreateReservation(), update: useUpdateReservation(), resolve: useResolveReservation() }), { wrapper }).result;
}
type Page = ReturnType<typeof open>;
const cached = (projectId?: string) => client.getQueryData<Row[]>(list(projectId));
const settle = () => act(async () => { for (let turn = 0; turn < 3; turn++) await new Promise(resolve => setTimeout(resolve, 0)); });
async function answer(answers: Answer[], index: number, value: unknown) {
  await waitFor(() => expect(answers.length).toBeGreaterThan(index));
  if (value instanceof Error) answers[index]!.reject(value); else answers[index]!.resolve(value);
  await settle();
}
async function loaded() {
  const page = open();
  await answer(server.gets, 0, initial());
  expect(page.current.rows.data).toEqual(initial());
  return page;
}

const saves = [
  { name: "a new booking", saved: booking("r3", { resolvedUnitIds: ["u5", "u6"] }), start: (page: Page) => page.current.create.mutateAsync({ projectId: "p1", modelId: "mic", qty: 2 }), after: (rows: Row[], saved: Row) => [...rows, saved] },
  { name: "a new quantity", saved: booking("r1", { qty: 3, resolvedUnitIds: ["u1", "u7", "u8"] }), start: (page: Page) => page.current.update.mutateAsync({ id: "r1", qty: 3 }), after: (rows: Row[], saved: Row) => [saved, rows[1]!] },
  { name: "units taken off", saved: booking("r1", { resolvedUnitIds: [] }), start: (page: Page) => page.current.resolve.mutateAsync({ id: "r1", unitIds: [], expectedUnitIds: ["u1"] }), after: (rows: Row[], saved: Row) => [saved, rows[1]!] },
];
/** Starts the save; the test answers it through `server.saves`. The outcome is wrapped, or awaiting `begin` would wait for it. */
async function begin(page: Page, save: (typeof saves)[number]) {
  let done!: Promise<string>;
  await act(async () => { done = save.start(page).then(() => "saved", (error: Error) => error.message); });
  return { done };
}

beforeEach(() => { server.gets.length = 0; server.saves.length = 0; });
afterEach(() => { cleanup(); client.clear(); });

describe.each(saves)("$name", save => {
  it("is shown while the refresh does not answer, and the refresh decides in the end", async () => {
    const page = await loaded(), other = [booking("x1", { projectId: "p2" })];
    client.setQueryData(list("p2"), other);
    const before = cached()!, { done } = await begin(page, save);
    // Nothing is guessed before the server answers.
    expect(cached()).toBe(before);
    await answer(server.saves, 0, save.saved);
    expect(await done).toBe("saved");
    expect(server.gets).toHaveLength(2);
    expect(page.current.rows.data).toEqual(save.after(before, save.saved));
    expect(cached()![1]).toBe(before[1]);
    expect(cached("p2")).toBe(other);
    const authoritative = [booking("r1", { qty: 9 }), booking("r4")];
    await answer(server.gets, 1, authoritative);
    expect(page.current.rows.data).toEqual(authoritative);
  });

  it("is not undone by a read that began before it", async () => {
    const page = await loaded(), before = cached()!;
    await act(async () => { void client.invalidateQueries({ queryKey: list(), exact: true }); });
    const { done } = await begin(page, save);
    await answer(server.saves, 0, save.saved);
    expect(await done).toBe("saved");
    expect(server.gets).toHaveLength(3);
    await answer(server.gets, 1, initial());
    expect(page.current.rows.data).toEqual(save.after(before, save.saved));
    await answer(server.gets, 2, [save.saved]);
    expect(page.current.rows.data).toEqual([save.saved]);
  });

  it("does not replace what a read has brought during the save", async () => {
    const page = await loaded();
    await act(async () => { void client.invalidateQueries({ queryKey: list(), exact: true }); });
    const { done } = await begin(page, save);
    const newer = [...initial().filter(row => row.id !== save.saved.id), { ...save.saved, qty: 5, resolvedUnitIds: ["u9"] }];
    await answer(server.gets, 1, newer);
    await answer(server.saves, 0, save.saved);
    expect(await done).toBe("saved");
    expect(page.current.rows.data).toEqual(newer);
    // The refresh is still asked for.
    expect(server.gets).toHaveLength(3);
  });

  it("changes nothing when the server refuses", async () => {
    const page = await loaded(), before = cached()!, { done } = await begin(page, save);
    await answer(server.saves, 0, new Error("refused"));
    expect(cached()).toBe(before);
    // Only a refused choice of units reads the list again, and its save ends when that read does.
    const rereads = save.name === "units taken off";
    expect(server.gets).toHaveLength(rereads ? 2 : 1);
    if (rereads) await answer(server.gets, 1, initial());
    expect(await done).toBe("refused");
    // Equal rows keep their reference.
    expect(cached()).toBe(before);
    expect(page.current.rows.data).toBe(before);
  });

  it("changes nothing when the answer is about another project", async () => {
    const page = await loaded(), before = cached()!, other = [booking("x1", { projectId: "p2" })];
    client.setQueryData(list("p2"), other);
    const { done } = await begin(page, save);
    await answer(server.saves, 0, { ...save.saved, projectId: "p2" });
    expect(await done).toBe("saved");
    expect(cached()).toBe(before);
    expect(cached("p2")).toBe(other);
  });

  it("does not make up a list that is not loaded, and drops its outdated first read", async () => {
    const page = open();
    await waitFor(() => expect(server.gets).toHaveLength(1));
    const { done } = await begin(page, save);
    await answer(server.saves, 0, save.saved);
    expect(await done).toBe("saved");
    expect(cached()).toBeUndefined();
    const complete = save.after(initial(), save.saved);
    expect(server.gets).toHaveLength(2);
    await answer(server.gets, 0, initial());
    expect(cached()).toBeUndefined();
    await answer(server.gets, 1, complete);
    expect(page.current.rows.data).toEqual(complete);
  });
});

it("a changed booking with another id is not put in the place of the saved one", async () => {
  const page = await loaded(), before = cached()!, { done } = await begin(page, saves[1]!);
  await answer(server.saves, 0, booking("r2", { qty: 7 }));
  expect(await done).toBe("saved");
  expect(cached()).toBe(before);
});

it("a booking for a project that is not open creates no list", async () => {
  const page = await loaded(), before = cached()!;
  let done!: Promise<unknown>;
  await act(async () => { done = page.current.create.mutateAsync({ projectId: "p3", modelId: "mic", qty: 1 }); });
  await answer(server.saves, 0, booking("r9", { projectId: "p3" }));
  await done;
  expect(client.getQueryCache().find({ queryKey: list("p3"), exact: true })).toBeUndefined();
  expect(cached()).toBe(before);
});
