export interface ModelAvailabilityForSelection {
  modelId: string;
  available: number | null;
  required?: number;
}
export interface SelectionAvailability {
  ok: boolean | null;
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
  if (models.some(model => (model.available !== null && (!Number.isInteger(model.available) || model.available < 0)) || (model.required !== undefined && (!Number.isInteger(model.required) || model.required <= 0)))) throw new Error("Invalid model quantity");
  const unknown = models.some(model => model.available === null);
  if (mode === "all") {
    const fits = models.filter(model => model.available !== null && model.available >= (model.required ?? 1)).map(model => model.modelId);
    const blocking = models.filter(model => model.available !== null && model.available < (model.required ?? 1)).map(model => model.modelId);
    return { ok: blocking.length ? false : unknown ? null : true, fits, blocking };
  }
  const fits = models.filter(model => model.available !== null && model.available >= quantity).map(model => model.modelId);
  const knownTotal = models.reduce((sum, model) => sum + (model.available ?? 0), 0);
  const enough = mixAllowed ? knownTotal >= quantity : fits.length > 0;
  const ok = enough ? true : unknown ? null : false;
  return { ok, fits: mixAllowed && enough ? models.filter(model => model.available !== null && model.available > 0).map(model => model.modelId) : fits, blocking: ok === false ? models.map(model => model.modelId) : [] };
}
