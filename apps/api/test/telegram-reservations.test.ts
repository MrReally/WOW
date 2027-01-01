import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppSettings, Equipment, People, Projects } from "@sever/contracts";
import { env } from "../src/env.js";
import { startTelegramBot } from "../src/core/telegramBot.js";

const originalBotToken = env.auth.telegramBotToken;
afterEach(() => { env.auth.telegramBotToken = originalBotToken; vi.restoreAllMocks(); });

// Without a mock nothing leaves this machine, also when a mock has just been restored.
const realFetch = globalThis.fetch;
beforeAll(() => { globalThis.fetch = async () => { throw new Error("network is off in this test"); }; });
afterAll(() => { globalThis.fetch = realFetch; });

const ids = {
  project: "11111111-1111-4111-8111-111111111111", reservation: "22222222-2222-4222-8222-222222222222", model: "33333333-3333-4333-8333-333333333333",
  unit: (n: number) => `44444444-4444-4444-8444-${String(n).padStart(12, "0")}`,
};
const startsAt = "2026-11-13T10:00:00.000Z", endsAt = "2026-11-14T10:00:00.000Z";
const projectOf = (over: Partial<Projects.ProjectDTO> = {}) => ({ id: ids.project, baseName: "Тест", name: "Тест", clientId: "c", status: "draft", startsAt, endsAt, serviceMode: "full_service", ...over }) as Projects.ProjectDTO;
const bookingOf = (resolvedUnitIds: string[], over: Partial<Projects.ReservationDTO> = {}) => ({ id: ids.reservation, projectId: ids.project, modelId: ids.model, qty: 1, isReserve: false, startsAt: null, endsAt: null, resolvedUnitIds, createdAt: startsAt, ...over }) as Projects.ReservationDTO;
const serialModel = { id: ids.model, name: "Микрофон", trackingMode: "serial", effectiveReservationAssignmentMode: "planning" } as Equipment.EquipmentModelDTO;
const unitOf = (n: number, over: Record<string, unknown> = {}) => ({ id: ids.unit(n), modelId: ids.model, assetTag: `M-${n}`, serial: null, status: "in_stock", currentProjectId: null, ...over });

/** Presses the buttons one after another and resolves when the bot has finished with the last one. */
async function press(callbacks: string[], permissions: string[], projects: Record<string, unknown>, equipment: Record<string, unknown>) {
  env.auth.telegramBotToken = "test-token";
  const sent: { text: string; buttons: string[] }[] = [], foreign: string[] = [];
  let polls = 0, finish!: () => void;
  const finished = new Promise<void>(resolve => { finish = resolve; });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const method = /^https:\/\/api\.telegram\.org\/bottest-token\/(\w+)$/.exec(String(url))?.[1];
    if (!method) { foreign.push(String(url)); throw new Error("network is off in this test"); }
    if (method === "getUpdates") {
      if (++polls > 1) { finish(); return new Promise<Response>(() => {}); }
      return Response.json({ ok: true, result: callbacks.map((data, index) => ({ update_id: index + 1, callback_query: { id: String(index), data, from: { id: 12345 } } })) });
    }
    if (method === "sendMessage") {
      const body = JSON.parse(String(init?.body)) as { text: string; reply_markup?: { inline_keyboard?: { text: string }[][] } };
      sent.push({ text: body.text, buttons: (body.reply_markup?.inline_keyboard ?? []).flat().map(button => button.text) });
    }
    return Response.json({ ok: true, result: { message_id: 10 } });
  });
  const people = {
    list: vi.fn().mockResolvedValue([{ id: "user", active: true, telegramId: "12345" }]), permissionsForUser: vi.fn().mockResolvedValue(permissions),
    getTelegramInboxSettings: vi.fn().mockResolvedValue({ workUsername: null }), logTelegramDialogMessage: vi.fn(), markTelegramDialogMessageDeleted: vi.fn(),
  } as unknown as People.PeopleService;
  const stop = startTelegramBot({ people, appSettings: {} as AppSettings.AppSettingsService, projects: { hiddenSiteProjectIds: vi.fn().mockResolvedValue([]), ...projects } as unknown as Projects.ProjectsService, equipment: equipment as unknown as Equipment.EquipmentService });
  try { await finished; } finally { stop(); }
  expect(foreign).toEqual([]);
  return sent;
}
const manage = ["projects.reservation.manage"];
const openUnits = [`nav:project:reservations:${ids.project}`, `nav:reservation:units:${ids.reservation}`];
const toggle = (n: number) => `nav:reservation:unit:${ids.unit(n)}`;
const saveUnits = "nav:reservation:units:save";
function bookingWorld(booking: Projects.ReservationDTO, units: object[], resolveReservation = vi.fn().mockResolvedValue(booking)) {
  return {
    resolveReservation,
    projects: { listProjects: vi.fn().mockResolvedValue([projectOf()]), getProject: vi.fn().mockResolvedValue(projectOf()), listReservations: vi.fn(async () => [{ ...booking }]), listClients: vi.fn().mockResolvedValue([]), resolveReservation },
    equipment: { listModels: vi.fn().mockResolvedValue([serialModel]), getModel: vi.fn().mockResolvedValue(serialModel), listUnits: vi.fn(async () => units) },
  };
}

