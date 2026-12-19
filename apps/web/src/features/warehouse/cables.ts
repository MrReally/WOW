import type { Equipment } from "@sever/contracts";
import { equipmentModelSearchValues, matchesSearch, type EquipmentSearchData } from "../../lib/search.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

export function nameFormatForInput(format: string[], separator: " " | ""): string {
  return format.join(separator);
}

export function nameFormatFromInput(value: string): string[] {
  const template = value.trim();
  return template ? [template] : [];
}

export function extensionConnectorDefault(connectors: string[], side: "A" | "B"): string {
  const name = side === "A" ? "Schuko plug male" : "Schuko socket female";
  return connectors.find((connector) => connector.trim().toLowerCase() === name.toLowerCase()) ?? "";
}

export function extensionAssetTagPrefix(name: string, lengthM: number, outlets: number): string {
  const compactName = name.trim();
  if (compactName.length <= 24 && /^[\p{L}\p{N}._-]+$/u.test(compactName)) return compactName;
  return lengthM > 0 ? `E${lengthM}m${outlets}s` : "";
}

export function cableAttrs(model: Equipment.EquipmentModelDTO): Equipment.CableAttrs | null {
  // `cable` controls stock counting; serial-tracked extensions can carry the
  // same physical characteristics in attrs.
  if (!isRecord(model.attrs)) return null;
  const hasCableShape = typeof model.attrs.cableType === "string" || model.attrs.lengthM != null;
  if (!hasCableShape) return null;
  const legacy = typeof model.attrs.connectors === "string" ? model.attrs.connectors : "";
  return {
    cableType: typeof model.attrs.cableType === "string" ? model.attrs.cableType : "",
    lengthM: Number(model.attrs.lengthM) || 0,
    sideAConnector: typeof model.attrs.sideAConnector === "string" ? model.attrs.sideAConnector : legacy,
    sideAQty: Math.max(1, Math.trunc(Number(model.attrs.sideAQty) || 1)),
    sideBConnector: typeof model.attrs.sideBConnector === "string" ? model.attrs.sideBConnector : legacy,
    sideBQty: Math.max(1, Math.trunc(Number(model.attrs.sideBQty) || 1)),
    sideAEnds: Array.isArray(model.attrs.sideAEnds) ? model.attrs.sideAEnds.filter((value):value is string=>typeof value==="string") : undefined,
    sideBEnds: Array.isArray(model.attrs.sideBEnds) ? model.attrs.sideBEnds.filter((value):value is string=>typeof value==="string") : undefined,
    connectors: legacy || null,
  };
}

function interpolateNameFormat(format: string[], values: Record<string, string>, separator: string): string {
  return format.map((fragment) => fragment.replace(/\[([A-Za-z][A-Za-z0-9]*)\]/g, (placeholder, key: string) => values[key] ?? placeholder)).join(separator);
}

export function formatCableModel(model: Equipment.EquipmentModelDTO, format: string[] = ["[sideA]", "[arrow]", "[sideB]", "[length]"]): string {
  const attrs = cableAttrs(model);
  if (!attrs) return model.name;
  const side = (qty: number, connector: string, ends?:string[]) => ends?.length ? ends.join(" + ") : `${qty > 1 ? `${qty}x ` : ""}${connector || "?"}`;
  const parts: Record<string, string> = {
    type: attrs.cableType,
    sideA: side(attrs.sideAQty, attrs.sideAConnector,attrs.sideAEnds),
    arrow: "->",
    sideB: side(attrs.sideBQty, attrs.sideBConnector,attrs.sideBEnds),
    length: attrs.lengthM ? `${attrs.lengthM}m` : "",
    name: model.name,
  };
  return interpolateNameFormat(format, parts, " ").replace(/\s+/g, " ").replace(/\s+->\s+/g, " -> ").trim();
}

export function formatExtensionModel(model: Equipment.EquipmentModelDTO, format: string[] = ["E[length]m[outlets]s"]): string {
  const attrs = cableAttrs(model);
  if (!attrs) return model.name;
  const parts: Record<string, string> = {
    length: String(attrs.lengthM || 0),
    outlets: String(attrs.sideBQty || 1),
    type: attrs.cableType,
    name: model.name,
  };
  return interpolateNameFormat(format, parts, "").trim();
}

/** Legacy serial extensions can be filed under ordinary equipment types. */
export function isSerialExtension(model: Equipment.EquipmentModelDTO): boolean {
  return model.trackingMode === "serial" && (
    !!cableAttrs(model) || /удлинител|extension|schuko|^e-?\s*\d+(?:[.,]\d+)?\s*m\s*\d+\s*s(?:$|\b)/iu.test(model.name)
  );
}

export function warehouseModelMatches(model: Equipment.EquipmentModelDTO, query: string, data: EquipmentSearchData): boolean {
  const attrs = cableAttrs(model);
  return matchesSearch(query, [
    ...equipmentModelSearchValues(model, data),
    ...(isSerialExtension(model) ? ["силовой удлинитель", "power extension"] : []),
    ...(attrs?.lengthM ? [attrs.lengthM + " м", attrs.lengthM + "м", attrs.lengthM + " m", attrs.lengthM + "m"] : []),
  ]);
}

export function cableConnectorsLabel(attrs: Equipment.CableAttrs | null): string | null {
  if (!attrs) return null;
  const side = (name: string, qty: number, ends?: string[]) =>
    ends?.length ? ends.join(" + ") : [qty > 1 && qty + "×", name].filter(Boolean).join(" ");
  const a = side(attrs.sideAConnector, attrs.sideAQty, attrs.sideAEnds);
  const b = side(attrs.sideBConnector, attrs.sideBQty, attrs.sideBEnds);
  return a || b ? (a || "не указан") + " → " + (b || "не указан") : null;
}
