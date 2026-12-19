import { LAYER_COLOR } from "./planUtils.ts";
import { plotFilters, type PlotLayer } from "./plotLayers.ts";

export function PlotFilters({ visible, toggle }: { visible: Set<PlotLayer>; toggle: (layers: PlotLayer[]) => void }) {
  return <div className="plot-filters" role="group" aria-label="Слои схемы">
    {plotFilters.map(({ id, label, layers }) => <button type="button" key={id}
      style={{ ["--layer" as string]: id === "other" ? "var(--label-secondary)" : LAYER_COLOR[id] }}
      aria-pressed={layers.every(layer => visible.has(layer))} onClick={() => toggle(layers)}>{label}</button>)}
  </div>;
}