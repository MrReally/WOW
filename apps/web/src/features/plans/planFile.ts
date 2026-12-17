import { Plans } from "@sever/contracts";

export const { template, portablePlan } = Plans;

export function downloadPlan(file: Plans.PlanFile | Plans.PlanCatalog, filename: string) {
  const url = URL.createObjectURL(new Blob([Plans.serializeFile(file)], { type: "application/json" }));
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
