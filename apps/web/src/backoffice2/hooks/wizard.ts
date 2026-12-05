import type { Projects } from "@sever/contracts";

export const WIZARD_STEPS = ["client", "venue", "time", "reservations", "crew", "contractors", "finance", "review"] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];
export const WIZARD_LABELS: Record<WizardStep, string> = { client: "Клиент", venue: "Площадка", time: "Даты и время", reservations: "Брони", crew: "Роли и ставки", contractors: "Подрядчики", finance: "Финансы", review: "Проверка" };

export interface WizardDraft {
  name: string; clientId: string; clientName: string;
  venueId: string; venueName: string; venueAddress: string; venueGeo: { placeId: string; latitude: number; longitude: number } | null;
  dressCodeOptionId: string; dressCodeUniform: boolean; serviceMode: Projects.ProjectServiceMode; note: string;
  starts: string; ends: string;
  reservations: { modelId: string; qty: string }[]; reservationsAreReserve: boolean;
  crew: { title: string; comment: string; count: string; rate: string; startsAt: string | null; endsAt: string | null }[];
  newContractorName: string; newContractorContacts: string;
  contractors: { contractorId: string; kind: Projects.ContractorItemKind; name: string; qty: string; price: string; cost: string }[];
  extras: { name: string; client: string; cost: string }[];
}

export const emptyDraft = (): WizardDraft => ({
  name: "", clientId: "", clientName: "", venueId: "", venueName: "", venueAddress: "", venueGeo: null, dressCodeOptionId: "", dressCodeUniform: false, serviceMode: "full_service", note: "",
  starts: "", ends: "", reservations: [], reservationsAreReserve: false,
  crew: [{ title: "", comment: "", count: "1", rate: "", startsAt: null, endsAt: null }], newContractorName: "", newContractorContacts: "",
  contractors: [{ contractorId: "", kind: "equipment", name: "", qty: "1", price: "", cost: "" }], extras: [{ name: "", client: "", cost: "" }],
});

export const validRange = (starts: string, ends: string) => !!starts && !!ends && ends > starts;
const num = (value: string) => Number(value) || 0;

/** Why a step blocks "Далее"; null when it can be left. Only client and name are mandatory, the dates only when started. */
export function stepIssue(step: WizardStep, draft: WizardDraft): string | null {
  if (step === "client") return !draft.name.trim() ? "Укажите название проекта" : !draft.clientId && !draft.clientName.trim() ? "Выберите или введите клиента" : null;
  if (step === "time") return (draft.starts || draft.ends) && !validRange(draft.starts, draft.ends) ? "Укажите обе даты; конец должен быть позже начала" : null;
  if (step === "reservations") return draft.reservations.some(item => item.modelId && !(Number.isInteger(num(item.qty)) && num(item.qty) > 0)) ? "Количество должно быть целым числом больше нуля" : null;
  if (step === "crew") return draft.crew.some(role => role.title.trim() && !(Number.isInteger(num(role.count)) && num(role.count) > 0)) ? "Количество мест должно быть целым числом больше нуля" : null;
  return null;
}
export const firstBlockedStep = (draft: WizardDraft): WizardStep | null => WIZARD_STEPS.find(step => stepIssue(step, draft)) ?? null;

/** Preliminary money picture before anything is saved; client amounts carry no VAT. */
export function wizardTotals(draft: WizardDraft) {
  const extrasClient = draft.extras.reduce((sum, line) => sum + num(line.client), 0);
  const extrasCost = draft.extras.reduce((sum, line) => sum + num(line.cost), 0);
  const crewCost = draft.crew.filter(role => role.title.trim()).reduce((sum, role) => sum + num(role.count) * num(role.rate), 0);
  const filled = draft.contractors.filter(item => item.name.trim());
  const contractorClient = filled.reduce((sum, item) => sum + (num(item.qty) || 1) * num(item.price), 0);
  const contractorCost = filled.reduce((sum, item) => sum + (num(item.qty) || 1) * num(item.cost), 0);
  const client = extrasClient + contractorClient;
  const cost = extrasCost + crewCost + contractorCost;
  return { extrasClient, extrasCost, crewCost, contractorClient, contractorCost, client, cost, margin: client - cost };
}

/** Estimate lines written once the project exists: derived rental/labor lines plus the typed extras. */
export function extraEstimateLines(extras: WizardDraft["extras"]) {
  return extras.filter(line => line.name.trim() && (num(line.client) !== 0 || num(line.cost) !== 0))
    .map(line => ({ source: "manual" as const, section: "Прочее", name: line.name.trim(), qty: 1, priceEUR: num(line.client), costEUR: num(line.cost), comment: "" }));
}
