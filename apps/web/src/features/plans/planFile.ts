import type { Plans } from "@sever/contracts";

export const template: Plans.PlanFile = {
  format: "sever.plan.v1",
  instructions: "Верни только JSON по образцу. 1 единица = 1 см. Начало сверху слева, X вправо, Y вниз. stageW и stageH целые. x,y — центр, w,h — размеры, rotation — градусы по часовой стрелке. До 2 знаков после запятой. Уникальный id из латиницы, цифр, _ и -. Виды kind: fixture, truss, audio, power, label, cable. Слои layer: light, sound, power, audio, dmx. Только cable имеет fromId и toId со ссылками на узлы, слой power, audio или dmx. DMX: universe 1–64, адреса 1–512. На элементе указывай modelId из каталога (UUID модели). id — отдельный уникальный ID объекта схемы. Не передавай unitId. Для выбранного режима скопируй название и число каналов из dmxModes. Пустой массив означает, что режимы не указаны. В attrs прибора укажи modelName (точное имя в каталоге для фото), fixtureId, dmxMode, dmxChannels, dmxUniverse, dmxAddress. Для геометрии используй label с w,h и attrs.symbol (wall, window, column, table, chair, stairs, zone), для поворотов кабеля — waypoint, для света — bar, par, spot, wash. Укажи dmxUniverse также в attrs кабелей. Не выдумывай неизвестные параметры. До 1000 элементов.",
  name: "Сцена 8 × 6 м",
  stageW: 800,
  stageH: 600,
  elements: [
    { id: "T1", kind: "truss", layer: "light", label: "Ферма", x: 400, y: 80, w: 600, h: 20 },
    { id: "F1", modelId: null, kind: "fixture", layer: "light", label: "Spot 101", x: 200, y: 120, rotation: 30,
      attrs: { modelName: "Spot", symbol: "spot", fixtureId: 101, dmxMode: "Standard", z: 500, dmxUniverse: 1, dmxAddress: 1, dmxChannels: 16, powerW: 200, requiredOutlets: 1 } },
    { id: "P1", kind: "power", layer: "power", label: "Питание", x: 100, y: 300,
      attrs: { availableOutlets: 4, maxPowerW: 3500, voltage: 230 } },
    { id: "C1", kind: "cable", layer: "power", label: "Линия", x: 0, y: 0, fromId: "P1", toId: "F1", attrs: { cableLengthM: 5 } },
  ],
};

export function portablePlan({ name, stageW, stageH, elements }: Plans.PlanDTO): Plans.PlanFile {
  return {
    format: "sever.plan.v1", name, stageW, stageH,
    elements: elements.map(({ id, modelId, label, kind, layer, x, y, rotation, w, h, fromId, toId, attrs }) => ({
      id, label, kind, layer, x, y, rotation, attrs, ...(modelId && {modelId}),
      ...(w != null && { w }), ...(h != null && { h }),
      ...(fromId && { fromId }), ...(toId && { toId }),
    })),
  };
}

export function downloadPlan(file: Plans.PlanFile | Plans.PlanCatalog, filename: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, file.format === "sever.catalog.v1" ? 0 : 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename + ".sever.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function readPlan(file: File): Promise<Plans.PlanFile> {
  if (file.size > 950000) throw new Error("Файл больше 950 КБ");
  const value = JSON.parse(await file.text());
  if (value?.format !== template.format || typeof value.name !== "string" ||
      !Array.isArray(value.elements) || !value.elements.length || value.elements.length > 1000) {
    throw new Error("Нужен файл sever.plan.v1 с 1–1000 элементами. Сверьтесь с шаблоном.");
  }
  return value;
}
