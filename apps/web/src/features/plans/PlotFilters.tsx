import { LAYER_COLOR } from "./planUtils.ts";
import type { Plans } from "@sever/contracts";
import { plotLayer, plotFilters, type PlotLayer } from "./plotLayers.ts";

export function PlotFilters({ visible, toggle, elements }: { elements:Plans.PlanElementDTO[]; visible: Set<PlotLayer>; toggle: (layers: PlotLayer[]) => void }) {
  const present=new Set(elements.map(plotLayer));
  return <div className="plot-filters" role="group" aria-label="Слои схемы">
    {plotFilters.filter(f=>!(f.id==="rig" || f.id==="foh") || present.has(f.id)).map(({ id, label, layers }) => <button type="button" key={id}
      style={{ ["--layer" as string]: id==="rig"?"var(--blue-text)":id==="foh"?"var(--orange-text)":id === "other" ? "var(--label-secondary)" : LAYER_COLOR[id] }}
      aria-pressed={layers.every(layer => visible.has(layer))} onClick={() => toggle(layers)}>{label}</button>)}
  </div>;
}