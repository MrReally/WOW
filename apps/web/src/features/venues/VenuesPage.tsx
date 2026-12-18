import { VenuePlans } from "../plans/VenuePlans.tsx";
import { useEffect, useState } from "react";
import type { Venues } from "@sever/contracts";
import { Button, Card, Chip, EmptyState, Field, Input, Loading, Sheet } from "../../ui-kit/index.ts";
import { useSession } from "../../app/session.ts";
import { AddressInput } from "../places/AddressInput.tsx";
import { useArchiveVenue, useCreateVenue, useDeleteVenue, useUpdateVenue, useVenues } from "../plans/hooks.ts";
import { FleetDirectoryPage } from "./FleetDirectoryPage.tsx";
import { useI18n } from "../../app/i18n.tsx";
import { useQuery } from "@tanstack/react-query";
import type { Projects } from "@sever/contracts";
import { api } from "../../lib/api.ts";
import "./venues-v2.css";

type Draft = Pick<Venues.CreateVenueInput, "name" | "address" | "notes" | "contacts" | "workingHours" | "widthM" | "depthM" | "isVenue" | "isWarehouse">;
const emptyDraft = (): Draft => ({ name: "", address: "", notes: "", contacts: "", workingHours: "", widthM: null, depthM: null, isVenue: true, isWarehouse: false });

export function VenuesPage({ tab = "places" }: { tab?: "places" | "fleet" | "archive" }) {
  const { t } = useI18n();
  const { can } = useSession();
  const showArchive = tab === "archive";
  const venues = useVenues(showArchive);
  const projects = useQuery({ queryKey: ["projects", "list"], queryFn: () => api.get<Projects.ProjectDTO[]>("/api/projects"), enabled: can("projects.view") });
  const projectCounts = new Map<string, number>();
  for (const project of projects.data ?? []) if (project.venueId) projectCounts.set(project.venueId, (projectCounts.get(project.venueId) ?? 0) + 1);
  const create = useCreateVenue();
  const update = useUpdateVenue();
  const archive = useArchiveVenue();
  const remove = useDeleteVenue();
  const [creating, setCreating] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const saveNew = () => create.mutate(draft as Venues.CreateVenueInput, { onSuccess: () => { setDraft(emptyDraft()); setCreating(false); } });
  const modeRows=(venues.data??[]).filter(venue=>showArchive ? !!venue.archivedAt : !venue.archivedAt);
  const rows=modeRows
    .filter(venue=>!query.trim()||[venue.name,venue.address,venue.contacts].some(value=>value?.toLowerCase().includes(query.trim().toLowerCase())));
  const selected=(venues.data??[]).find(venue=>venue.id===selectedId)??null;
  if (tab === "fleet") return <FleetDirectoryPage />;
  return <div className="stack venues-page venues-v2">
    {!selected&&<>
    <div className="venues-v2__toolbar"><Input value={query} onChange={event=>setQuery(event.target.value)} placeholder={t("bo2.dir.searchPlaces")}/><span>{rows.length} {t("bo2.dir.records")}</span>{can("venues.manage")&&<Button onClick={()=>setCreating(true)}>{t("bo2.dir.addPlace")}</Button>}</div>
    <Sheet open={creating} onClose={()=>setCreating(false)} title="Новая площадка"><VenueForm draft={draft} setDraft={setDraft}/><div className="row"><Button block disabled={!draft.name.trim()||create.isPending} onClick={saveNew}>Создать</Button><Button block variant="secondary" onClick={()=>setCreating(false)}>Отмена</Button></div></Sheet>
    {venues.isLoading?<Loading/>:rows.length===0?<EmptyState title={t("bo2.dir.noPlaces")}/>:<div className="venues-v2__table-wrap"><div className="venues-v2__table" role="table"><div className="venues-v2__row venues-v2__row--head" role="row"><span role="columnheader">{t("bo2.dir.name")}</span><span role="columnheader">{t("bo2.dir.address")}</span><span role="columnheader">{t("bo2.dir.type")}</span><span role="columnheader">{t("bo2.dir.stage")}</span><span role="columnheader">{t("bo2.dir.projects")}</span></div>{rows.map(venue=><div className="venues-v2__row" role="row" key={venue.id} onClick={()=>setSelectedId(venue.id)}><span role="cell"><strong>{venue.name}</strong></span><span role="cell">{venue.address||"—"}</span><span role="cell">{venue.isVenue&&venue.notes?.toLowerCase().includes("инстал")?t("bo2.dir.placeAndInstallation"):venue.isVenue&&venue.isWarehouse?t("bo2.dir.placeAndWarehouse"):venue.isWarehouse?t("bo2.dir.warehouse"):t("bo2.dir.place")}</span><span role="cell">{venue.widthM&&venue.depthM?`${venue.widthM} × ${venue.depthM} ${t("bo2.dir.metres")}`:"—"}</span><span role="cell">{can("projects.view")&&projects.isSuccess?(projectCounts.get(venue.id)||"—"):"—"}</span></div>)}</div></div>}
    </>}
    {selected&&<><button className="detail-back" onClick={()=>setSelectedId("")}>‹ {t("bo2.venues")}</button><VenueCard venue={selected} canEdit={can("venues.manage")} canArchive={can("venues.archive","venues.manage")} canDelete={can("venues.delete")} onSave={input=>update.mutate({id:selected.id,input})} onArchive={()=>archive.mutate({id:selected.id,archived:!selected.archivedAt})} onDelete={()=>confirm(`Удалить «${selected.name}» окончательно?`)&&remove.mutate(selected.id)}/>{selected.isVenue && can("venues.view","venues.manage") && <VenuePlans key={selected.id} venue={selected} edit={can("venues.manage")}/>}</>}
  </div>;
}

