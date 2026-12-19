import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Equipment } from "@sever/contracts";

const mocks = vi.hoisted(() => ({
  createModel: vi.fn(),
  createUnit: vi.fn(),
  setStock: vi.fn(),
  stock: null as Equipment.ModelStockDTO | null,
  warehouses: [] as Equipment.WarehouseDTO[],
  cableSettings: null as Equipment.CableSettingsDTO | null,
}));

vi.mock("../src/features/warehouse/hooks.ts", () => ({
  useCreateType: () => ({ mutate: vi.fn(), isPending: false }),
  useCreateModel: () => ({ mutate: mocks.createModel, isPending: false }),
  useCreateUnit: () => ({ mutateAsync: mocks.createUnit, isPending: false }),
  useSetModelStock: () => ({ mutate: mocks.setStock, isPending: false }),
  useWarehouses: () => ({ data: mocks.warehouses }),
  useCableSettings: () => ({ data: mocks.cableSettings }),
  useCategories: () => ({ data: [] }),
  useModelStockAtWarehouse: () => ({ data: mocks.stock }),
}));

import { AddModelSheet } from "../src/features/warehouse/components/AddModelSheet.tsx";

const types = [
  { id: "serial", name: "Оборудование", trackingMode: "serial", reservationAssignmentMode: null },
  { id: "cable", name: "Кабели", trackingMode: "cable", reservationAssignmentMode: null },
] as Equipment.EquipmentTypeDTO[];

