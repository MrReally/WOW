import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import type { Finance, Projects } from "@sever/contracts";
import { Button, Card, Chip, Field, Input, Select, Sheet, Textarea } from "../../../ui-kit/index.ts";
import { eur } from "../../../lib/labels.ts";
import { api } from "../../../lib/api.ts";
import {
  useAddContractorItem,
  useClients,
  useContractors,
  useContractorCatalog,
  useCreateContractor,
  useCreateClient,
  useCreateProject,
  useCreateProjectRole,
  useCreateReservation,
  useEquipmentModelAvailability,
  useEquipmentModels,
  useEquipmentStorageZones,
  useEquipmentTypes,
  useAllUnits,
} from "../hooks.ts";
import { useCreateVenue, useVenues } from "../../plans/hooks.ts";
import { AddressInput } from "../../places/AddressInput.tsx";
import { RoleEngagementPicker } from "./RoleEngagementPicker.tsx";
import { useDressCodeOptions } from "../../settings/hooks.ts";
import { useSession } from "../../../app/session.ts";
import { ConfiguredDateTimeInput } from "../../../app/ConfiguredDateTimeInput.tsx";
import { isoFromLocal } from "../../../lib/datetime.ts";
import { ProjectNoteField } from "./ProjectNoteField.tsx";
import { equipmentModelMatches } from "../../../lib/search.ts";

type StepId = "name" | "client" | "venue" | "time" | "reservations" | "crew" | "contractors" | "finance" | "finish";

interface Props {
  open: boolean;
  onClose: () => void;
  detailsBase?: string;
}

interface ReservationDraft {
  modelId: string;
  qty: string;
}

interface CrewDraft {
  title: string;
  comment: string;
  count: string;
  rate: string;
  startsAt: string | null;
  endsAt: string | null;
}

interface ContractorDraft {
  contractorId: string;
  kind: Projects.ContractorItemKind;
  name: string;
  qty: string;
  price: string;
  cost: string;
}

interface FinanceDraft {
  name: string;
  client: string;
  cost: string;
}

const steps: { id: StepId; label: string; skip?: boolean }[] = [
  { id: "name", label: "Название" },
  { id: "client", label: "Клиент" },
  { id: "venue", label: "Площадка", skip: true },
  { id: "time", label: "Время", skip: true },
  { id: "reservations", label: "Брони", skip: true },
  { id: "crew", label: "Команда", skip: true },
  { id: "contractors", label: "Подряд", skip: true },
  { id: "finance", label: "Финансы", skip: true },
  { id: "finish", label: "Готово" },
];