function VenueCard({ venue, canEdit, canArchive, canDelete, onSave, onArchive, onDelete }: { venue: Venues.VenueDTO; canEdit: boolean; canArchive: boolean; canDelete: boolean; onSave: (input: Venues.UpdateVenueInput) => void; onArchive: () => void; onDelete: () => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft>(venue);
  useEffect(() => setDraft(venue), [venue]);
  return <Card><div className="row row--between"><div><div className="row"><p className="card__title">{venue.name}</p>{venue.archivedAt && <Chip label="архив" tone="neutral" />}</div><p className="card__subtitle">{venue.address || "Адрес не указан"}</p><p className="card__subtitle">{[venue.contacts, venue.workingHours].filter(Boolean).join(" · ") || "Контакты не указаны"}</p></div><div className="row">{canEdit && <Button variant="secondary" onClick={() => setEditing(v => !v)}>{editing ? "Закрыть" : "Редактировать"}</Button>}{canArchive && <Button variant="secondary" onClick={onArchive}>{venue.archivedAt ? "Восстановить" : "В архив"}</Button>}{venue.archivedAt && canDelete && <Button variant="danger" onClick={onDelete}>Удалить</Button>}</div></div>{editing && <div className="stack" style={{ marginTop: 12 }}><VenueForm draft={draft} setDraft={setDraft} /><Button disabled={!draft.name.trim()} onClick={() => { onSave(draft); setEditing(false); }}>Сохранить</Button></div>}</Card>;
}

function VenueForm({ draft, setDraft }: { draft: Draft; setDraft: (value: Draft) => void }) {
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft({ ...draft, [key]: value });
  return <div className="stack"><Field label="Название"><Input value={draft.name} onChange={e => set("name", e.target.value)} /></Field><Field label="Адрес"><AddressInput value={draft.address ?? ""} onChange={v => set("address", v || null)} /></Field><div className="row"><Field label="Контакты"><Input value={draft.contacts ?? ""} onChange={e => set("contacts", e.target.value || null)} /></Field><Field label="Время работы"><Input value={draft.workingHours ?? ""} onChange={e => set("workingHours", e.target.value || null)} /></Field></div><div className="row"><Field label="Ширина сцены, м"><Input type="number" value={draft.widthM ?? ""} onChange={e => set("widthM", e.target.value ? Number(e.target.value) : null)} /></Field><Field label="Глубина сцены, м"><Input type="number" value={draft.depthM ?? ""} onChange={e => set("depthM", e.target.value ? Number(e.target.value) : null)} /></Field></div><Field label="Заметки"><Input value={draft.notes ?? ""} onChange={e => set("notes", e.target.value || null)} /></Field><div className="stack"><label className="row row--between">Площадка <input className="toggle-switch" type="checkbox" checked={draft.isVenue ?? true} onChange={e => set("isVenue", e.target.checked)} /></label><label className="row row--between">Склад <input className="toggle-switch" type="checkbox" checked={draft.isWarehouse ?? false} onChange={e => set("isWarehouse", e.target.checked)} /></label></div></div>;
}