describe("creating a model with a saved auto-name template", () => {
  beforeEach(() => {
    mocks.createModel.mockReset();
    mocks.cableSettings = null;
  });

  it("waits for settings, then submits a serial extension's calculated name", () => {
    const view = render(<AddModelSheet open onClose={vi.fn()} types={types} models={[]} />);
    fireEvent.click(screen.getByLabelText("Это удлинитель: хранить длину и розетки"));
    fireEvent.change(screen.getByLabelText("Длина, м"), { target: { value: "10" } });
    fireEvent.change(screen.getByLabelText("Сторона B"), { target: { value: "Schuko" } });
    fireEvent.change(screen.getAllByLabelText("Кол-во")[1]!, { target: { value: "4" } });
    expect((screen.getByRole("button", { name: "Создать модель" }) as HTMLButtonElement).disabled).toBe(true);

    mocks.cableSettings = { connectors: [], nameFormat: ["[sideA] [arrow] [sideB] [length]"], extensionNameFormat: ["Удлинитель [length] м / [outlets] розетки"] };
    view.rerender(<AddModelSheet open onClose={vi.fn()} types={types} models={[]} />);
    expect(screen.getByText("Автоимя: Удлинитель 10 м / 4 розетки")).toBeTruthy();
    expect((screen.getByLabelText("Название модели") as HTMLInputElement).value).toBe("Удлинитель 10 м / 4 розетки");
    fireEvent.change(screen.getByLabelText("Сразу добавить единиц"), { target: { value: "2" } });
    expect((screen.getByLabelText("Короткая маркировка") as HTMLInputElement).value).toBe("E10m4s");
    fireEvent.click(screen.getByRole("button", { name: "Создать модель" }));
    expect(mocks.createModel).toHaveBeenCalledWith(expect.objectContaining({ name: "Удлинитель 10 м / 4 розетки", attrs: expect.objectContaining({ lengthM: 10, sideBQty: 4 }), initialUnits: { count: 2, assetTagPrefix: "E10m4s" } }), expect.any(Object));
  });

  it("prefills only available Schuko connectors and allows manual names and markings", () => {
    mocks.cableSettings = { connectors: ["Schuko plug male", "Schuko socket female"], nameFormat: ["[sideA] [arrow] [sideB] [length]"], extensionNameFormat: ["E[length]m[outlets]s"] };
    render(<AddModelSheet open onClose={vi.fn()} types={types} models={[]} />);
    fireEvent.click(screen.getByLabelText("Это удлинитель: хранить длину и розетки"));
    expect((screen.getByLabelText("Тип кабеля") as HTMLInputElement).value).toBe("Power");
    expect((screen.getByLabelText("Сторона A") as HTMLInputElement).value).toBe("Schuko plug male");
    expect((screen.getByLabelText("Сторона B") as HTMLInputElement).value).toBe("Schuko socket female");
    fireEvent.change(screen.getByLabelText("Длина, м"), { target: { value: "10" } });
    expect((screen.getByLabelText("Название модели") as HTMLInputElement).value).toBe("E10m1s");
    fireEvent.change(screen.getByLabelText("Название модели"), { target: { value: "Мой удлинитель" } });
    fireEvent.change(screen.getByLabelText("Длина, м"), { target: { value: "15" } });
    expect((screen.getByLabelText("Название модели") as HTMLInputElement).value).toBe("Мой удлинитель");
    fireEvent.change(screen.getByLabelText("Сразу добавить единиц"), { target: { value: "1" } });
    expect((screen.getByLabelText("Короткая маркировка") as HTMLInputElement).value).toBe("E15m1s");
    fireEvent.change(screen.getByLabelText("Короткая маркировка"), { target: { value: "CUSTOM" } });
    fireEvent.change(screen.getByLabelText("Длина, м"), { target: { value: "20" } });
    expect((screen.getByLabelText("Короткая маркировка") as HTMLInputElement).value).toBe("CUSTOM");
    fireEvent.click(screen.getByRole("button", { name: "Создать модель" }));
    expect(mocks.createModel).toHaveBeenCalledWith(expect.objectContaining({ name: "Мой удлинитель", initialUnits: { count: 1, assetTagPrefix: "CUSTOM" } }), expect.any(Object));
  });

  it("does not invent Schuko connectors when they are absent from settings", () => {
    mocks.cableSettings = { connectors: ["Schuko plug male", "XLR 3 pin male"], nameFormat: ["[sideA] [arrow] [sideB] [length]"], extensionNameFormat: ["E[length]m[outlets]s"] };
    render(<AddModelSheet open onClose={vi.fn()} types={types} models={[]} />);
    fireEvent.click(screen.getByLabelText("Это удлинитель: хранить длину и розетки"));
    expect((screen.getByLabelText("Сторона A") as HTMLInputElement).value).toBe("Schuko plug male");
    expect((screen.getByLabelText("Сторона B") as HTMLInputElement).value).toBe("");
  });

  it("does not carry an extension auto-name into a cable model after switching type", () => {
    mocks.cableSettings = { connectors: [], nameFormat: ["[type]-[length]"], extensionNameFormat: ["E[length]m[outlets]s"] };
    render(<AddModelSheet open onClose={vi.fn()} types={types} models={[]} />);
    fireEvent.click(screen.getByLabelText("Это удлинитель: хранить длину и розетки"));
    fireEvent.change(screen.getByLabelText("Длина, м"), { target: { value: "10" } });
    expect((screen.getByLabelText("Название модели") as HTMLInputElement).value).toBe("E10m1s");
    fireEvent.change(screen.getByLabelText("Тип", { selector: "select" }), { target: { value: "cable" } });
    expect((screen.getByPlaceholderText("Power-10m") as HTMLInputElement).value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Создать модель" }));
    expect(mocks.createModel).toHaveBeenCalledWith(expect.objectContaining({ name: "Power-10m" }), expect.any(Object));
  });

  it("submits the configured cable name with adjacent placeholders", () => {
    mocks.cableSettings = { connectors: [], nameFormat: ["[type]-[length]"], extensionNameFormat: ["E[length]m[outlets]s"] };
    render(<AddModelSheet open onClose={vi.fn()} types={types} models={[]} />);
    fireEvent.change(screen.getByLabelText("Тип", { selector: "select" }), { target: { value: "cable" } });
    fireEvent.change(screen.getByLabelText("Тип кабеля"), { target: { value: "DMX" } });
    fireEvent.change(screen.getByLabelText("Длина, м"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Создать модель" }));
    expect(mocks.createModel).toHaveBeenCalledWith(expect.objectContaining({ name: "DMX-5m" }), expect.any(Object));
  });
});

describe("direct warehouse model actions", () => {
  beforeEach(() => {
    mocks.createUnit.mockReset();
    mocks.setStock.mockReset();
    mocks.cableSettings = null;
    mocks.warehouses = [{ id: "baza", name: "BAZA", isDefault: true }] as Equipment.WarehouseDTO[];
    mocks.stock = null;
  });

  it("preselects the clicked model and shows the assigned unit number for copying", async () => {
    const model = { id: "extension", typeId: "serial", name: "E-3m3s", trackingMode: "serial" } as Equipment.EquipmentModelDTO;
    const units = [{ modelId: model.id, assetTag: "E-3m3s-012" }] as Equipment.EquipmentUnitDTO[];
    mocks.createUnit.mockResolvedValue({ assetTag: "E-3m3s-013" });
    render(<AddModelSheet open onClose={vi.fn()} types={types} models={[model]} units={units} fixedModel={model} selectedWarehouseId="baza" />);
    expect((screen.getByLabelText("Модель") as HTMLInputElement).readOnly).toBe(true);
    fireEvent.change(screen.getByLabelText("Количество для E-3m3s-"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Создать", exact: true }));
    await waitFor(() => expect(screen.getByText("E-3m3s-013 создан")).toBeTruthy());
    expect((screen.getByLabelText("Созданные номера") as HTMLInputElement).value).toBe("E-3m3s-013");
    expect(mocks.createUnit).toHaveBeenCalledWith({ modelId: model.id, assetTag: "E-3m3s-013", warehouseId: "baza" });
  });

  it("does not reconcile below unavailable stock and keeps the existing storage zone", () => {
    const model = { id: "dmx", typeId: "cable", name: "DMX 5m XLR3", trackingMode: "cable" } as Equipment.EquipmentModelDTO;
    mocks.stock = { modelId: model.id, warehouseId: "baza", zoneId: "shelf", total: 20, inStock: 12, onProjects: 8, inRepair: 0 };
    render(<AddModelSheet open onClose={vi.fn()} types={types} models={[model]} fixedModel={model} selectedWarehouseId="baza" />);
    const save = screen.getByRole("button", { name: "Сохранить количество" }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText("Общее количество"), { target: { value: "7" } });
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Общее количество"), { target: { value: "21" } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    expect(mocks.setStock).toHaveBeenCalledWith({ modelId: model.id, warehouseId: "baza", zoneId: "shelf", total: 21 }, expect.any(Object));
  });
});