export function ProjectWizardSheet({ open, onClose, detailsBase = "/projects" }: Props) {
  const { can } = useSession();
  const canViewNote = can("projects.note.view");
  const navigate = useNavigate();
  const clients = useClients();
  const venues = useVenues();
  const models = useEquipmentModels();
  const equipmentTypes = useEquipmentTypes();
  const equipmentUnits = useAllUnits();
  const equipmentZones = useEquipmentStorageZones();
  const contractors = useContractors();
  const contractorCatalog = useContractorCatalog();
  const createClient = useCreateClient();
  const createVenue = useCreateVenue();
  const createProject = useCreateProject();
  const createReservation = useCreateReservation();
  const createRole = useCreateProjectRole();
  const addContractorItem = useAddContractorItem();
  const createContractor = useCreateContractor();
  const dressCodes = useDressCodeOptions();

  const [stepIndex, setStepIndex] = useState(0);
  const [project, setProject] = useState<Projects.ProjectDTO | null>(null);
  const [projectName, setProjectName] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientName, setClientName] = useState("");
  const [venueId, setVenueId] = useState("");
  const [venueName, setVenueName] = useState("");
  const [venueAddress, setVenueAddress] = useState("");
  const [venueGeo, setVenueGeo] = useState<{ placeId: string; latitude: number; longitude: number } | null>(null);
  const [dressCodeOptionId, setDressCodeOptionId] = useState("");
  const [dressCodeUniform, setDressCodeUniform] = useState(false);
  const [serviceMode, setServiceMode] = useState<Projects.ProjectServiceMode>("full_service");
  const [starts, setStarts] = useState("");
  const [ends, setEnds] = useState("");
  const [reservationDrafts, setReservationDrafts] = useState<ReservationDraft[]>([]);
  const [reservationSearch, setReservationSearch] = useState("");
  const [reservationsAreReserve, setReservationsAreReserve] = useState(false);
  const [crewDrafts, setCrewDrafts] = useState<CrewDraft[]>([{ title: "", comment: "", count: "1", rate: "", startsAt: null, endsAt: null }]);
  const [contractorDrafts, setContractorDrafts] = useState<ContractorDraft[]>([{ contractorId: "", kind: "equipment", name: "", qty: "1", price: "", cost: "" }]);
  const [newContractorName, setNewContractorName] = useState("");
  const [newContractorContacts, setNewContractorContacts] = useState("");
  const [wizardCatalogFor, setWizardCatalogFor] = useState<string | null>(null);
  const [wizardCatalogQuery, setWizardCatalogQuery] = useState("");
  const [wizardCatalogQty, setWizardCatalogQty] = useState<Record<string, string>>({});
  const [financeDrafts, setFinanceDrafts] = useState<FinanceDraft[]>([{ name: "", client: "", cost: "" }]);
  const [projectNote, setProjectNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [setupIncomplete, setSetupIncomplete] = useState(false);
  const creationInFlight = useRef(false);

  const step = steps[stepIndex]!;
  const validRange = !!starts && ends > starts;
  const availabilityStartsAt = validRange ? isoFromLocal(starts) : "";
  const availabilityEndsAt = validRange ? isoFromLocal(ends) : "";
  const modelAvailability = useEquipmentModelAvailability(models.data ?? [], availabilityStartsAt, availabilityEndsAt);
  const visibleReservationModels = useMemo(() => {
    const query = reservationSearch.trim().toLocaleLowerCase("ru-RU");
    if (!query) return models.data ?? [];
    const data = { models: models.data ?? [], types: equipmentTypes.data ?? [], units: equipmentUnits.data ?? [], zones: equipmentZones.data ?? [] };
    return (models.data ?? []).filter((model) => equipmentModelMatches(model, query, data));
  }, [equipmentTypes.data, equipmentUnits.data, equipmentZones.data, models.data, reservationSearch]);
  const selectedClientName = clients.data?.find((c) => c.id === clientId)?.name ?? clientName;
  const totals = useMemo(() => {
    const extrasClient = financeDrafts.reduce((sum, line) => sum + (Number(line.client) || 0), 0);
    const extrasCost = financeDrafts.reduce((sum, line) => sum + (Number(line.cost) || 0), 0);
    const crewCost = crewDrafts.reduce((sum, role) => sum + (Number(role.count) || 0) * (Number(role.rate) || 0), 0);
    const contractorClient = contractorDrafts.reduce((sum, item) => sum + (Number(item.qty) || 1) * (Number(item.price) || 0), 0);
    const contractorCost = contractorDrafts.reduce((sum, item) => sum + (Number(item.qty) || 1) * (Number(item.cost) || 0), 0);
    return { extrasClient, extrasCost, crewCost, contractorClient, contractorCost };
  }, [contractorDrafts, crewDrafts, financeDrafts]);

  const close = () => {
    onClose();
    setTimeout(() => {
      setStepIndex(0);
      setProject(null);
      setProjectName("");
      setClientId("");
      setClientName("");
      setVenueId("");
      setVenueName("");
      setVenueAddress("");
      setVenueGeo(null);
      setDressCodeOptionId("");
      setDressCodeUniform(false);
      setServiceMode("full_service");
      setStarts("");
      setEnds("");
      setReservationDrafts([]);
      setReservationSearch("");
      setReservationsAreReserve(false);
      setCrewDrafts([{ title: "", comment: "", count: "1", rate: "", startsAt: null, endsAt: null }]);
      setContractorDrafts([{ contractorId: "", kind: "equipment", name: "", qty: "1", price: "", cost: "" }]);
      setNewContractorName("");
      setNewContractorContacts("");
      setFinanceDrafts([{ name: "", client: "", cost: "" }]);
      setProjectNote("");
      setSetupIncomplete(false);
      creationInFlight.current = false;
    }, 150);
  };

  const createEverything = async () => {
    if (project || busy || creationInFlight.current) return;
    creationInFlight.current = true;
    setBusy(true);
    setSetupIncomplete(false);
    let created: Projects.ProjectDTO | null = null;
    try {
      let cid = clientId;
      if (!cid && clientName.trim()) {
        const client = await createClient.mutateAsync({ name: clientName.trim() });
        cid = client.id;
        setClientId(cid);
      }
      if (!cid) return;
      let vid = venueId || null;
      if (!vid && venueName.trim()) {
        const venue = await createVenue.mutateAsync({ name: venueName.trim(), address: venueAddress.trim() || null, isVenue: true, googlePlaceId: venueGeo?.placeId ?? null, latitude: venueGeo?.latitude ?? null, longitude: venueGeo?.longitude ?? null, addressVerified: !!venueGeo });
        vid = venue.id;
        setVenueId(venue.id);
      }
      created = await createProject.mutateAsync({
        name: projectName.trim(),
        clientId: cid,
        venueId: vid,
        dressCodeOptionId: dressCodeOptionId || null,
        dressCodeLabel: dressCodes.data?.find(x => x.id === dressCodeOptionId)?.label ?? null,
        dressCodeUniform,
        serviceMode,
        ...(canViewNote ? { note: projectNote.trim() || null } : {}),
        ...(validRange ? { startsAt: isoFromLocal(starts), endsAt: isoFromLocal(ends) } : {}),
      });
      // The project itself is already durable at this point. Switch to the
      // success screen immediately so a later optional setup failure cannot
      // leave the user with another active "Create project" button.
      setProject(created);
      let createdContractorId = "";
      if (newContractorName.trim()) {
        const contractor = await createContractor.mutateAsync({ name: newContractorName.trim(), contacts: newContractorContacts.trim() || null });
        createdContractorId = contractor.id;
      }
      for (const draft of reservationDrafts) {
        if (!draft.modelId || Number(draft.qty) <= 0) continue;
        await createReservation.mutateAsync({ projectId: created.id, modelId: draft.modelId, qty: Number(draft.qty), isReserve: reservationsAreReserve });
      }
      for (const draft of crewDrafts) {
        if (!draft.title.trim()) continue;
        await createRole.mutateAsync({ projectId: created.id, input: {
          title: draft.title.trim(),
          comment: draft.comment.trim() || null,
          requiredCount: Number(draft.count) || 1,
          rateEUR: draft.rate ? Number(draft.rate) || 0 : null,
          startsAt: draft.startsAt,
          endsAt: draft.endsAt,
        } });
      }
      for (const draft of contractorDrafts) {
        const contractorId = draft.contractorId === "__new__" || (!draft.contractorId && createdContractorId) ? createdContractorId : draft.contractorId;
        if (!contractorId || !draft.name.trim()) continue;
        await addContractorItem.mutateAsync({ projectId: created.id, contractorId, kind: draft.kind, name: draft.name.trim(), qty: Number(draft.qty) || 1, priceEUR: Number(draft.price) || 0, costEUR: Number(draft.cost) || 0 });
      }
      const derived = await api.get<Finance.ProjectInvoiceDTO>(`/api/projects/${created.id}/invoice`);
      const lines: Finance.SaveProjectEstimateLineInput[] = [...derived.rentalLines, ...derived.laborLines].map((line) => ({
        source: line.section === "Crew" ? "labor" : "equipment",
        sourceRefId: line.refId,
        section: line.section,
        name: line.label,
        qty: line.qty,
        priceEUR: line.amountEUR,
        costEUR: line.costEUR,
        comment: line.detail,
      }));
      lines.push(...financeDrafts.filter((line) => line.name.trim() && ((Number(line.client) || 0) !== 0 || (Number(line.cost) || 0) !== 0)).map((line) => ({ source: "manual" as const, section: "Прочее", name: line.name.trim(), qty: 1, priceEUR: Number(line.client) || 0, costEUR: Number(line.cost) || 0, comment: "" })));
      if (lines.length > 0) await api.put(`/api/projects/${created.id}/estimate-lines`, { lines });
    } catch {
      if (created) setSetupIncomplete(true);
    } finally {
      setBusy(false);
      creationInFlight.current = false;
    }
  };

  const next = () => {
    setStepIndex((i) => Math.min(i + 1, steps.length - 1));
  };
  const skip = () => setStepIndex((i) => Math.min(i + 1, steps.length - 1));

  const canContinue =
    step.id === "name" ? !!projectName.trim() :
    step.id === "client" ? !!clientId || !!clientName.trim() :
    step.id === "time" ? validRange :
    true;

  return (
    <Sheet open={open} onClose={close} title="Мастер проекта">
      <div className="row row--between" style={{ marginBottom: 12 }}>
        <Chip label={`${stepIndex + 1}/${steps.length}`} tone="accent" />
        <span className="card__subtitle">{step.label}</span>
      </div>

      {step.id === "name" && (
        <WizardScreen title="Название мероприятия">
          <Input value={projectName} onChange={(e) => setProjectName(e.target.value)} placeholder="Villa Viko · 12/06" autoFocus />
        </WizardScreen>
      )}

      {step.id === "client" && (
        <WizardScreen title="Клиент">
          <Select value={clientId} onChange={(e) => setClientId(e.target.value)} options={[{ value: "", label: "Новый клиент" }, ...(clients.data ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
          {!clientId && <Input value={clientName} onChange={(e) => setClientName(e.target.value)} placeholder="Название клиента" />}
        </WizardScreen>
      )}

      {step.id === "venue" && (
        <WizardScreen title="Площадка">
          <Select value={venueId} onChange={(e) => setVenueId(e.target.value)} options={[{ value: "", label: "Новая / пропустить" }, ...(venues.data ?? []).filter((v) => v.isVenue).map((v) => ({ value: v.id, label: v.name }))]} />
          {!venueId && (
            <>
              <Input value={venueName} onChange={(e) => setVenueName(e.target.value)} placeholder="Название площадки" />
              <AddressInput value={venueAddress} onChange={(value) => { setVenueAddress(value); setVenueGeo(null); }} onResolved={(address) => setVenueGeo({ placeId: address.placeId, latitude: address.latitude, longitude: address.longitude })} placeholder="Адрес — можно вставить или найти" />
            </>
          )}
          <Field label="Дресс-код"><Select value={dressCodeOptionId} onChange={e => setDressCodeOptionId(e.target.value)} options={[{ value: "", label: "— не выбран —" }, ...(dressCodes.data ?? []).map(x => ({ value: x.id, label: x.label }))]} /></Field>
          <label className="row row--between">В форме SEVER <input className="toggle-switch" type="checkbox" checked={dressCodeUniform} onChange={e => setDressCodeUniform(e.target.checked)} /></label>
          <Field label="Формат аренды"><Select value={serviceMode} onChange={e => setServiceMode(e.target.value as Projects.ProjectServiceMode)} options={[
            { value: "full_service", label: "Полный сервис" },
            { value: "dry_rental_pickup", label: "Сухая аренда — самовывоз" },
            { value: "dry_rental_delivery", label: "Сухая аренда — с доставкой" },
          ]} /></Field>
        </WizardScreen>
      )}

      {step.id === "time" && (
        <WizardScreen title="Время мероприятия">
          <Field label="Начало"><ConfiguredDateTimeInput value={starts} onChange={setStarts} /></Field>
          <Field label="Конец"><ConfiguredDateTimeInput value={ends} onChange={setEnds} /></Field>
          {(starts || ends) && !validRange && <p className="card__subtitle" style={{ color: "var(--alert)" }}>Укажите обе даты; конец должен быть позже начала</p>}
          {!starts && !ends && <p className="card__subtitle">Можно пропустить и добавить дату позже.</p>}
        </WizardScreen>
      )}

      {step.id === "reservations" && (
        <WizardScreen title="Брони">
          <Input
            type="search"
            value={reservationSearch}
            onChange={(event) => setReservationSearch(event.target.value)}
            placeholder="Модель, производитель, тип, номер, зона, разъём"
            aria-label="Поиск оборудования для брони"
          />
          <div className="reservation-picker" aria-label="Выбор оборудования">
            {visibleReservationModels.map((model, index) => {
              const draft = reservationDrafts.find((item) => item.modelId === model.id);
              const quantity = Number(draft?.qty) || 0;
              const availability = modelAvailability.data?.[model.id];
              const maximum = Math.max(availability?.total ?? 0, quantity);
              const availabilityLabel = modelAvailability.isLoading
                ? "считаем наличие…"
                : availability
                  ? `сейчас ${availability.availableNow ?? "—"} · на период ${availability.plannedFree ?? availability.free} · до запроса ${availability.free} · после запроса ${Math.max(0, availability.free - quantity)} из ${availability.total}${availability.reason ? ` · ${availability.reason}` : ""}`
                  : "наличие не определено";
              return (
                <div
                  className={`reservation-picker__row${quantity > 0 ? " is-selected" : ""}`}
                  key={model.id}
                  style={{ "--reservation-row-index": index } as CSSProperties}
                >
                  <div className="reservation-picker__model">
                    <strong>{model.name}</strong>
                    <span>{availabilityLabel}</span>
                  </div>
                  <QuantityStepper
                    label={model.name}
                    value={quantity}
                    max={availability ? maximum : 999}
                    onChange={(nextQuantity) => setReservationQuantity(model.id, nextQuantity)}
                  />
                </div>
              );
            })}
            {!models.isLoading && !(models.data ?? []).length && (
              <p className="reservation-picker__empty">В каталоге пока нет моделей оборудования</p>
            )}
            {!models.isLoading && !!(models.data ?? []).length && !visibleReservationModels.length && (
              <p className="reservation-picker__empty">По вашему запросу ничего не найдено</p>
            )}
          </div>
          <label className="reservation-picker__reserve">
            <strong>В резерв · не добавлять в счёт</strong>
            <input
              className="toggle-switch"
              type="checkbox"
              checked={reservationsAreReserve}
              onChange={(event) => setReservationsAreReserve(event.target.checked)}
            />
          </label>
        </WizardScreen>
      )}

      {step.id === "crew" && (
        <WizardScreen title="Роли и ставки">
          {crewDrafts.map((draft, idx) => (
            <DraftCard key={idx}>
              <Input value={draft.title} onChange={(e) => patchCrew(idx, { title: e.target.value })} placeholder="Роль" />
              <Textarea value={draft.comment} maxLength={2000} onChange={(e) => patchCrew(idx, { comment: e.target.value })} placeholder="Комментарий к позиции — только в приложении и Telegram" />
              <div className="row">
                <Input type="number" value={draft.count} onChange={(e) => patchCrew(idx, { count: e.target.value })} placeholder="Кол-во" />
                <Input type="number" value={draft.rate} onChange={(e) => patchCrew(idx, { rate: e.target.value })} placeholder="€" />
                <RoleEngagementPicker
                  startsAt={draft.startsAt}
                  endsAt={draft.endsAt}
                  fallbackStartsAt={starts ? isoFromLocal(starts) : null}
                  fallbackEndsAt={ends ? isoFromLocal(ends) : null}
                  onSave={(startsAt, endsAt) => patchCrew(idx, { startsAt, endsAt })}
                />
              </div>
            </DraftCard>
          ))}
          <Button variant="secondary" onClick={() => setCrewDrafts((x) => [...x, { title: "", comment: "", count: "1", rate: "", startsAt: null, endsAt: null }])}>+</Button>
        </WizardScreen>
      )}

      {step.id === "contractors" && (
        <WizardScreen title="Подрядчики">
          <DraftCard>
            <Input value={newContractorName} onChange={(e) => setNewContractorName(e.target.value)} placeholder="+ Новый подрядчик" />
            <Input value={newContractorContacts} onChange={(e) => setNewContractorContacts(e.target.value)} placeholder="Контакты" />
          </DraftCard>
          {contractorDrafts.map((draft, idx) => (
            <DraftCard key={idx}>
              <Select value={draft.contractorId} onChange={(e) => patchContractor(idx, { contractorId: e.target.value })} options={[{ value: "", label: "Подрядчик" }, ...(newContractorName.trim() ? [{ value: "__new__", label: `Новый: ${newContractorName.trim()}` }] : []), ...(contractors.data ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
              <Select value={draft.kind} onChange={(e) => patchContractor(idx, { kind: e.target.value as Projects.ContractorItemKind })} options={[{ value: "equipment", label: "Оборудование" }, { value: "delivery", label: "Доставка" }, { value: "setup", label: "Монтаж" }]} />
              <Input value={draft.name} onChange={(e) => patchContractor(idx, { name: e.target.value })} placeholder="Позиция" />
              <div className="row">
                <Input type="number" value={draft.qty} onChange={(e) => patchContractor(idx, { qty: e.target.value })} placeholder="Кол-во" />
                <Input type="number" value={draft.price} onChange={(e) => patchContractor(idx, { price: e.target.value })} placeholder="Клиенту" />
                <Input type="number" value={draft.cost} onChange={(e) => patchContractor(idx, { cost: e.target.value })} placeholder="Себес" />
              </div>
              {draft.contractorId && draft.contractorId !== "__new__" && <Button variant="ghost" block onClick={() => { setWizardCatalogFor(draft.contractorId); setWizardCatalogQuery(""); }}>Из ассортимента</Button>}
            </DraftCard>
          ))}
          <Button variant="secondary" onClick={() => setContractorDrafts((x) => [...x, { contractorId: "", kind: "equipment", name: "", qty: "1", price: "", cost: "" }])}>+</Button>
          <Sheet open={!!wizardCatalogFor} onClose={() => setWizardCatalogFor(null)} title="Ассортимент подрядчика"><div className="stack" style={{ padding: "0 var(--space-4) var(--space-4)" }}><Input value={wizardCatalogQuery} onChange={(event) => setWizardCatalogQuery(event.target.value)} placeholder="Поиск по всем полям позиции" />{(contractorCatalog.data ?? []).filter(item => item.contractorId === wizardCatalogFor && JSON.stringify(item).toLowerCase().includes(wizardCatalogQuery.toLowerCase())).map(item => { const qty = Number(wizardCatalogQty[item.id]) || 0; return <div className="lrow" key={item.id}><span style={{ flex: 1 }}><strong>{item.name}</strong><small>{item.note ?? ""}</small></span><Button variant="ghost" onClick={() => setWizardCatalogQty(rows => ({ ...rows, [item.id]: String(Math.max(0, qty - 1)) }))}>−</Button><Input type="number" min="0" value={wizardCatalogQty[item.id] ?? ""} onChange={event => setWizardCatalogQty(rows => ({ ...rows, [item.id]: event.target.value }))} style={{ width: 64 }} /><Button variant="ghost" onClick={() => setWizardCatalogQty(rows => ({ ...rows, [item.id]: String(qty + 1) }))}>+</Button></div>})}<Button block onClick={() => { const additions = (contractorCatalog.data ?? []).filter(item => item.contractorId === wizardCatalogFor && (Number(wizardCatalogQty[item.id]) || 0) > 0).map(item => ({ contractorId: wizardCatalogFor!, kind: "equipment" as const, name: item.name, qty: String(Number(wizardCatalogQty[item.id])), price: String(item.defaultCostEUR ?? 0), cost: String(item.defaultCostEUR ?? 0) })); if (additions.length) setContractorDrafts(rows => [...rows.filter(row => row.contractorId || row.name || row.price || row.cost), ...additions]); setWizardCatalogFor(null); setWizardCatalogQty({}); }}>Добавить выбранное</Button></div></Sheet>
        </WizardScreen>
      )}

      {step.id === "finance" && (
        <WizardScreen title="Финансы">
          {financeDrafts.map((draft, idx) => (
            <DraftCard key={idx}>
              <Input value={draft.name} onChange={(e) => patchFinance(idx, { name: e.target.value })} placeholder="Питание, доставка, скидка..." />
              <div className="row">
                <Input type="number" value={draft.client} onChange={(e) => patchFinance(idx, { client: e.target.value })} placeholder="Клиенту" />
                <Input type="number" value={draft.cost} onChange={(e) => patchFinance(idx, { cost: e.target.value })} placeholder="Себес" />
              </div>
            </DraftCard>
          ))}
          <Button variant="secondary" onClick={() => setFinanceDrafts((x) => [...x, { name: "", client: "", cost: "" }])}>+</Button>
          <Card>
            <div className="row row--between"><span className="card__subtitle">План клиенту</span><span>{eur(totals.extrasClient + totals.contractorClient)}</span></div>
            <div className="row row--between"><span className="card__subtitle">План себес</span><span>{eur(totals.extrasCost + totals.contractorCost + totals.crewCost)}</span></div>
          </Card>
        </WizardScreen>
      )}

      {step.id === "finish" && (
        <WizardScreen title={project ? "Проект создан" : "Проверьте и создайте"}>
          <Card>
            <p className="card__title">{project?.name ?? projectName}</p>
            <p className="card__subtitle">{selectedClientName || "Клиент"} · можно открыть проект или сразу перейти к смете.</p>
          </Card>
          {project && setupIncomplete && <p className="card__subtitle" style={{ color: "var(--alert)" }}>Проект создан, но часть дополнительных данных не сохранилась. Откройте проект и проверьте его заполнение.</p>}
          {!project && canViewNote && <ProjectNoteField value={projectNote} onChange={setProjectNote} />}
        </WizardScreen>
      )}

      <div className="row" style={{ marginTop: 12 }}>
        {stepIndex > 0 && !project && <Button variant="ghost" onClick={() => setStepIndex((i) => Math.max(0, i - 1))}>Назад</Button>}
        {step.skip && step.id !== "finish" && <Button variant="ghost" onClick={skip}>Пропустить</Button>}
        {step.id === "finish" ? (
          project ? <>
            <Button block variant="secondary" disabled={!project} onClick={() => project && navigate(`${detailsBase}/${project.id}`)}>Открыть проект</Button>
            <Button block disabled={!project} onClick={() => project && navigate(`/projects/${project.id}/invoice`)}>Смета</Button>
          </> : <Button block disabled={busy} onClick={() => void createEverything()}>{busy ? "Создаём…" : "Создать проект"}</Button>
        ) : (
          <Button block disabled={!canContinue || busy} onClick={next}>Дальше</Button>
        )}
      </div>
    </Sheet>
  );

  function setReservationQuantity(modelId: string, quantity: number) {
    setReservationDrafts((list) => {
      if (quantity <= 0) return list.filter((item) => item.modelId !== modelId);
      const existing = list.some((item) => item.modelId === modelId);
      if (!existing) return [...list, { modelId, qty: String(quantity) }];
      return list.map((item) => item.modelId === modelId ? { ...item, qty: String(quantity) } : item);
    });
  }
  function patchCrew(index: number, patch: Partial<CrewDraft>) {
    setCrewDrafts((list) => list.map((item, i) => i === index ? { ...item, ...patch } : item));
  }
  function patchContractor(index: number, patch: Partial<ContractorDraft>) {
    setContractorDrafts((list) => list.map((item, i) => i === index ? { ...item, ...patch } : item));
  }
  function patchFinance(index: number, patch: Partial<FinanceDraft>) {
    setFinanceDrafts((list) => list.map((item, i) => i === index ? { ...item, ...patch } : item));
  }
}

function WizardScreen({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="stack" style={{ gap: 12 }}>
      <p className="card__title" style={{ fontSize: 24 }}>{title}</p>
      {children}
    </div>
  );
}

function DraftCard({ children }: { children: ReactNode }) {
  return <Card><div className="stack" style={{ gap: 8 }}>{children}</div></Card>;
}

function QuantityStepper({ label, value, max, onChange }: { label: string; value: number; max: number; onChange: (value: number) => void }) {
  return (
    <div className="quantity-stepper" aria-label={`Количество: ${label}`}>
      <button type="button" aria-label={`Уменьшить количество: ${label}`} disabled={value <= 0} onClick={() => onChange(Math.max(0, value - 1))}>−</button>
      <output key={value} aria-live="polite">{value}</output>
      <button type="button" aria-label={`Увеличить количество: ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>+</button>
    </div>
  );
}
