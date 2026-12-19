import { DeviceMark, FloorMark, fohCode, floorOrder, ink, universe } from "./drawing.tsx";
import { FixtureSheet } from "./FixtureSheet.tsx";
import { PowerPointSheet } from "./PowerPointSheet.tsx";
import { plotLayer, type PlotLayer } from "./plotLayers.ts";
import "./drawing.css";
import { useMemo, useRef, useState } from "react";
import { type Equipment, Plans } from "@sever/contracts";
import { elementLabel, LAYER_COLOR, stageSymbol } from "./planUtils.ts";



interface Props {
  plan: Plans.PlanDTO;
  elements: Plans.PlanElementDTO[]; // may be a local (optimistic) copy
  visible: ReadonlySet<PlotLayer>;
  editable: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onDrag: (id: string, x: number, y: number) => void;
  onDrop: (id: string) => void;
  models: Equipment.EquipmentModelDTO[];
}

function Marker({ el, model, color, selected, muted }: { el: Plans.PlanElementDTO; model?: Equipment.EquipmentModelDTO; color: string; selected: boolean; muted: boolean }) {
  const symbol = stageSymbol(model);
  const width = el.w ?? symbol.width;
  const height = el.h ?? symbol.height;
  const paint = el.mounted ? "var(--plot-audio)" : symbol.color ?? color;
  const labelOffset = height / 2 + 13;
  const ring = selected ? <rect x={-width / 2 - 5} y={-height / 2 - 5} width={width + 10} height={height + 10} rx={5} fill="none" stroke={paint} strokeWidth={1.5} opacity={0.7} /> : null;
  let shape;
  if (el.kind === "fixture") {
    if (symbol.shape === "circle") shape = <ellipse rx={width / 2} ry={height / 2} fill={paint} fillOpacity={0.14} stroke={paint} strokeWidth={1.6} />;
    else if (symbol.shape === "diamond") shape = <rect x={-width / 2} y={-height / 2} width={width} height={height} rx={2} fill={paint} fillOpacity={0.14} stroke={paint} strokeWidth={1.6} transform="rotate(45)" />;
    else shape = <rect x={-width / 2} y={-height / 2} width={width} height={height} rx={symbol.shape === "bar" ? Math.min(4, height / 2) : 2} fill={paint} fillOpacity={0.14} stroke={paint} strokeWidth={1.6} />;
  } else if (el.kind === "truss") {
    const w = el.w ?? 120;
    shape = <rect x={-w / 2} y={-5} width={w} height={10} rx={2} fill={paint} fillOpacity={0.14} stroke={paint} strokeWidth={1.4} />;
  } else if (el.kind === "label") {
    shape = null;
  } else {
    shape = <rect x={-width / 2} y={-height / 2} width={width} height={height} rx={2} fill={paint} fillOpacity={0.14} stroke={paint} strokeWidth={1.4} />;
  }
  const label = elementLabel(el, model);
  return (
    <g transform={`translate(${el.x},${el.y}) rotate(${el.rotation})`} opacity={muted ? 0.45 : 1}>
      {ring}
      {shape}
      {label && (
        <text y={labelOffset} textAnchor="middle" fontSize={9} fill={paint} fontFamily="var(--font-mono)" transform={`rotate(${-el.rotation})`}>
          {el.mounted ? "✓ " : ""}{label}
        </text>
      )}
    </g>
  );
}

