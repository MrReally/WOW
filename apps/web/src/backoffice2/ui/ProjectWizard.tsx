import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { Finance, Projects } from "@sever/contracts";
import { ConfiguredDateTimeInput } from "../../app/ConfiguredDateTimeInput.tsx";
import { useSession } from "../../app/session.ts";
import { AddressInput } from "../../features/places/AddressInput.tsx";
import { useCreateVenue, useVenues } from "../../features/plans/hooks.ts";
import { RoleEngagementPicker } from "../../features/projects/components/RoleEngagementPicker.tsx";
import { useAddContractorItem, useClients, useContractors, useCreateClient, useCreateContractor, useCreateProject, useCreateProjectRole, useCreateReservation, useEquipmentModels } from "../../features/projects/hooks.ts";
import { useDressCodeOptions } from "../../features/settings/hooks.ts";
import { api } from "../../lib/api.ts";
import { isoFromLocal } from "../../lib/datetime.ts";
import { eur } from "../../lib/labels.ts";
import { emptyDraft, extraEstimateLines, stepIssue, validRange, WIZARD_LABELS, WIZARD_STEPS, wizardTotals, type WizardDraft } from "../hooks/wizard.ts";
import { Button } from "./index.tsx";
import { useEscape } from "./useEscape.ts";
import "./project-wizard.css";

