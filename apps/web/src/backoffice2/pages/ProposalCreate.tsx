import { useMemo, useState } from "react";
import { CURRENCIES, type Currency, type Finance, type Projects } from "@sever/contracts";
import { useCreateInvoiceVersion, useFxRates, useInvoiceCompanySettings, useProjectEstimateLines, useProjectEstimateSettings } from "../../features/finance/hooks.ts";
import { projectInvoiceDate } from "../../features/finance/invoiceDate.ts";
import { useProjectInvoice } from "../../features/projects/hooks.ts";
import { QUOTE_SOURCES_FAILED } from "../../features/finance/quotePresentation.ts";
import { useQuoteGroups } from "../../features/finance/useQuoteGroups.ts";
import { QuoteGroupEditor } from "../../features/finance/components/QuoteGroupEditor.tsx";
import { buildInvoiceVersionInput, proposalRate, quoteSnapshot, type ProposalForm } from "../hooks/proposal.ts";
import { Button } from "../ui/index.tsx";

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
  const [clientComments, setClientComments] = useState<Record<string, string>>({});
  const [form, setForm] = useState<ProposalForm>({
    number: `КП-${count + 1}`, documentTitle: project.name, date: projectInvoiceDate(project.startsAt, project.endsAt) ?? new Date().toISOString().slice(0, 10),
    place: venue === "—" ? "" : venue, clientName: client, note: "", lang: "RU", currency: "EUR",
  });
  const set = (patch: Partial<ProposalForm>) => setForm(current => ({ ...current, ...patch }));
  const sources = [lines, settings, invoice, fx];
  const failed = sources.some(query => query.isError);
  const ready = sources.every(query => !!query.data && !query.isFetching && !query.isError);
  const rate = proposalRate(form.currency, fx.data ?? []);
  const rsdRateToEUR = (fx.data ?? []).find(item => item.currency === "RSD")?.rateToEUR ?? 0;
  const snapshot = useMemo(() => quoteSnapshot(lines.data ?? [], { rsdRateToEUR, invoice: invoice.data, clientComments }), [lines.data, invoice.data, rsdRateToEUR, clientComments]);
  const quoteGroups = useQuoteGroups(snapshot.lines, rsdRateToEUR);
  const groupedIds = new Set(quoteGroups.groups.flatMap(group => group.lineIds));
  const visible = snapshot.lines.length;
  const quoteProblem = ready ? snapshot.issues[0] ?? quoteGroups.issues[0]?.message ?? "" : "";
  const problem = !form.number.trim() ? "Укажите номер" : failed ? QUOTE_SOURCES_FAILED : visible === 0 ? "В смете нет строк — сохраните смету" : rate === null ? `Нет курса для ${form.currency}` : quoteProblem;
  const submit = async () => {
    if (!ready || problem) return;
    setError("");
    try {
      const saved = await create.mutateAsync(buildInvoiceVersionInput(lines.data!, settings.data!, form, {
        rsdRateToEUR, rateToEUR: rate, days: invoice.data!.days, company: company.data ?? null, clientComments, invoice: invoice.data!, groups: quoteGroups.groups,
      }));
      setOpen(false);
      setClientComments({});
      quoteGroups.clear();
      onCreated(saved);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Не удалось сохранить версию"); }
  };
  if (!open) return <Button variant="primary" onClick={() => { setClientComments({}); quoteGroups.clear(); setError(""); setOpen(true); }}>Создать версию</Button>;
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
    <QuoteGroupEditor lines={snapshot.lines} groups={quoteGroups.groups} issues={quoteGroups.issues} disabled={create.isPending} onAdd={quoteGroups.add} onConfirm={quoteGroups.confirm} onUndo={quoteGroups.undo} />
    <fieldset className="bo2-proposal-comments">
      <legend>Комментарии к позициям для клиента</legend>
      <p>Войдут только в эту версию КП. Внутренние комментарии сметы не копируются.</p>
      {snapshot.lines.filter(line => !groupedIds.has(line.id)).map(line => <label key={line.id} className="bo2-proposal-comment-row">
        <span>{line.section} · {line.name} · {line.count}</span>
        <textarea aria-label={`Комментарий для клиента: ${line.name}`} value={clientComments[line.id] ?? ""} disabled={create.isPending} rows={2} onChange={event => setClientComments(current => ({ ...current, [line.id]: event.target.value }))} />
      </label>)}
    </fieldset>
    {(problem || error) && <p className="bo2-proposal-problem" role="alert">{error || problem}</p>}
    <div className="bo2-proposal-actions"><Button variant="primary" disabled={!ready || !!problem || create.isPending} onClick={() => void submit()}>Сохранить версию</Button><Button variant="ghost" onClick={() => setOpen(false)}>Отмена</Button></div>
  </section>;
}
