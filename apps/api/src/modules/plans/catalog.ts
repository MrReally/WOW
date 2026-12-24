import { validatePlanGeometry } from "./validation.js";
import { AppSettings } from "@sever/contracts";
import type { Equipment, Plans } from "@sever/contracts";

const key = (s:string) => s.normalize("NFKC").trim().toLowerCase().replace(/\s+/g," ");

// Accept legacy extension codes without treating a connector name as a cable.
function cableOrExtension(model:Equipment.EquipmentModelDTO) {
  if (model.trackingMode==="cable") return true;
  const attrs=model.attrs;
  if (attrs && (typeof attrs.cableType==="string" || attrs.lengthM!=null)) return true;
  const name=key(model.name);
  return /^e-?\s*\d+(?:[.,]\d+)?\s*m\s*(?:\d+\s*s\b|\d+\s*[xх×*]\s*\d+(?:[.,]\d+)?\b)/iu.test(name)
    || /^(?:удлинител[ьяеи]|кабель|extension (?:cord|cable|lead)|power cable)(?:\s|$)/iu.test(name);
}

export async function exportCatalog(models:Equipment.EquipmentModelDTO[], sources:Plans.CatalogSources,
  project:NonNullable<Awaited<ReturnType<Plans.CatalogSources["project"]>>>, now=new Date()) {
  const catalog=buildCatalog(models);
  const {startsAt,endsAt}=project;
  const asOf=now.toISOString();
  const status=project.status==="cancelled"?"cancelled":!startsAt || !endsAt?"missing_dates":
    !(Date.parse(startsAt)<Date.parse(endsAt))?"invalid_dates":Date.parse(endsAt)<=+now?"historical":"forecast";
  catalog.availabilityWindow={startsAt,endsAt,asOf,timeZone:AppSettings.SEVER_TIME_ZONE,status};
  if(status!=="forecast" || !startsAt || !endsAt) return catalog;
  const cables=models.filter(m=>!m.archivedAt && cableOrExtension(m));
  if(!cables.length) return catalog;
  const capacity=await sources.capacity(cables);
  const quantities=await sources.availability(project.id,startsAt,endsAt,capacity,asOf);
  for(const model of catalog.models){
    if(!capacity.has(model.modelId)) continue;
    const qty=quantities.get(model.modelId);
    if(qty==null) model.availabilityReason="unverified_handover";
    else model.projectAvailableQuantity=qty;
  }
  return catalog;
}

export function buildCatalog(models:Equipment.EquipmentModelDTO[]): Plans.PlanCatalog {
  return {format:"sever.catalog.v1", models:models.filter(m=>!m.archivedAt).map(m=>{
    const attrs = m.attrs as Equipment.ModelAttrs | null;
    const modes = Array.isArray(attrs?.dmxModes) ? attrs.dmxModes : [];
    const dmxModes = modes.filter(r=>typeof r?.name === "string" && key(r.name) &&
      Number.isInteger(r.channels) && r.channels>=1 && r.channels<=512)
      .map(({name,channels})=>({name,channels}));
    return {modelId:m.id,name:m.name,manufacturer:m.manufacturer,dmxModes,
      ...(!dmxModes.length && (attrs?.dmxChannels != null || attrs?.dmxModes != null) && {dmxNote:"Режимы не указаны"})};
  })};
}

// Only mutate the parsed copy. Both preview and import use a fresh active catalogue.
export function checkFile(file:Plans.PlanFile, catalog:Plans.PlanCatalog):Plans.ImportCheck {
  const errors:string[]=[], warnings:string[]=[];
  const ids = new Map(catalog.models.map(m=>[m.modelId.toLowerCase(),m]));
  const names = new Map<string,typeof catalog.models>();
  for (const m of catalog.models) {
    for (const name of new Set([key(m.name),key((m.manufacturer??"")+" "+m.name)]))
      names.set(name,[...(names.get(name)??[]),m]);
  }
  let matched=0;
  for (const e of file.elements) {
    const tag = e.label ? e.label+" ("+e.id.slice(0,8)+")" : e.id;
    let model = e.modelId ? ids.get(e.modelId.toLowerCase()) : undefined;
    if (e.modelId && !model) {
      errors.push(tag+": модель не найдена или архивирована. Проверьте modelId");
      continue;
    }
    if (!e.modelId && ["fixture","audio","truss"].includes(e.kind)) {
      const name=key(String(e.attrs?.modelName ?? "")) || key(e.label);
      const found=name ? names.get(name) ?? [] : [];
      if (found.length>1) {
        errors.push(tag+": несколько моделей с таким названием. Укажите modelId");
        continue;
      }
      model=found[0];
      if (!model) warnings.push(tag+": без привязки к модели");
    }
    if (model) { e.modelId=model.modelId; matched++; }
    const attrs=e.attrs;
    if (!attrs) continue;
    delete attrs.dmxUnverified;
    const mode=attrs.dmxMode ?? attrs.mode;
    if (typeof mode!=="string" || !mode.trim()) continue;
    const pair=model?.dmxModes.find(m=>key(m.name)===key(mode));
    if (!pair) {
      attrs.dmxUnverified=true;
      warnings.push(tag+": режим «"+mode+"» не проверен по каталогу");
      continue;
    }
    if (attrs.dmxChannels!=null && attrs.dmxChannels!==pair.channels) {
      errors.push(tag+": конфликт каналов. В файле "+attrs.dmxChannels+", в каталоге "+pair.channels);
      continue;
    }
    attrs.dmxMode=pair.name;
    attrs.dmxChannels=pair.channels;
    if (attrs.dmxAddress!=null && attrs.dmxAddress+pair.channels-1>512)
      errors.push(tag+": режим выходит за адрес 512");
  }
  const fixtureIds=new Set<string>();
  const slots=new Map<string,string>();
  for(const e of file.elements){
    try {
      validatePlanGeometry({stage_w:file.stageW,stage_h:file.stageH},e);
    } catch(error) {
      errors.push(e.id+": "+(error as Error).message);
    }
    const attrs=e.attrs??{};
    if(attrs.dmxMode && attrs.mode && attrs.dmxMode!==attrs.mode) warnings.push(e.id+": mode и dmxMode различаются, используется dmxMode");
    if(attrs.plotRole && e.kind!=="label" && e.kind!=="truss") warnings.push(e.id+": роль разметки не применяется к оборудованию");
    if(e.kind!=="fixture") continue;
    const id=String(attrs.fixtureId??"").trim();
    if(id && fixtureIds.has(id)) warnings.push(e.id+": повторяется fixtureId "+id);
    if(id) fixtureIds.add(id);
    const {dmxAddress:start,dmxUniverse:u,dmxChannels:n}=attrs;
    if(!start || !u || !n) warnings.push(e.id+": неполный DMX (universe, адрес или канальность)");
    if(!start || !u) continue;
    const end=start+(n??1)-1;
    if(end>512) warnings.push(e.id+": диапазон DMX выходит за 512");
    const seen=new Set<string>();
    for(let ch=start;ch<=Math.min(end,512);ch++){
      const slot=u+"/"+ch;
      const first=slots.get(slot);
      if(first && !seen.has(first)){
        warnings.push(e.id+" и "+first+": пересечение DMX U"+slot);
        seen.add(first);
      }
      if(!first) slots.set(slot,e.id);
    }
  }
  return {errors,warnings,matched};
}