describe("Telegram keeps assigned units until a person takes them off", () => {
  it("takes the last unit off and says what was assigned when the choice began", async () => {
    // The units are opened without the card of the booking, as from the list of problems.
    const world = bookingWorld(bookingOf([ids.unit(1)]), [unitOf(1)]);
    await press([...openUnits, toggle(1), saveUnits], manage, world.projects, world.equipment);
    expect(world.resolveReservation.mock.calls).toEqual([[ids.reservation, [], [ids.unit(1)]]]);
  });

  // The 30th is past the first 24, the 29th is in repair, the 99th is not listed at all.
  const assigned = [ids.unit(30), ids.unit(29), ids.unit(99)];
  const many = Array.from({ length: 30 }, (_, index) => unitOf(index + 1, index === 28 ? { status: "in_repair" } : {}));

  it("shows units beyond the list, in repair or unlisted, and offers no saving with the unavailable ones", async () => {
    const world = bookingWorld(bookingOf(assigned, { qty: 4 }), many, vi.fn().mockRejectedValue(new Error("единица M-29 сейчас недоступна")));
    // The last press comes from an older message that still has the button: nothing is dropped, the server decides.
    const sent = await press([...openUnits, toggle(1), saveUnits], manage, world.projects, world.equipment);
    const list = sent.find(message => message.text.includes("Выбрано 3/4"))!;
    expect(list.buttons).toEqual(expect.arrayContaining(["✓ ⚠️ Единица 444444", "✓ M-30", "✓ ⚠️ M-29", "M-1"]));
    expect(list.buttons).not.toContain("✅ Сохранить");
    expect(list.text).toContain("Единица 444444 (нет в списке склада)");
    expect(list.text).toContain("M-29 (в ремонте)");
    expect(world.resolveReservation.mock.calls).toEqual([[ids.reservation, [...assigned, ids.unit(1)], assigned]]);
    expect(sent.at(-1)!.text).toBe("единица M-29 сейчас недоступна");
  });

  it("offers saving once the unavailable units are taken off by hand", async () => {
    const world = bookingWorld(bookingOf(assigned, { qty: 4 }), many);
    const sent = await press([...openUnits, toggle(99), toggle(29), saveUnits], manage, world.projects, world.equipment);
    expect(sent.find(message => message.text.includes("Выбрано 2/4"))!.buttons).not.toContain("✅ Сохранить");
    expect(sent.find(message => message.text.includes("Выбрано 1/4"))!.buttons).toContain("✅ Сохранить");
    expect(world.resolveReservation.mock.calls).toEqual([[ids.reservation, [ids.unit(30)], assigned]]);
  });

  it("starts anew from the booking when the list is opened again", async () => {
    const booking = bookingOf([ids.unit(1)], { qty: 2 });
    const world = bookingWorld(booking, [unitOf(1), unitOf(2)]);
    let lists = 0;
    // Somebody else adds the second unit after the first one was unticked here but not saved.
    world.equipment.listUnits.mockImplementation(async () => { if (++lists === 2) booking.resolvedUnitIds = [ids.unit(1), ids.unit(2)]; return [unitOf(1), unitOf(2)]; });
    await press([...openUnits, toggle(1), openUnits[1]!, saveUnits], manage, world.projects, world.equipment);
    const both = [ids.unit(1), ids.unit(2)];
    expect(world.resolveReservation.mock.calls).toEqual([[ids.reservation, both, both]]);
  });
});