export function StageCanvas({ plan, elements: raw, visible, editable, selectedId, onSelect, onDrag, onDrop, models }: Props) {
  // Project only the canvas in edit mode. The inspector and saves keep the
  // original element ids, endpoints and coordinates, including during a drag.
  const layout = useMemo(() => editable ? Plans.planLayout(plan) : null, [editable, plan]);
  const elements = useMemo(() => layout ? Plans.outletView({ ...plan, elements: raw }, layout) : raw,
    [layout, plan, raw]);
  const editableOutlet = new Map(Array.from(layout?.aliases ?? [], ([source, target]) => [target, source]));
  const highlightedId = (selectedId && layout?.aliases.get(selectedId)) || selectedId;
  const svgRef = useRef<SVGSVGElement>(null);
  const [dragging, setDragging] = useState<string | null>(null);

  const pinch = useRef<{ distance: number; zoom: number; x: number; y: number } | null>(null);
  const toStage = (clientX: number, clientY: number) => {
    const rect = svgRef.current!.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * plan.stageW;
    const y = ((clientY - rect.top) / rect.height) * plan.stageH;
    return { x: Math.max(0, Math.min(plan.stageW, x)), y: Math.max(0, Math.min(plan.stageH, y)) };
  };

  const byId = new Map(elements.map((e) => [e.id, e]));
  const modelById = new Map(models.map((model) => [model.id, model]));
  const cables = elements.filter((e) => e.kind === "cable" && visible.has(e.layer));
  const points = elements.filter(e => e.kind !== "cable").sort((a,b) => floorOrder(a)-floorOrder(b) || (b.w ?? 0)*(b.h ?? 0)-(a.w ?? 0)*(a.h ?? 0));
  const devices = plan.elements.filter(e => e.kind === "fixture" || e.kind === "audio")
    .sort((a,b) => a.y-b.y || a.x-b.x || a.id.localeCompare(b.id));
  const shown = (e: Plans.PlanElementDTO) => {
    const layer = plotLayer(e);
    return layer === "base" || (layer === "waypoint" ? editable && visible.has(e.layer) : visible.has(layer));
  };
  const foh = points.filter(e => fohCode(e) && shown(e))
    .sort((a,b) => fohCode(a)!.localeCompare(fohCode(b)!));
  const detailed = points.length > 24 || points.some(e => e.kind === "label" && e.w && e.h);
  const [zoom, setZoom] = useState(1);
  const [sheet, setSheet] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const openDevice = (id: string) => {
    onSelect(id);
    setSheet(id);
  };
  const locate = (id: string) => {
    onSelect(id);
    const point = byId.get(id);
    const box = viewport.current;
    if (!point || !box) return;
    const next = Math.max(zoom, detailed ? 2 : 1);
    setZoom(next);
    requestAnimationFrame(() => box.scrollTo(
      box.scrollWidth * point.x / plan.stageW - box.clientWidth/2,
      box.scrollHeight * point.y / plan.stageH - box.clientHeight/3));
  };
  const groups = [...new Set([...devices.filter(shown), ...cables].map(universe).filter(Boolean))].sort((a,b) => a-b);
  const highlight = groups.includes(active) ? active : 0;
  const powerPoint = sheet === null ? undefined : points.find(e => e.id === sheet && e.kind === "power");
  const viewport = useRef<HTMLDivElement>(null);
  const scale = (next: number) => {
    const box = viewport.current!;
    const left = (box.scrollLeft + box.clientWidth/2) * next/zoom - box.clientWidth/2;
    const top = (box.scrollTop + Math.min(box.clientHeight,box.scrollHeight)/2) * next/zoom - box.clientHeight/2;
    setZoom(next);
    requestAnimationFrame(() => box.scrollTo(left,top));
  };


  return (
    <div className="plot">
    <div className="plot-tools">
      {plan.baseVersion && <small>Основа v{plan.baseVersion} · закреплена</small>}
      {!editable && devices.length > 0 && <button onClick={() => setSheet("")}>Монтаж · {devices.filter(e => e.mounted).length}/{devices.length}</button>}
      <button aria-label="Уменьшить" disabled={zoom === 1} onClick={() => scale(Math.max(1,zoom/2))}>−</button>
      <button aria-label="Вся схема" onClick={() => scale(1)}>{Number(zoom.toFixed(1))}×</button>
      <button aria-label="Увеличить" disabled={zoom === 8} onClick={() => scale(Math.min(8,zoom*2))}>+</button>
    </div>
    {!!groups.length && <div className="plot-universes">
      {groups.map(u => <button key={u} aria-pressed={active === u} style={{color:ink(u)}} onClick={() => setActive(active === u ? 0 : u)}>● U{u}</button>)}
    </div>}
    <div ref={viewport} className="plot-scroll"
      onTouchStart={event => {
        const [a,b] = Array.from(event.touches);
        if (editable || !a || !b) return;
        const rect = event.currentTarget.getBoundingClientRect();
        pinch.current = {
          distance: Math.max(1, Math.hypot(a.clientX-b.clientX, a.clientY-b.clientY)), zoom,
          x: event.currentTarget.scrollLeft+(a.clientX+b.clientX)/2-rect.left,
          y: event.currentTarget.scrollTop+(a.clientY+b.clientY)/2-rect.top,
        };
      }}
      onTouchMove={event => {
        const [a,b] = Array.from(event.touches);
        const origin = pinch.current;
        if (!origin || !a || !b) return;
        const box = event.currentTarget;
        const rect = box.getBoundingClientRect();
        const next = Math.max(1, Math.min(8, origin.zoom*Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)/origin.distance));
        setZoom(next);
        requestAnimationFrame(() => box.scrollTo(
          origin.x*next/origin.zoom-(a.clientX+b.clientX)/2+rect.left,
          origin.y*next/origin.zoom-(a.clientY+b.clientY)/2+rect.top));
      }}
      onTouchEnd={() => { pinch.current = null; }}
      onTouchCancel={() => { pinch.current = null; }}>

    <svg
      ref={svgRef}
      textAnchor="middle"
      viewBox={`0 0 ${plan.stageW} ${plan.stageH}`}
      style={{ width: zoom*100+"%", maxWidth: "none", display: "block", background: "transparent", border: 0, touchAction: editable ? "none" : "pan-x pan-y" }}
      onPointerMove={(e) => {
        if (!dragging) return;
        const { x, y } = toStage(e.clientX, e.clientY);
        onDrag(dragging, Math.max(0, Math.min(plan.stageW, x - (layout?.dx ?? 0))),
          Math.max(0, Math.min(plan.stageH, y - (layout?.dy ?? 0))));
      }}
      onPointerUp={() => {
        if (dragging) {
          onDrop(dragging);
          setDragging(null);
        }
      }}
      onPointerCancel={() => { if (dragging) onDrop(dragging); setDragging(null); }}
      onPointerLeave={() => {
        if (dragging) {
          onDrop(dragging);
          setDragging(null);
        }
      }}
    >
      {!detailed && <><rect x={6} y={6} width={plan.stageW - 12} height={plan.stageH - 12} rx={2} fill="none" stroke="var(--text3)" strokeWidth={1} strokeDasharray="5 4" />
      <text x={plan.stageW / 2} y={18} textAnchor="middle" fontSize={9} fill="var(--text3)" fontFamily="var(--font-mono)">СЦЕНА</text></>}
      {points.filter(e => floorOrder(e) < 4 && shown(e)).map(e => (
        <g key={e.id} data-plot-layer={plotLayer(e)} data-plot-id={e.id} opacity={!editable && plotLayer(e) === "base" ? .68 : 1}
          transform={`translate(${e.x} ${e.y}) rotate(${e.rotation})`} onPointerDown={event => {
          if (e.locked && editable) return;
          onSelect(e.id);
          if (editable) { event.currentTarget.setPointerCapture(event.pointerId); setDragging(e.id); }
        }}>
          <title>{e.label}</title>
          <FloorMark e={e} editable={editable}/>
          {selectedId === e.id && <circle r={14} stroke="var(--plot-text)" fill="none" strokeWidth={2}/>}
        </g>
      ))}

      {/* Cables first, so the lines sit under the devices they connect. A cable
          tracks its two endpoints live (positions include drag overrides). */}
      {cables.map((el) => {
        const a = byId.get(el.fromId ?? "");
        const b = byId.get(el.toId ?? "");
        if (!a || !b) return null;
        const color = el.layer === "dmx" ? ink(universe(el)) : LAYER_COLOR[el.layer];
        const sel = highlightedId === el.id;
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        return (
          <g key={el.id} data-plot-layer={el.layer} data-plot-id={el.id} opacity={highlight && el.layer === "dmx" && universe(el) !== highlight ? .12 : 1} style={{ cursor: "pointer" }} onPointerDown={() => onSelect(el.id)}>
            {/* fat transparent hit-line */}
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="transparent" strokeWidth={14} />
            <line
              x1={a.x} y1={a.y} x2={b.x} y2={b.y}
              stroke={color} strokeWidth={sel ? 5 : detailed ? 3.5 : 1.8} strokeLinecap="round"
              strokeDasharray={el.layer === "power" ? "6 3" : el.layer === "dmx" ? "12 6" : undefined} opacity={sel ? 1 : 0.85}
            />
            {el.label && (!detailed || sel) && (
              <text x={mx} y={my - 4} textAnchor="middle" fontSize={8} fill={color} fontFamily="var(--font-mono)">{el.label}</text>
            )}
          </g>
        );
      })}

      {/* Keep larger touch targets below the real symbols in dense clusters. */}
      {!editable && points.filter(e => shown(e) && (e.kind === "fixture" || e.kind === "audio" || e.kind === "power")).map(e =>
        <circle key={e.id} cx={e.x} cy={e.y} r={1} fill="transparent" stroke="transparent"
          strokeWidth={38} vectorEffect="non-scaling-stroke" onClick={() => openDevice(e.id)} />
      )}
      {points
        .filter(el => floorOrder(el) === 4 && shown(el))
        .map((el) => (
          <g
            key={el.id}
            data-plot-layer={plotLayer(el)}
            data-plot-id={el.id}
            opacity={highlight && el.kind === "fixture" && universe(el) !== highlight ? .24 : 1}
            onClick={() => { if (!editable && (el.kind === "fixture" || el.kind === "audio" || el.kind === "power")) openDevice(el.id); }}
            style={{ cursor: editable && !el.locked ? "grab" : "pointer" }}
            onPointerDown={(e) => {
              if (el.locked && editable) {
                const source = editableOutlet.get(el.id);
                if (source) onSelect(source);
                return;
              }
              onSelect(el.id);
              if (editable) {
                (e.target as Element).setPointerCapture?.(e.pointerId);
                setDragging(el.id);
              }
            }}
          >
            {detailed || el.kind === "power" ? <g transform={`translate(${el.x} ${el.y}) rotate(${el.rotation})`}>
              <title>{el.label}</title>
              {highlightedId === el.id && <circle r={31} fill="none" stroke="var(--plot-text)" strokeWidth={3}/>}
              <DeviceMark e={el} code={String(el.attrs?.fixtureId ?? (devices.findIndex(d => d.id === el.id)+1))}/>
            </g> : <Marker el={el} model={el.modelId ? modelById.get(el.modelId) : undefined} color={el.kind === "fixture" ? ink(universe(el)) : LAYER_COLOR[el.layer]} selected={highlightedId === el.id} muted={!visible.has(el.layer)} />}
          </g>
        ))}
    </svg>
    </div>
    {foh.length > 0 && <div className="plot-foh">
      {foh.map(e => <span key={e.id}><b>{fohCode(e)}</b>{e.label.replace(/ FOH$/i, "")}</span>)}
    </div>}
    {sheet !== null && !editable && (powerPoint
      ? <PowerPointSheet key={powerPoint.id} point={powerPoint} elements={elements} models={models} close={() => setSheet(null)}/>
      : <FixtureSheet key={plan.id} plan={plan} devices={devices} models={models} initial={sheet} close={() => setSheet(null)} focus={locate}/> )}
    </div>
  );
}
