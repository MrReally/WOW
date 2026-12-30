import { useState } from "react";
import { CURRENCIES, type Currency, type Finance, type Projects } from "@sever/contracts";
import { useCreateInvoiceVersion, useFxRates, useInvoiceCompanySettings, useProjectEstimateLines, useProjectEstimateSettings } from "../../features/finance/hooks.ts";
import { projectInvoiceDate } from "../../features/finance/invoiceDate.ts";
import { useProjectInvoice } from "../../features/projects/hooks.ts";
import { buildInvoiceVersionInput, proposalRate, type ProposalForm } from "../hooks/proposal.ts";
import { Button } from "../ui/index.tsx";
import { clientEstimateLineVisible } from "@sever/contracts";

/** Creates a new invoice/КП version from the saved estimate. Versions are snapshots: nothing is edited in place. */
export function ProposalCreate({ project, client, venue, count, onCreated }: { project: Projects.ProjectDTO; client: string; venue: string; count: number; onCreated: (version: Finance.InvoiceVersionDTO) => void }) {
  const lines = useProjectEstimateLines(project.id);
  const settings = useProjectEstimateSettings(project.id);
  const invoice = useProjectInvoice(project.id, true);
  const fx = useFxRates();
  const company = useInvoiceCompanySettings();
  const create = useCreateInvoiceVersion(project.id);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState<ProposalForm>({
    number: `КП-${count + 1}`, documentTitle: project.name, date: projectInvoiceDate(project.startsAt, project.endsAt) ?? new Date().toISOString().slice(0, 10),
    place: venue === "—" ? "" : venue, clientName: client, note: "", lang: "RU", currency: "EUR",
  });
  const set = (patch: Partial<ProposalForm>) => setForm(current => ({ ...current, ...patch }));
  const ready = !!lines.data && !!settings.data && !!invoice.data;
  const rate = proposalRate(form.currency, fx.data ?? []);
  const visible = (lines.data ?? []).filter(line => clientEstimateLineVisible(line, (fx.data ?? []).find(item => item.currency === "RSD")?.rateToEUR ?? 0)).length;
  const problem = !form.number.trim() ? "Укажите номер" : visible === 0 ? "В смете нет строк — сохраните смету" : rate === null ? `Нет курса для ${form.currency}` : "";
  const submit = async () => {
    if (!ready || problem) return;
    setError("");
    try {
      const saved = await create.mutateAsync(buildInvoiceVersionInput(lines.data!, settings.data!, form, {
        rsdRateToEUR: (fx.data ?? []).find(item => item.currency === "RSD")?.rateToEUR ?? 0, rateToEUR: rate, days: invoice.data!.days, company: company.data ?? null,
      }));
      setOpen(false);
      onCreated(saved);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Не удалось сохранить версию"); }
  };
  if (!open) return <Button variant="primary" onClick={() => setOpen(true)}>Создать версию</Button>;
  return <section className="bo2-proposal-create" aria-label="Новая версия">
    <h3>Новая версия из сохранённой сметы</h3>
    <div className="bo2-proposal-form">
      <label>Номер<input value={form.number} onChange={event => set({ number: event.target.value })} /></label>
      <label>Название документа<input value={form.documentTitle} onChange={event => set({ documentTitle: event.target.value })} /></label>
      <label>Дата<input value={form.date} onChange={event => set({ date: event.target.value })} /></label>
      <label>Площадка<input value={form.place} onChange={event => set({ place: event.target.value })} /></label>
      <label>Клиент<input value={form.clientName} onChange={event => set({ clientName: event.target.value })} /></label>
      <label>Язык<select value={form.lang} onChange={event => set({ lang: event.target.value as Finance.InvoiceLang })}><option value="RU">RU</option><option value="EN">EN</option><option value="RS">RS</option></select></label>
      <label>Валюта<select value={form.currency} onChange={event => set({ currency: event.target.value as Currency })}>{CURRENCIES.map(item => <option key={item} value={item}>{item}</option>)}</select></label>
      <label className="bo2-proposal-wide">Примечание<textarea value={form.note} onChange={event => set({ note: event.target.value })} /></label>
    </div>
    {(problem || error) && <p className="bo2-proposal-problem" role="alert">{error || problem}</p>}
    <div className="bo2-proposal-actions"><Button variant="primary" disabled={!ready || !!problem || create.isPending} onClick={() => void submit()}>Сохранить версию</Button><Button variant="ghost" onClick={() => setOpen(false)}>Отмена</Button></div>
  </section>;
}