describe("Telegram shows units issued to another project", () => {
  const holder = projectOf({ id: "77777777-7777-4777-8777-777777777777", baseName: "Закрытый показ", name: "Закрытый показ" });
  // The first booking has two reasons, a missing unit and one that is away; the second has none.
  const bookings = [bookingOf([ids.unit(1)], { qty: 2, startsAt, endsAt }), bookingOf([ids.unit(2)], { id: "88888888-8888-4888-8888-888888888888", startsAt, endsAt })];
  const units = [unitOf(1, { status: "on_project", currentProjectId: holder.id }), unitOf(2)];
  const problems = (permissions: string[], reservations = bookings) => press([`nav:project:problems:${ids.project}`], permissions, {
    listProjects: vi.fn().mockResolvedValue([projectOf(), holder]), listProjectsForUser: vi.fn().mockResolvedValue([projectOf()]),
    getProject: vi.fn(async (id: string) => id === holder.id ? holder : projectOf()), listProjectRoles: vi.fn().mockResolvedValue([]), listAssignments: vi.fn().mockResolvedValue([]),
    listReservations: vi.fn().mockResolvedValue(reservations), listProblems: vi.fn().mockResolvedValue([]),
  }, { listModels: vi.fn().mockResolvedValue([serialModel]), getUnit: vi.fn(async (id: string) => units.find(unit => unit.id === id) ?? null) });

  it("names the other project to a person who sees all projects, and counts a booking once", async () => {
    const [message] = await problems(["apex.view", "projects.manage", "projects.reservation.manage"]);
    expect(message!.text).toContain("Назначено, но выдано на другой проект: M-1 — «Закрытый показ»");
    expect(message!.text).toContain("устранено 1 из 2 проверок");
    expect(message!.text).not.toContain("✅");
    expect(message!.buttons).toContain("Проверить брони");
  });

  it("counts a booking whose only problem is the unit that is away", async () => {
    const [message] = await problems(["apex.view", "projects.manage"], [{ ...bookings[0]!, qty: 1 }, bookings[1]!]);
    expect(message!.text).toContain("устранено 1 из 2 проверок");
    expect(message!.text).not.toContain("Не распределено");
    expect(message!.text).not.toContain("✅");
  });

  it("does not name it to a person who may not see it", async () => {
    const sent = await problems(["apex.view", "projects.view"]);
    expect(sent[0]!.text).toContain("Назначено, но выдано на другой проект: M-1 — другой проект");
    expect(JSON.stringify(sent)).not.toContain("Закрытый показ");
    expect(sent[0]!.buttons).not.toContain("Проверить брони");
  });
});

