import { useEffect, useRef } from "react";
import type { Equipment, Plans } from "@sever/contracts";
import { resolveModel } from "./drawing.tsx";
import { cableAttrs } from "./planUtils.ts";
import { extensionCode, isExtensionPoint, positive, powerConnections, sellerPlace } from "./plotLayers.ts";

export function PowerPointSheet({ point, elements, models, close }: {
  point: Plans.PlanElementDTO; elements: Plans.PlanElementDTO[]; models: Equipment.EquipmentModelDTO[]; close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const place = sellerPlace(point);
  const extension = isExtensionPoint(point);
  const { upstream, downstream, unknown } = powerConnections(point, elements);
  const model = resolveModel(point, models);
  const attrs = point.attrs ?? {};
  const cable = cableAttrs(model);
  const length = positive(attrs.cableLengthM, attrs.lengthM, attrs.extensionLengthM, cable?.lengthM, /(?:^|[^\d])(\d+(?:[.,]\d+)?)\s*(?:м|m)(?=\s|$|[·,/])/iu.exec(point.label)?.[1]?.replace(",", "."));
  const sockets = positive(attrs.availableOutlets, attrs.socketCount, attrs.outletCount, cable?.sideBQty);
  const names = (points: Plans.PlanElementDTO[]) => points.map(p => sellerPlace(p)?.name || p.label || resolveModel(p, models)?.name || "Без названия").join(", ");
  const title = place ? "Торговое место" : extension ? "Удлинитель" : "Точка питания";
  const name = place?.name || point.label.trim() || title;
  return <dialog className="fixture-sheet" ref={ref} onClose={close} aria-label={title}
    onClick={event => { if (event.target === ref.current) ref.current.close(); }}>
    <section>
      <header><strong>{title}</strong><button aria-label="Закрыть карточку" onClick={() => ref.current?.close()}>✕</button></header>
      <h3>{extension ? extensionCode(point) || name : name}</h3>
      {extension && name !== extensionCode(point) && <small>{name}</small>}
      {model?.name && model.name !== name && <small>{model.name}</small>}
      <dl className="plot-power-data">
        {extension && <><dt>Длина</dt><dd>{length ? length + " м" : "Не указана"}</dd></>}
        <dt>{place ? "Требуется розеток" : "Розетки"}</dt><dd>{place ? attrs.requiredOutlets : sockets ?? "Не указано"}</dd>
        {(extension || place) && <><dt>Откуда питание</dt><dd>{names(upstream) || "На схеме не указано"}</dd></>}
        {!place && <><dt>Куда идёт питание</dt><dd>{names(downstream) || "На схеме не указано"}</dd></>}
        {unknown.length > 0 && <><dt>Связи без направления</dt><dd>{names(unknown)}</dd></>}
      </dl>
      {typeof attrs.note === "string" && <p>{attrs.note}</p>}
    </section>
  </dialog>;
}