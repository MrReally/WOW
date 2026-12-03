export interface ModelAvailabilityForSelection {
  modelId: string;
  available: number;
  required?: number;
}
export interface SelectionAvailability {
  ok: boolean;
  fits: string[];
  blocking: string[];
}

/** A mixed selection reserves a fixed quantity of each model for the entire interval. */
export function selectionAvailability(
  mode: "any" | "all",
  quantity: number,
  mixAllowed: boolean,
  models: readonly ModelAvailabilityForSelection[],
): SelectionAvailability {
  if (!Number.isInteger(quantity) || quantity <= 0 || models.length === 0) throw new Error("Invalid selection");
  if (new Set(models.map(model => model.modelId)).size !== models.length) throw new Error("Duplicate model");
  if (models.some(model => !Number.isInteger(model.available) || model.available < 0 || (model.required !== undefined && (!Number.isInteger(model.required) || model.required <= 0)))) throw new Error("Invalid model quantity");
  if (mode === "all") {
    const fits = models.filter(model => model.available >= (model.required ?? 1)).map(model => model.modelId);
    const blocking = models.filter(model => model.available < (model.required ?? 1)).map(model => model.modelId);
    return { ok: blocking.length === 0, fits, blocking };
  }
  const fits = models.filter(model => model.available >= quantity).map(model => model.modelId);
  const ok = mixAllowed ? models.reduce((sum, model) => sum + model.available, 0) >= quantity : fits.length > 0;
  return { ok, fits: mixAllowed && ok ? models.filter(model => model.available > 0).map(model => model.modelId) : fits, blocking: ok ? [] : models.map(model => model.modelId) };
}
