import type { Equipment, Plans } from "@sever/contracts";

type Point = Plans.PlanElementDTO;
const legacySymbols: Record<string, string> = {
  "стул": "chair", "стол": "table", "колонна": "column", "перегородка": "wall",
  "дальний торец": "wall", "окно": "window", "лестница": "stairs",
};

export function symbolFor(e: Point) {
  if (typeof e.attrs?.symbol === "string") return e.attrs.symbol;
  const title = e.label.toLowerCase().trim();
  if (e.kind === "label") {
    if (/точка трассы|waypoint/.test(title)) return "waypoint";
    if (/стена$/.test(title)) return "wall";
    return legacySymbols[title] ?? "zone";
  }
  if (/led bar/.test(title)) return "bar";
  if (/bee.eye/.test(title)) return "wash";
  if (/\bpar\b/.test(title)) return "par";
  if (/spot/.test(title)) return "spot";
  return "";
}

export function universe(e: Point) {
  return Number(e.attrs?.dmxUniverse) || Number(/^U(\d+)\b/i.exec(e.label)?.[1]) || 0;
}

export function ink(u: number) {
  return ["var(--plot-light)", "var(--plot-u1)", "var(--plot-u2)", "var(--plot-u3)"][u]
    ?? "hsl(" + (u * 137 % 360) + " 90% 72%)";
}

export function resolveModel(e: Point, models: Equipment.EquipmentModelDTO[]) {
  if (e.modelId) return models.find(m => m.id === e.modelId);
  const normalize = (name: string) => name.toLowerCase().trim().replace(/\s+/g, " ");
  const target = normalize(String(e.attrs?.modelName || e.label));
  if (!target) return;
  const matches = models.filter(m => normalize(m.name) === target || normalize(m.manufacturer + " " + m.name) === target);
  return matches.length === 1 ? matches[0] : undefined;
}

export function floorOrder(e: Point) {
  if (e.kind === "truss") return 3;
  if (e.kind !== "label") return 4;
  if (!e.w || !e.h) return 2;
  return symbolFor(e) === "window" ? 1 : 0;
}

// Keep the full equipment names in the key instead of shrinking them inside the desk.
export function fohCode(e: Point) {
  if (e.kind !== "label" || !e.w || !e.h || symbolFor(e) !== "zone") return;
  const name = e.label.trim();
  if (/^консоль FOH$/i.test(name)) return "A";
  if (/^ноутбук( *\/ *контроллер)? FOH$/i.test(name)) return "B";
  if (/^устройство FOH$/i.test(name)) return "C";
}

export function FloorMark({ e, editable }: { e: Point; editable: boolean }) {
  const key = symbolFor(e);
  const w = e.w ?? 0, h = e.h ?? 0;
  if (key === "waypoint") return editable ? <circle r={6} fill="var(--plot-muted)" /> : null;
  const number = /^(\d+)\s*·/.exec(e.label)?.[1];
  if (number) return <><rect x={-19} y={-18} width={38} height={36} rx={6} fill="var(--plot-u2)" /><text y={7} fontSize={21} fill="var(--plot-bg)">{number}</text></>;
  if (!w || !h) return <text fontSize={15} fill="var(--plot-muted)">{e.label}</text>;
  const frame = e.kind === "truss" || key === "column";
  const bar = e.kind === "label" && key === "table" && /^(бар|bar)$/i.test(e.label.trim());
  const zone = (key === "zone" && !frame) || bar;
  const code = fohCode(e);
  const desk = /^foh$/i.test(e.label.trim()) && h >= 120;
  const tint = /танцпол/i.test(e.label) ? "var(--plot-audio)" : /бар|foh/i.test(e.label) ? "var(--plot-power)" : "var(--plot-u2)";
  const solid = key === "wall" || key === "window" || key === "chair";
  const title = /кабель-канал|проектор|dmx out/i.test(e.label) ? "" : e.label.split(" /")[0]!;
  return <>
    <rect x={-w/2} y={-h/2} width={w} height={h} rx={solid && key !== "chair" ? 0 : 5}
      fill={zone ? tint : key === "window" ? "var(--plot-light)" : "var(--plot-muted)"}
      fillOpacity={zone ? .13 : solid ? .58 : .2} stroke={zone ? tint : "var(--plot-muted)"}
      strokeWidth={solid ? 0 : 2} strokeDasharray={zone ? "10 6" : undefined} />
    {frame && <path d={`M${-w/2} ${-h/2}l${w} ${h}m0 ${-h}l${-w} ${h}`} stroke="var(--plot-muted)" strokeWidth={3} />}
    {key === "stairs" && Array.from({length: 9}, (_, i) => <line key={i} x1={(i-4)*w/10} x2={(i-4)*w/10} y1={-h/2} y2={h/2} stroke="var(--plot-muted)" strokeWidth={3}/>)}
    {zone && title && <text y={desk ? h/2 - 6 : 0} dominantBaseline={desk ? "auto" : "central"}
      fontWeight={750} fontSize={code ? Math.min(28, w*.86, h*.8) : Math.min(bar ? 34 : 28, w*1.45/title.length, h*.6)}
      fill={code ? "var(--plot-text)" : tint}>{code ?? title}</text>}
  </>;
}

export function DeviceMark({ e, code }: { e: Point; code: string }) {
  const key = symbolFor(e);
  const power = e.kind === "power";
  const audio = e.kind === "audio";
  const color = power ? (/трёхфаз/i.test(e.label) ? "var(--plot-u1)" : /потолоч/i.test(e.label) ? "var(--plot-light)" : "var(--plot-power)") : audio ? "var(--plot-audio)" : ink(universe(e));
  const width = e.w ?? (key === "bar" ? 14 : 40);
  const height = e.h ?? (key === "bar" ? 23 : 40);
  const text = power ? e.label.match(/\d+А?/i)?.[0] : code;
  return <>
    <rect x={-width/2} y={-height/2} width={width} height={height} rx={audio || key === "bar" ? 4 : Math.min(width,height)/2}
      fill={power || e.mounted ? color : "var(--plot-bg)"} stroke={color} strokeWidth={4} />
    {key === "par" && <path d="M20 -12L42 -22V22L20 12Z" fill={color} opacity={.65}/>}
    {key === "wash" && <circle r={26} fill="none" stroke={color} strokeWidth={3} strokeDasharray="7 6"/>}
    {key === "bar" && !e.mounted ? <path d="M0 -7V7" stroke={color} strokeWidth={6}/> :
      <text y={7} transform={`rotate(${-e.rotation})`} fontWeight={750} fontSize={key === "bar" ? 14 : 20} fill={power || e.mounted ? "var(--plot-bg)" : color}>{e.mounted ? "✓" : text}</text>}
    <circle r={key === "bar" ? 14 : 25} fill="transparent"/>
  </>;
}