describe("Telegram project reservations", () => {
  it("searches a model and creates a reservation through the existing project service", async () => {
    env.auth.telegramBotToken = "test-token";
    const projectId = "11111111-1111-4111-8111-111111111111";
    const modelId = "22222222-2222-4222-8222-222222222222";
    const user = { id: "33333333-3333-4333-8333-333333333333", active: true, telegramId: "12345", nickname: "Менеджер" };
    const project = { id: projectId, baseName: "Тест", name: "Тест", clientId: "c", status: "draft", startsAt: "2026-11-13T10:00:00.000Z", endsAt: "2026-11-14T10:00:00.000Z", serviceMode: "full_service" } as Projects.ProjectDTO;
    const model = { id: modelId, name: "Проектор M403H", manufacturer: "Acer", subtype: null, trackingMode: "serial", effectiveReservationAssignmentMode: "planning" } as Equipment.EquipmentModelDTO;
    const createReservation = vi.fn().mockResolvedValue({});
    const people = {
      list: vi.fn().mockResolvedValue([user]), permissionsForUser: vi.fn().mockResolvedValue(["projects.reservation.manage"]),
      getTelegramInboxSettings: vi.fn().mockResolvedValue({ workUsername: null }), logTelegramDialogMessage: vi.fn(), markTelegramDialogMessageDeleted: vi.fn(),
    } as unknown as People.PeopleService;
    const projects = {
      hiddenSiteProjectIds: vi.fn().mockResolvedValue([]), listProjects: vi.fn().mockResolvedValue([project]), getProject: vi.fn().mockResolvedValue(project), listReservations: vi.fn().mockResolvedValue([]),
      createReservation, listClients: vi.fn().mockResolvedValue([]),
    } as unknown as Projects.ProjectsService;
    const equipment = { listModels: vi.fn().mockResolvedValue([model]) } as unknown as Equipment.EquipmentService;
    const updates = [
      { update_id: 1, callback_query: { id: "a", data: `nav:project:reservations:${projectId}`, from: { id: 12345 } } },
      { update_id: 2, callback_query: { id: "b", data: "nav:reservation:add", from: { id: 12345 } } },
      { update_id: 3, message: { message_id: 3, text: "проектор", from: { id: 12345 }, chat: { id: 12345, type: "private" } } },
      { update_id: 4, callback_query: { id: "c", data: `nav:reservation:model:${modelId}`, from: { id: 12345 } } },
    ];
    let polled = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (String(url).endsWith("/getUpdates")) {
        if (polled) return new Promise<Response>(() => {});
        polled = true; return Response.json({ ok: true, result: updates });
      }
      return Response.json({ ok: true, result: { message_id: 10 } });
    });

    startTelegramBot({ people, appSettings: {} as AppSettings.AppSettingsService, projects, equipment });
    await vi.waitFor(() => expect(createReservation).toHaveBeenCalledOnce());
    expect(createReservation).toHaveBeenCalledWith({ projectId, modelId, qty: 1 });
  });

  it("does not expose reservation controls without the reservation permission", async () => {
    env.auth.telegramBotToken = "test-token";
    const projectId = "11111111-1111-4111-8111-111111111111";
    const people = {
      list: vi.fn().mockResolvedValue([{ id: "u", active: true, telegramId: "12345" }]), permissionsForUser: vi.fn().mockResolvedValue(["projects.view"]),
      getTelegramInboxSettings: vi.fn().mockResolvedValue({ workUsername: null }), logTelegramDialogMessage: vi.fn(), markTelegramDialogMessageDeleted: vi.fn(),
    } as unknown as People.PeopleService;
    const sent: string[] = [];
    let polled = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (String(url).endsWith("/getUpdates")) { if (polled) return new Promise<Response>(() => {}); polled = true; return Response.json({ ok: true, result: [{ update_id: 1, callback_query: { id: "a", data: `nav:project:reservations:${projectId}`, from: { id: 12345 } } }] }); }
      if (String(url).endsWith("/sendMessage")) sent.push(JSON.parse(String(init?.body)).text);
      return Response.json({ ok: true, result: { message_id: 10 } });
    });
    startTelegramBot({ people, appSettings: {} as AppSettings.AppSettingsService, projects: { listProjects: vi.fn().mockResolvedValue([]) } as unknown as Projects.ProjectsService, equipment: {} as Equipment.EquipmentService });
    await vi.waitFor(() => expect(sent).toContain("Действие недоступно."));
  });

  it("rejects every protected direct callback for an Apex-notification recipient without write rights", async () => {
    env.auth.telegramBotToken = "test-token";
    const projectId = "11111111-1111-4111-8111-111111111111";
    const reservationId = "22222222-2222-4222-8222-222222222222";
    const modelId = "33333333-3333-4333-8333-333333333333";
    const unitId = "44444444-4444-4444-8444-444444444444";
    const roleId = "55555555-5555-4555-8555-555555555555";
    const employeeId = "66666666-6666-4666-8666-666666666666";
    const createReservation = vi.fn(); const updateReservation = vi.fn(); const deleteReservation = vi.fn(); const resolveReservation = vi.fn(); const addAssignment = vi.fn();
    const people = {
      list: vi.fn().mockResolvedValue([{ id: "user", active: true, telegramId: "12345" }]),
      permissionsForUser: vi.fn().mockResolvedValue(["apex.projectProblems.notify"]),
      getTelegramInboxSettings: vi.fn().mockResolvedValue({ workUsername: null }), logTelegramDialogMessage: vi.fn(), markTelegramDialogMessageDeleted: vi.fn(),
      getById: vi.fn(),
    } as unknown as People.PeopleService;
    const projects = { listProjects: vi.fn().mockResolvedValue([]), createReservation, updateReservation, deleteReservation, resolveReservation, addAssignment } as unknown as Projects.ProjectsService;
    const updates = [
      `nav:project:reservations:${projectId}`, `nav:reservation:model:${modelId}`, `nav:reservation:qty:${reservationId}:1`, `nav:reservation:units:${reservationId}`,
      `nav:reservation:unit:${unitId}`, "nav:reservation:units:save", `nav:project:problems:${projectId}`, `nav:problem:role:${roleId}`,
      `nav:crew:person:${employeeId}`, `nav:crew:add:${employeeId}`, `nav:crew:invite:${employeeId}`,
    ].map((data, index) => ({ update_id: index + 1, callback_query: { id: String(index), data, from: { id: 12345 } } }));
    let polled = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (String(url).endsWith("/getUpdates")) { if (polled) return new Promise<Response>(() => {}); polled = true; return Response.json({ ok: true, result: updates }); }
      return Response.json({ ok: true, result: { message_id: 10 } });
    });
    startTelegramBot({ people, appSettings: {} as AppSettings.AppSettingsService, projects, equipment: {} as Equipment.EquipmentService });
    await vi.waitFor(() => expect(people.permissionsForUser).toHaveBeenCalledTimes(updates.length));
    expect(createReservation).not.toHaveBeenCalled();
    expect(updateReservation).not.toHaveBeenCalled();
    expect(deleteReservation).not.toHaveBeenCalled();
    expect(resolveReservation).not.toHaveBeenCalled();
    expect(addAssignment).not.toHaveBeenCalled();
    expect(people.getById).not.toHaveBeenCalled();
  });

  it("rechecks a revoked reservation permission immediately before a stale model callback writes", async () => {
    env.auth.telegramBotToken = "test-token";
    const projectId = "11111111-1111-4111-8111-111111111111";
    const modelId = "22222222-2222-4222-8222-222222222222";
    const project = { id: projectId, baseName: "Тест", name: "Тест", clientId: "c", status: "draft", startsAt: null, endsAt: null, serviceMode: "full_service" } as Projects.ProjectDTO;
    const createReservation = vi.fn();
    const people = {
      list: vi.fn().mockResolvedValue([{ id: "user", active: true, telegramId: "12345" }]),
      permissionsForUser: vi.fn().mockResolvedValueOnce(["projects.reservation.manage"]).mockResolvedValueOnce(["projects.reservation.manage"]).mockResolvedValueOnce([]),
      getTelegramInboxSettings: vi.fn().mockResolvedValue({ workUsername: null }), logTelegramDialogMessage: vi.fn(), markTelegramDialogMessageDeleted: vi.fn(),
    } as unknown as People.PeopleService;
    const projects = { hiddenSiteProjectIds: vi.fn().mockResolvedValue([]), listProjects: vi.fn().mockResolvedValue([project]), getProject: vi.fn().mockResolvedValue(project), listReservations: vi.fn().mockResolvedValue([]), createReservation } as unknown as Projects.ProjectsService;
    const updates = [`nav:project:reservations:${projectId}`, "nav:reservation:add", `nav:reservation:model:${modelId}`].map((data, index) => ({ update_id: index + 1, callback_query: { id: String(index), data, from: { id: 12345 } } }));
    let polled = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      if (String(url).endsWith("/getUpdates")) { if (polled) return new Promise<Response>(() => {}); polled = true; return Response.json({ ok: true, result: updates }); }
      return Response.json({ ok: true, result: { message_id: 10 } });
    });
    startTelegramBot({ people, appSettings: {} as AppSettings.AppSettingsService, projects, equipment: { listModels: vi.fn().mockResolvedValue([]) } as unknown as Equipment.EquipmentService });
    await vi.waitFor(() => expect(people.permissionsForUser).toHaveBeenCalledTimes(3));
    expect(createReservation).not.toHaveBeenCalled();
  });
});