/** Eight-step project wizard. Nothing is written until "Создать проект"; steps live in local state. */
export function ProjectWizard({ onClose }: { onClose: () => void }) {
  useEscape(onClose);
  const { can } = useSession();
  const navigate = useNavigate();
  const clients = useClients();
  const venues = useVenues();
  const models = useEquipmentModels();
  const contractors = useContractors();
  const dressCodes = useDressCodeOptions();
  const createClient = useCreateClient();
  const createVenue = useCreateVenue();
  const createProject = useCreateProject();
  const createReservation = useCreateReservation();
  const createRole = useCreateProjectRole();
  const createContractor = useCreateContractor();
  const addContractorItem = useAddContractorItem();
  const [draft, setDraft] = useState<WizardDraft>(emptyDraft);
  const [index, setIndex] = useState(0);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<Projects.ProjectDTO | null>(null);
  const [incomplete, setIncomplete] = useState(false);
  const inFlight = useRef(false);
  const step = WIZARD_STEPS[index]!;
  const issue = stepIssue(step, draft);
  const totals = useMemo(() => wizardTotals(draft), [draft]);
  const set = (patch: Partial<WizardDraft>) => setDraft(current => ({ ...current, ...patch }));
  const patchList = <K extends "reservations" | "crew" | "contractors" | "extras">(key: K, position: number, patch: Partial<WizardDraft[K][number]>) => setDraft(current => ({ ...current, [key]: current[key].map((row, at) => at === position ? { ...row, ...patch } : row) }));
  const addRow = <K extends "crew" | "contractors" | "extras">(key: K, row: WizardDraft[K][number]) => setDraft(current => ({ ...current, [key]: [...current[key], row] }));
  const dropRow = (key: "reservations" | "crew" | "contractors" | "extras", position: number) => setDraft(current => ({ ...current, [key]: current[key].filter((_, at) => at !== position) }));
  const modelList = models.data ?? [];
  const found = search.trim() ? modelList.filter(model => model.name.toLowerCase().includes(search.trim().toLowerCase())).slice(0, 8) : [];
  const clientLabel = clients.data?.find(client => client.id === draft.clientId)?.name ?? draft.clientName;
  const venueLabel = venues.data?.find(venue => venue.id === draft.venueId)?.name ?? draft.venueName;

  const submit = async () => {
    if (inFlight.current || created) return;
    inFlight.current = true; setBusy(true); setError(""); setIncomplete(false);
    let project: Projects.ProjectDTO | null = null;
    try {
      let clientId = draft.clientId;
      if (!clientId) clientId = (await createClient.mutateAsync({ name: draft.clientName.trim() })).id;
      let venueId = draft.venueId || null;
      if (!venueId && draft.venueName.trim()) venueId = (await createVenue.mutateAsync({ name: draft.venueName.trim(), address: draft.venueAddress.trim() || null, isVenue: true, googlePlaceId: draft.venueGeo?.placeId ?? null, latitude: draft.venueGeo?.latitude ?? null, longitude: draft.venueGeo?.longitude ?? null, addressVerified: !!draft.venueGeo })).id;
      project = await createProject.mutateAsync({
        name: draft.name.trim(), clientId, venueId, dressCodeOptionId: draft.dressCodeOptionId || null, dressCodeLabel: dressCodes.data?.find(item => item.id === draft.dressCodeOptionId)?.label ?? null,
        dressCodeUniform: draft.dressCodeUniform, serviceMode: draft.serviceMode, ...(can("projects.note.view") ? { note: draft.note.trim() || null } : {}),
        ...(validRange(draft.starts, draft.ends) ? { startsAt: isoFromLocal(draft.starts), endsAt: isoFromLocal(draft.ends) } : {}),
      });
      try {
        let newContractorId = "";
        if (draft.newContractorName.trim()) newContractorId = (await createContractor.mutateAsync({ name: draft.newContractorName.trim(), contacts: draft.newContractorContacts.trim() || null })).id;
        for (const row of draft.reservations) if (row.modelId && Number(row.qty) > 0) await createReservation.mutateAsync({ projectId: project.id, modelId: row.modelId, qty: Number(row.qty), isReserve: draft.reservationsAreReserve });
        for (const role of draft.crew) if (role.title.trim()) await createRole.mutateAsync({ projectId: project.id, input: { title: role.title.trim(), comment: role.comment.trim() || null, requiredCount: Number(role.count) || 1, rateEUR: role.rate ? Number(role.rate) || 0 : null, startsAt: role.startsAt, endsAt: role.endsAt } });
        for (const item of draft.contractors) {
          const contractorId = item.contractorId === "__new__" || (!item.contractorId && newContractorId) ? newContractorId : item.contractorId;
          if (contractorId && item.name.trim()) await addContractorItem.mutateAsync({ projectId: project.id, contractorId, kind: item.kind, name: item.name.trim(), qty: Number(item.qty) || 1, priceEUR: Number(item.price) || 0, costEUR: Number(item.cost) || 0 });
        }
        const derived = await api.get<Finance.ProjectInvoiceDTO>(`/api/projects/${project.id}/invoice`);
        const lines: Finance.SaveProjectEstimateLineInput[] = derived.rentalLines.map(line => ({ source: line.section === "Crew" ? "labor" as const : "equipment" as const, sourceRefId: line.refId, section: line.section, name: line.label, qty: line.qty, priceEUR: line.amountEUR, costEUR: line.costEUR, comment: line.detail }));
        lines.push(...extraEstimateLines(draft.extras));
        if (lines.length > 0) await api.put(`/api/projects/${project.id}/estimate-lines`, { lines });
      } catch { setIncomplete(true); }
      setCreated(project);
    } catch (reason) { if (!project) setError(reason instanceof Error ? reason.message : "Не удалось создать проект"); } finally { inFlight.current = false; setBusy(false); }
  };
  const open = () => { if (created) { onClose(); navigate(`/backoffice-v2/projects/${created.id}`); } };

  return <div className="bo2-wizard-scrim" role="dialog" aria-modal="true" aria-label="Мастер проекта">
    <div className="bo2-wizard">
      <nav className="bo2-wizard-steps" aria-label="Шаги"><h2>Новый проект</h2>{WIZARD_STEPS.map((id, position) => <button type="button" key={id} aria-current={position === index ? "step" : undefined} disabled={!!created || busy || position > index && WIZARD_STEPS.slice(0, position).some(before => stepIssue(before, draft))} onClick={() => setIndex(position)}><span>{position + 1}</span>{WIZARD_LABELS[id]}</button>)}</nav>
      <section className="bo2-wizard-body">
        <header><h3>{index + 1}. {WIZARD_LABELS[step]}</h3><button type="button" aria-label="Закрыть" onClick={onClose}>×</button></header>
        <div className="bo2-wizard-content">
          {created ? <div className="bo2-wizard-done"><strong>Проект «{created.name}» создан</strong>{incomplete && <p role="alert">Часть настроек не записалась — проверьте брони, роли и смету в карточке.</p>}<Button variant="primary" onClick={open}>Открыть проект</Button></div> : <>
            {step === "client" && <>
              <label>Название проекта<input autoFocus value={draft.name} onChange={event => set({ name: event.target.value })} placeholder="Villa Viko · 12/06" /></label>
              <label>Клиент<select value={draft.clientId} onChange={event => set({ clientId: event.target.value })}><option value="">Новый клиент</option>{(clients.data ?? []).map(client => <option key={client.id} value={client.id}>{client.name}</option>)}</select></label>
              {!draft.clientId && <><label>Название клиента<input value={draft.clientName} onChange={event => set({ clientName: event.target.value })} /></label><p className="bo2-wizard-hint">Нет в справочнике — будет создан вместе с проектом</p></>}
            </>}
            {step === "venue" && <>
              <label>Площадка<select value={draft.venueId} onChange={event => set({ venueId: event.target.value })}><option value="">Новая / без площадки</option>{(venues.data ?? []).filter(venue => venue.isVenue).map(venue => <option key={venue.id} value={venue.id}>{venue.name}</option>)}</select></label>
              {!draft.venueId && <><label>Название площадки<input value={draft.venueName} onChange={event => set({ venueName: event.target.value })} /></label><label>Адрес<AddressInput value={draft.venueAddress} onChange={value => set({ venueAddress: value, venueGeo: null })} onResolved={address => set({ venueGeo: { placeId: address.placeId, latitude: address.latitude, longitude: address.longitude } })} placeholder="Адрес — можно вставить или найти" /></label></>}
              <label>Дресс-код<select value={draft.dressCodeOptionId} onChange={event => set({ dressCodeOptionId: event.target.value })}><option value="">— не выбран —</option>{(dressCodes.data ?? []).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
              <label className="bo2-wizard-check"><input type="checkbox" checked={draft.dressCodeUniform} onChange={event => set({ dressCodeUniform: event.target.checked })} />В форме SEVER</label>
              <label>Формат работы<select value={draft.serviceMode} onChange={event => set({ serviceMode: event.target.value as Projects.ProjectServiceMode })}><option value="full_service">Полный сервис</option><option value="dry_rental_pickup">Сухая аренда — самовывоз</option><option value="dry_rental_delivery">Сухая аренда — с доставкой</option></select></label>
              {can("projects.note.view") && <label>Заметка<textarea value={draft.note} onChange={event => set({ note: event.target.value })} /></label>}
            </>}
            {step === "time" && <>
              <label>Начало<ConfiguredDateTimeInput value={draft.starts} onChange={value => set({ starts: value })} /></label>
              <label>Конец<ConfiguredDateTimeInput value={draft.ends} onChange={value => set({ ends: value })} /></label>
              {!draft.starts && !draft.ends && <p className="bo2-wizard-hint">Можно пропустить и добавить даты позже.</p>}
            </>}
            {step === "reservations" && <>
              <label>Найти модель<input value={search} onChange={event => setSearch(event.target.value)} placeholder="Название модели" /></label>
              {found.length > 0 && <ul className="bo2-wizard-found">{found.map(model => <li key={model.id}><button type="button" onClick={() => { set({ reservations: [...draft.reservations.filter(row => row.modelId !== model.id), { modelId: model.id, qty: "1" }] }); setSearch(""); }}>{model.name}</button></li>)}</ul>}
              {draft.reservations.map((row, position) => <div className="bo2-wizard-row" key={row.modelId}><span>{modelList.find(model => model.id === row.modelId)?.name ?? "Модель"}</span><input type="number" min={1} aria-label="Количество" value={row.qty} onChange={event => patchList("reservations", position, { qty: event.target.value })} /><Button variant="ghost" onClick={() => dropRow("reservations", position)}>Убрать</Button></div>)}
              <label className="bo2-wizard-check"><input type="checkbox" checked={draft.reservationsAreReserve} onChange={event => set({ reservationsAreReserve: event.target.checked })} />Все брони — в резерв, не в счёт</label>
            </>}
            {step === "crew" && <>
              {draft.crew.map((role, position) => <div className="bo2-wizard-row" key={position}><input aria-label="Роль" placeholder="Шеф монтажа" value={role.title} onChange={event => patchList("crew", position, { title: event.target.value })} /><input type="number" min={1} aria-label="Мест" value={role.count} onChange={event => patchList("crew", position, { count: event.target.value })} /><input type="number" min={0} aria-label="Ставка, €" placeholder="€" value={role.rate} onChange={event => patchList("crew", position, { rate: event.target.value })} /><RoleEngagementPicker startsAt={role.startsAt} endsAt={role.endsAt} fallbackStartsAt={validRange(draft.starts, draft.ends) ? isoFromLocal(draft.starts) : null} fallbackEndsAt={validRange(draft.starts, draft.ends) ? isoFromLocal(draft.ends) : null} onSave={(from, to) => patchList("crew", position, { startsAt: from, endsAt: to })} /><Button variant="ghost" onClick={() => dropRow("crew", position)}>Убрать</Button></div>)}
              <Button onClick={() => addRow("crew", { title: "", comment: "", count: "1", rate: "", startsAt: null, endsAt: null })}>+ Роль</Button>
            </>}
            {step === "contractors" && <>
              <label>Новый подрядчик<input value={draft.newContractorName} onChange={event => set({ newContractorName: event.target.value })} placeholder="Название (если нет в справочнике)" /></label>
              {draft.contractors.map((item, position) => <div className="bo2-wizard-row" key={position}>
                <select aria-label="Подрядчик" value={item.contractorId} onChange={event => patchList("contractors", position, { contractorId: event.target.value })}><option value="">Подрядчик</option>{draft.newContractorName.trim() && <option value="__new__">Новый: {draft.newContractorName.trim()}</option>}{(contractors.data ?? []).map(contractor => <option key={contractor.id} value={contractor.id}>{contractor.name}</option>)}</select>
                <select aria-label="Тип" value={item.kind} onChange={event => patchList("contractors", position, { kind: event.target.value as Projects.ContractorItemKind })}><option value="equipment">Оборудование</option><option value="delivery">Доставка</option><option value="setup">Монтаж</option></select>
                <input aria-label="Позиция" placeholder="Позиция" value={item.name} onChange={event => patchList("contractors", position, { name: event.target.value })} />
                <input type="number" min={1} aria-label="Кол-во" value={item.qty} onChange={event => patchList("contractors", position, { qty: event.target.value })} />
                <input type="number" min={0} aria-label="Цена клиенту, €" placeholder="Цена" value={item.price} onChange={event => patchList("contractors", position, { price: event.target.value })} />
                <input type="number" min={0} aria-label="Себестоимость, €" placeholder="Себест." value={item.cost} onChange={event => patchList("contractors", position, { cost: event.target.value })} />
                <Button variant="ghost" onClick={() => dropRow("contractors", position)}>Убрать</Button></div>)}
              <Button onClick={() => addRow("contractors", { contractorId: "", kind: "equipment", name: "", qty: "1", price: "", cost: "" })}>+ Позиция</Button>
            </>}
            {step === "finance" && <>
              <p className="bo2-wizard-hint">Дополнительные строки сметы. Суммы без ПДВ.</p>
              {draft.extras.map((line, position) => <div className="bo2-wizard-row" key={position}><input aria-label="Строка" placeholder="Название" value={line.name} onChange={event => patchList("extras", position, { name: event.target.value })} /><input type="number" min={0} aria-label="Клиенту, €" placeholder="Клиенту" value={line.client} onChange={event => patchList("extras", position, { client: event.target.value })} /><input type="number" min={0} aria-label="Себестоимость строки, €" placeholder="Себест." value={line.cost} onChange={event => patchList("extras", position, { cost: event.target.value })} /><Button variant="ghost" onClick={() => dropRow("extras", position)}>Убрать</Button></div>)}
              <Button onClick={() => addRow("extras", { name: "", client: "", cost: "" })}>+ Строка</Button>
            </>}
            {step === "review" && <dl className="bo2-wizard-review">
              <dt>Проект</dt><dd>{draft.name || "—"}</dd><dt>Клиент</dt><dd>{clientLabel || "—"}</dd><dt>Площадка</dt><dd>{venueLabel || "—"}</dd>
              <dt>Даты</dt><dd>{validRange(draft.starts, draft.ends) ? `${draft.starts.replace("T", " ")} — ${draft.ends.replace("T", " ")}` : "не указаны"}</dd>
              <dt>Брони</dt><dd>{draft.reservations.length ? draft.reservations.map(row => `${modelList.find(model => model.id === row.modelId)?.name ?? "Модель"} × ${row.qty}`).join(", ") : "—"}</dd>
              <dt>Роли</dt><dd>{draft.crew.filter(role => role.title.trim()).map(role => `${role.title} × ${role.count}`).join(", ") || "—"}</dd>
              <dt>Подрядчики</dt><dd>{draft.contractors.filter(item => item.name.trim()).map(item => item.name).join(", ") || "—"}</dd>
              <dt>Предварительно клиенту</dt><dd>{eur(totals.client)} <small>без ПДВ</small></dd><dt>Себестоимость</dt><dd>{eur(totals.cost)}</dd><dt>Маржа</dt><dd>{eur(totals.margin)}</dd>
            </dl>}
            {error && <p role="alert" className="bo2-wizard-error">{error}</p>}
            {issue && <p className="bo2-wizard-error">{issue}</p>}
          </>}
        </div>
        {!created && <footer><span>Шаги хранятся локально до финального подтверждения</span><Button disabled={index === 0 || busy} onClick={() => setIndex(index - 1)}>Назад</Button>{step === "review" ? <Button variant="primary" disabled={busy || WIZARD_STEPS.some(id => stepIssue(id, draft))} onClick={() => void submit()}>Создать проект</Button> : <Button variant="primary" disabled={!!issue} onClick={() => setIndex(index + 1)}>Далее</Button>}</footer>}
      </section>
    </div>
  </div>;
}
