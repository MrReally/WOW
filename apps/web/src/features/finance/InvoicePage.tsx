import { useEffect, useMemo, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import type { Currency, Finance } from "@sever/contracts";
import { amountAfterDiscountEUR, formatDateValue } from "@sever/contracts";
import { Card, Button, Field, Input, Textarea, Select, Loading, ErrorState, BrandLogo, Chip, WSGlyph } from "../../ui-kit/index.ts";
import { authenticatedFetch } from "../../lib/api.ts";
import { platform } from "../../app/platform/telegram.ts";
import { useSession } from "../../app/session.ts";
import { useProject, useClients, useProjectInvoice } from "../projects/hooks.ts";
import { useVenues } from "../plans/hooks.ts";
import { useCreateInvoiceVersion, useFxRates, useInvoiceCompanySettings, useInvoiceVersions, useProjectEstimateLines, useProjectEstimateSettings, useReplaceProjectEstimateLines, useSetInvoiceCompanySettings } from "./hooks.ts";
import "./invoice.css";
import { useDateFormatSettings } from "../../app/dateFormat.tsx";
import { ConfiguredDateInput } from "../../app/ConfiguredDateTimeInput.tsx";
import { isInvoiceDateRange, projectInvoiceDate } from "./invoiceDate.ts";
import { clientInvoiceLineVisible } from "@sever/contracts";

interface Line {
  id: string;
  source: Finance.ProjectEstimateLineSource;
  sourceRefId: string | null;
  section: string;
  name: string;
  count: string;
  price: number;
  rawPrice: number;
  discountType: Finance.DiscountType;
  discountValue: number;
  cost: number;
  comment: string;
  hidden: boolean;
  clientExcluded?: boolean;
}

interface Company { name: string; requisites: string; phone: string; email: string; telegram: string; website: string; logoDataUrl: string | null; }
interface StoredInvoiceVersion {
  id: string;
  projectId: string;
  number: string;
  documentTitle: string;
  date: string;
  place: string;
  clientName: string;
  totalEUR: number;
  rateToEUR?: number | null;
  company?: Company | null;
  currency: Currency;
  lang: InvoiceLang;
  createdAt: string;
  lines: Line[];
  totalDiscountType: Finance.DiscountType;
  totalDiscountValue: number;
  note?: string;
  rentalPeriodDays: number;
  templateId: Finance.EstimateTemplateId;
  templateVersion: number;
}

type InvoiceLang = Finance.InvoiceLang;
type Panel = "doc" | "lines" | "summary";

const round2 = (n: number) => Math.round(n * 100) / 100;
const uid = () => Math.random().toString(36).slice(2, 9);
const money = (n: number, cur = "EUR") => `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(round2(n)).replace(/,/g, " ")} ${cur}`;
const amount = (n: number) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(round2(n)).replace(/,/g, " ");
const cleanText = (value: string) => value.trim().replace(/\s+/g, " ");

const DOC_LABELS: Record<InvoiceLang, { equipment: string; count: string; price: string; before: string; discount: string; final: string; comment: string; beforeDiscount: string; finalTotal: string; contacts: string; phone: string; email: string; telegram: string; website: string; rentalPeriod: (days: number) => string }> = {
  EN: { equipment: "EQUIPMENT / SERVICE", count: "QTY", price: "PRICE", before: "BEFORE", discount: "DISCOUNT", final: "FINAL", comment: "COMMENT", beforeDiscount: "BEFORE DISCOUNT", finalTotal: "FINAL TOTAL", contacts: "CONTACTS", phone: "Phone", email: "Email", telegram: "Telegram", website: "Website", rentalPeriod: (days) => `RENTAL PERIOD: ${days} DAYS` },
  RU: { equipment: "ОБОРУДОВАНИЕ / УСЛУГА", count: "КОЛ-ВО", price: "ЦЕНА", before: "ДО СКИДКИ", discount: "СКИДКА", final: "ИТОГ", comment: "КОММЕНТАРИЙ", beforeDiscount: "ДО СКИДКИ", finalTotal: "ИТОГО", contacts: "КОНТАКТЫ", phone: "Телефон", email: "Email", telegram: "Telegram", website: "Сайт", rentalPeriod: (days) => `ПЕРИОД АРЕНДЫ: ${days} ${days % 10 === 1 && days % 100 !== 11 ? "ДЕНЬ" : [2, 3, 4].includes(days % 10) && ![12, 13, 14].includes(days % 100) ? "ДНЯ" : "ДНЕЙ"}` },
  RS: { equipment: "OPREMA / USLUGA", count: "KOL.", price: "CENA", before: "PRE POPUSTA", discount: "POPUST", final: "KONAČNO", comment: "KOMENTAR", beforeDiscount: "PRE POPUSTA", finalTotal: "UKUPNO", contacts: "KONTAKTI", phone: "Telefon", email: "Email", telegram: "Telegram", website: "Sajt", rentalPeriod: (days) => `PERIOD NAJMA: ${days} DANA` },
};

function loadCompany(): Company {
  try {
    const raw = localStorage.getItem("sever.invoice.company");
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Company>;
      return {
        name: parsed.name ?? "SEVER",
        requisites: parsed.requisites ?? "",
        phone: parsed.phone ?? "+381 62 852 5240",
        email: parsed.email ?? "sever.beo.contact@gmail.com",
        telegram: parsed.telegram ?? "@sever_contact",
        website: parsed.website ?? "https://severbeo.rs",
        logoDataUrl: parsed.logoDataUrl ?? null,
      };
    }
  } catch {
    /* ignore */
  }
  return { name: "SEVER", requisites: "", phone: "+381 62 850 8797", email: "sever.beo.contact@gmail.com", telegram: "@sever_contact", website: "https://severbeo.rs", logoDataUrl: null };
}

export function InvoicePage() {
  const dateTimeSettings = useDateFormatSettings();
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { can, user } = useSession();
  const telegramMiniApp = platform.kind === "telegram";
  const canManageFinance = can("finance.manage");
  const project = useProject(id);
  const clients = useClients();
  const invoice = useProjectInvoice(id, true);
  const venues = useVenues();
  const fx = useFxRates();
  const companySettings = useInvoiceCompanySettings();
  const setCompanySettings = useSetInvoiceCompanySettings();
  const serverVersions = useInvoiceVersions(id);
  const createVersion = useCreateInvoiceVersion(id);
  const estimateLines = useProjectEstimateLines(id);
  const estimateSettings = useProjectEstimateSettings(id);
  const replaceEstimateLines = useReplaceProjectEstimateLines(id);

  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [panel, setPanel] = useState<Panel>("lines");
  const [lines, setLines] = useState<Line[]>([]);
  const [company, setCompany] = useState<Company>(loadCompany);
  const [companyTouched, setCompanyTouched] = useState(false);
  const [currency, setCurrency] = useState<Currency>("EUR");
  const [lang, setLang] = useState<InvoiceLang>("EN");
  const [number, setNumber] = useState("");
  const [documentTitle, setDocumentTitle] = useState("");
  const [dateStr, setDateStr] = useState(() => new Date().toISOString().slice(0, 10));
  const [dateTouched, setDateTouched] = useState(false);
  const [clientName, setClientName] = useState("");
  const [place, setPlace] = useState("");
  const [placeTouched, setPlaceTouched] = useState(false);
  const [note, setNote] = useState("");
  const [versions, setVersions] = useState<StoredInvoiceVersion[]>([]);
  const [restoredVersion, setRestoredVersion] = useState<StoredInvoiceVersion | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState("");
  const [selectedLineIds, setSelectedLineIds] = useState<string[]>([]);
  const [mergeName, setMergeName] = useState("");
  const [mergeOpen, setMergeOpen] = useState(false);

  useEffect(() => {
    setRestoredVersion(null);
    setLines([]);
    setDateTouched(false);
    setSelectedLineIds([]);
    setMergeOpen(false);
    setDocumentTitle("");
  }, [id]);

  useEffect(() => {
    if (!project.data || dateTouched) return;
    const eventDate = projectInvoiceDate(project.data.startsAt, project.data.endsAt);
    if (eventDate) setDateStr(eventDate);
  }, [project.data, dateTouched]);

  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(`sever.invoice.versions.${id}`) || "[]") as Partial<StoredInvoiceVersion>[];
      setVersions(stored.map((version) => ({
        ...version,
        documentTitle: version.documentTitle ?? version.number ?? "Смета",
        rentalPeriodDays: version.rentalPeriodDays ?? 1,
        templateId: version.templateId ?? "legacy",
        templateVersion: version.templateVersion ?? 1,
        company: version.company ? { ...version.company, website: version.company.website ?? "https://severbeo.rs" } : version.company,
      })) as StoredInvoiceVersion[]);
    } catch {
      setVersions([]);
    }
  }, [id]);

  useEffect(() => {
    if (!companySettings.data || companyTouched) return;
    setCompany(companySettings.data);
  }, [companySettings.data, companyTouched]);

  useEffect(() => {
    if (!serverVersions.data) return;
    setVersions(serverVersions.data.map(versionFromDTO));
  }, [serverVersions.data]);

  useEffect(() => {
    if (invoice.data && estimateLines.data && !invoice.isFetching && !estimateLines.isFetching && !restoredVersion) {
      const saved = estimateLines.data;
      const invoiceSource = invoice.data.rentalLines;
      const visible = invoiceSource.map((l) => {
        const stored = saved.find((line) => line.id === l.refId || line.sourceRefId === l.refId);
        return {
          id: stored?.id ?? l.refId,
          source: stored?.source ?? l.source ?? (l.section === "Crew" ? "labor" : "equipment"),
          sourceRefId: stored ? stored.sourceRefId : l.refId,
          section: l.section,
          name: l.label,
          count: String(l.qty),
          price: l.amountEUR,
          rawPrice: stored?.priceEUR ?? l.amountEUR,
          discountType: stored?.discountType ?? "percent",
          discountValue: stored?.discountValue ?? 0,
          cost: l.costEUR,
          comment: l.detail,
          hidden: false,
          clientExcluded: stored?.clientExcluded ?? l.clientExcluded ?? false,
        } satisfies Line;
      });
      const rsdRateToEUR = (fx.data ?? []).find((rate) => rate.currency === "RSD")?.rateToEUR ?? 0;
      const hidden = saved.filter((line) => line.hidden).map((line) => lineFromEstimate(line, rsdRateToEUR));
      setLines([...visible, ...hidden]);
    }
  }, [invoice.data, estimateLines.data, invoice.isFetching, estimateLines.isFetching, fx.data, restoredVersion]);

  useEffect(() => {
    if (project.data && !number) setNumber(`EST-${dateStr.replace(/-/g, "")}-${id.slice(0, 4).toUpperCase()}`);
    if (project.data && !documentTitle) setDocumentTitle(project.data.name);
    if (project.data && !clientName) {
      const c = (clients.data ?? []).find((x) => x.id === project.data!.clientId);
      if (c) setClientName(c.name);
    }
    if (project.data && !placeTouched && (!project.data.venueId || venues.data)) {
      const venue = (venues.data ?? []).find((x) => x.id === project.data!.venueId);
      setPlace(venue?.name ?? "");
    }
  }, [project.data, clients.data, venues.data, dateStr, id, number, documentTitle, clientName, placeTouched]);

  useEffect(() => {
    try {
      localStorage.setItem("sever.invoice.company", JSON.stringify(company));
    } catch {
      // Company settings are also saved on the server; a full WebView cache must not block exports.
    }
  }, [company]);

  const fxRateToEUR = currency === "EUR" ? 1 : restoredVersion?.currency === currency ? restoredVersion.rateToEUR ?? null : (fx.data ?? []).find((r) => r.currency === currency)?.rateToEUR ?? null;
  const convert = (valueEUR: number) => (fxRateToEUR ? round2(valueEUR / fxRateToEUR) : valueEUR);
  const visibleLines = useMemo(() => lines.filter((line) => !line.hidden && (restoredVersion || clientInvoiceLineVisible({ source: line.source, section: line.section, amountEUR: line.price, clientExcluded: line.clientExcluded }))), [lines, restoredVersion]);
  const subtotal = useMemo(() => round2(visibleLines.reduce((s, l) => s + l.price, 0)), [visibleLines]);
  const totalDiscountEUR = Math.min(subtotal, restoredVersion ? Math.max(0, round2(restoredVersion.lines.reduce((sum, line) => sum + line.price, 0) - restoredVersion.totalEUR)) : invoice.data?.discountEUR ?? 0);
  const total = round2(subtotal - totalDiscountEUR);
  const costTotal = useMemo(() => round2(lines.filter(line => !line.hidden).reduce((s, l) => s + l.cost, 0)), [lines]);
  const margin = round2(total - costTotal);
  const normalizedLines = useMemo(() => visibleLines.map((l) => ({
    ...l,
    section: cleanText(l.section) || "Equipment",
    name: cleanText(l.name),
    count: cleanText(l.count) || "1",
    comment: l.comment.trim(),
  })), [visibleLines]);
  const sections = useMemo(() => groupLines(normalizedLines), [normalizedLines]);

  if (project.isLoading || invoice.isLoading || estimateLines.isLoading) return <Loading />;
  if (invoice.error) return <ErrorState error={invoice.error} onRetry={invoice.refetch} />;

  const saveCompany = (patch: Partial<Company>) => {
    const next = { ...company, ...patch };
    setCompanyTouched(true);
    setCompany(next);
    setCompanySettings.mutate(next);
  };
  const payload = (): Finance.EstimatePdfRequestDTO => ({
    number: number.trim(),
    documentTitle: cleanText(documentTitle) || project.data?.name || number.trim(),
    date: dateStr,
    place: place.trim(),
    clientName: clientName.trim(),
    company,
    lang,
    currency,
    rateToEUR: fxRateToEUR,
    note,
    totalDiscountEUR,
    rentalPeriodDays: Math.max(1, invoice.data?.days ?? 1),
    templateId: restoredVersion?.templateId ?? "sever_a4",
    templateVersion: restoredVersion?.templateVersion ?? 1,
    lines: normalizedLines.map((l) => ({ id: l.id, section: l.section, name: l.name, count: l.count, priceEUR: l.price, originalPriceEUR: l.rawPrice, discountType: l.discountType, discountValue: l.discountValue, costEUR: l.cost, comment: l.comment })),
  });
  const saveVersion = async () => {
    const version: StoredInvoiceVersion = {
      id: uid(),
      projectId: id,
      number: number.trim(),
      documentTitle: cleanText(documentTitle) || project.data?.name || number.trim(),
      date: dateStr,
      place: place.trim(),
      clientName: clientName.trim(),
      totalEUR: total,
      rateToEUR: fxRateToEUR,
      company,
      currency,
      lang,
      createdAt: new Date().toISOString(),
      lines: normalizedLines,
      totalDiscountType: restoredVersion?.totalDiscountType ?? estimateSettings.data?.totalDiscountType ?? "percent",
      totalDiscountValue: restoredVersion?.totalDiscountValue ?? estimateSettings.data?.totalDiscountValue ?? 0,
      note,
      rentalPeriodDays: Math.max(1, invoice.data?.days ?? 1),
      templateId: restoredVersion?.templateId ?? "sever_a4",
      templateVersion: restoredVersion?.templateVersion ?? 1,
    };
    if (!canManageFinance) return version;
    const saved = await createVersion.mutateAsync({
      number: version.number,
      documentTitle: version.documentTitle,
      date: version.date,
      place: version.place,
      clientName: version.clientName,
      totalEUR: version.totalEUR,
      rateToEUR: version.rateToEUR,
      company: version.company,
      currency: version.currency,
      lang: version.lang,
      lines: normalizedLines.map((l) => ({
        id: l.id,
        section: l.section,
        name: l.name,
        count: l.count,
        priceEUR: l.price,
        originalPriceEUR: l.rawPrice,
        discountType: l.discountType,
        discountValue: l.discountValue,
        costEUR: l.cost,
        comment: l.comment,
      })),
      totalDiscountType: version.totalDiscountType,
      totalDiscountValue: version.totalDiscountValue,
      note: version.note ?? "",
      rentalPeriodDays: version.rentalPeriodDays,
      templateId: version.templateId,
      templateVersion: version.templateVersion,
    });
    const next = [versionFromDTO(saved), ...versions].slice(0, 20);
    setVersions(next);
    return version;
  };
  const preview = async () => {
    setPdfError("");
    if (fxRateToEUR === null) { setPdfError(`Для ${currency} нет курса. Выберите EUR или задайте курс для нового документа.`); return; }
    try { await saveVersion(); setMode("preview"); }
    catch (error) { setPdfError(error instanceof Error ? error.message : "Не удалось сохранить версию"); }
  };
  const restoreVersion = (v: StoredInvoiceVersion) => {
    setRestoredVersion(v);
    if (v.company) { setCompany(v.company); setCompanyTouched(true); }
    setNumber(v.number);
    setDocumentTitle(v.documentTitle || v.number);
    setDateStr(v.date);
    setDateTouched(true);
    setPlace(v.place);
    setPlaceTouched(true);
    setClientName(v.clientName);
    setCurrency(v.currency);
    setLang(v.lang);
    setLines(v.lines.map((line) => ({ ...line, source: line.source ?? "manual", sourceRefId: line.sourceRefId ?? null, hidden: line.hidden ?? false })));
    setNote(v.note ?? "");
    setPanel("lines");
  };
  const exportPdf = async (delivery: "download" | "telegram") => {
    if (fxRateToEUR === null) {
      setPdfError(`Для ${currency} не задан курс в Settings.`);
      return;
    }
    setPdfBusy(true);
    setPdfError("");
    try {
      await saveVersion();
      const telegramDelivery = delivery === "telegram";
      const res = await authenticatedFetch(`/api/projects/${id}/invoice/pdf${telegramDelivery ? "/telegram" : ""}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload()),
      });
      if (telegramDelivery) {
        return;
      }
      const disposition = res.headers.get("Content-Disposition") ?? "";
      const filename = disposition.match(/filename="([^"]+)"/)?.[1] ?? "estimate.pdf";
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : "PDF error");
    } finally {
      setPdfBusy(false);
    }
  };
  const selectedLines = visibleLines.filter((line) => selectedLineIds.includes(line.id));
  const selectedPrice = round2(selectedLines.reduce((sum, line) => sum + line.price, 0));
  const selectedCost = round2(selectedLines.reduce((sum, line) => sum + line.cost, 0));
  const persistMergedLine = () => {
    const name = cleanText(mergeName);
    if (!name || selectedLines.length < 2) return;
    const selectedIds = new Set(selectedLineIds);
    const retained = lines.flatMap((line) => {
      if (!selectedIds.has(line.id)) return [line];
      return line.source === "manual" ? [] : [{ ...line, hidden: true }];
    });
    const commonSection = selectedLines.every((line) => line.section === selectedLines[0]?.section)
      ? selectedLines[0]!.section
      : "Услуги";
    const next: Line[] = [...retained, {
      id: `manual-merge-${Date.now()}`,
      source: "manual",
      sourceRefId: null,
      section: commonSection,
      name,
      count: "1",
      price: selectedPrice,
      rawPrice: selectedPrice,
      discountType: "percent",
      discountValue: 0,
      cost: selectedCost,
      comment: "",
      hidden: false,
    }];
    replaceEstimateLines.mutate(next.map(lineToEstimateInput), {
      onSuccess: (saved) => {
        const rsdRateToEUR = (fx.data ?? []).find((rate) => rate.currency === "RSD")?.rateToEUR ?? 0;
        setLines(saved.map((line) => lineFromEstimate(line, rsdRateToEUR)));
        setSelectedLineIds([]);
        setMergeName("");
        setMergeOpen(false);
      },
    });
  };

  if (mode === "preview") {
    const labels = DOC_LABELS[lang];
    const canConvert = fxRateToEUR !== null;
    return (
      <div className="stack">
        <InvoiceTopbar
          lang={lang}
          currency={currency}
          onLang={setLang}
          onCurrency={setCurrency}
          onBack={() => setMode("edit")}
          onPdf={() => void exportPdf(telegramMiniApp ? "telegram" : "download")}
          pdfLabel={telegramMiniApp ? "PDF в Telegram" : "Скачать PDF"}
          onTelegram={!telegramMiniApp && user?.telegramId ? () => void exportPdf("telegram") : undefined}
          pdfBusy={pdfBusy}
          canConvert={canConvert}
        />
        {!canConvert && <p className="card__subtitle no-print" style={{ color: "var(--warn)" }}>Для {currency} не задан курс в Settings.</p>}
        {pdfError && <p className="card__subtitle no-print" style={{ color: "var(--alert)" }}>{pdfError}</p>}
        <PrintableInvoice labels={labels} documentTitle={cleanText(documentTitle) || project.data?.name || number} formattedDate={isInvoiceDateRange(dateStr) ? dateStr : formatDateValue(dateStr, dateTimeSettings, lang === "EN" ? "en-US" : lang === "RS" ? "sr-RS" : "ru-RU")} place={place} sections={sections} convert={convert} total={total} currency={currency} rentalPeriodDays={Math.max(1, invoice.data?.days ?? 1)} company={company} />
      </div>
    );
  }

  return (
    <div className="stack invoice-workspace">
      {pdfError && <p role="alert">{pdfError}</p>}
      {restoredVersion && <Card><p>Открыта сохранённая версия. Итог, курс и реквизиты взяты из неё.</p><Button variant="ghost" onClick={() => { setRestoredVersion(null); setCompanyTouched(false); }}>Вернуться к текущей смете</Button></Card>}
      {fxRateToEUR === null && <p role="alert">Для выбранной валюты нет сохранённого курса. Просмотр и экспорт доступны в EUR.</p>}
      <button className="icon-text-action" onClick={() => navigate(`/projects/${id}`)} aria-label="К проекту">
        <span>←</span><span>Проект</span>
      </button>

      <Card>
        <div className="row row--between">
          <div>
            <p className="card__title">Смета</p>
            <p className="card__subtitle">{clientName || "Клиент"} · {place || "Place"}</p>
          </div>
          <Chip label={fxRateToEUR === null ? "Курс не задан" : money(convert(total), currency)} tone="accent" />
        </div>
        <div className="invoice-mini-metrics">
          <Metric label="Строк" value={String(visibleLines.length)} />
          <Metric label="Себес" value={money(costTotal)} />
          <Metric label="Маржа" value={money(margin)} tone={margin >= 0 ? "var(--ok)" : "var(--alert)"} />
        </div>
      </Card>

      <div className="invoice-tabbar">
        {(["doc", "lines", "summary"] as Panel[]).map((p) => (
          <button key={p} className={`invoice-tab ${panel === p ? "invoice-tab--active" : ""}`} onClick={() => setPanel(p)} aria-label={p === "doc" ? "Документ" : p === "lines" ? "Позиции" : "Итог"} type="button">
            <WSGlyph type={p === "doc" ? "doc" : p === "lines" ? "rows" : "coin"} size={20} />
            <span className="workspace-tab-label" aria-hidden="true">{p === "doc" ? "Документ" : p === "lines" ? "Позиции" : "Итог"}</span>
          </button>
        ))}
      </div>

      {panel === "doc" && (
        <Card>
          <div className="row">
            <Field label="Номер"><Input value={number} onChange={(e) => setNumber(e.target.value)} /></Field>
            <Field label="Дата">
              {isInvoiceDateRange(dateStr)
                ? <Input value={dateStr} onChange={(e) => { setDateTouched(true); setDateStr(e.target.value); }} />
                : <ConfiguredDateInput value={dateStr} onChange={(value) => { setDateTouched(true); setDateStr(value); }} />}
            </Field>
          </div>
          <Field label="Заголовок в коммерческом предложении"><Input value={documentTitle} onChange={(e) => setDocumentTitle(e.target.value)} /></Field>
          <div className="row">
            <Field label="Язык"><Select value={lang} onChange={(e) => setLang(e.target.value as InvoiceLang)} options={langOptions} /></Field>
            <Field label="Валюта"><Select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)} options={currencyOptions} /></Field>
          </div>
          <Field label="Заказчик"><Input value={clientName} onChange={(e) => setClientName(e.target.value)} /></Field>
          <Field label="Place"><Input value={place} onChange={(e) => { setPlaceTouched(true); setPlace(e.target.value); }} placeholder="Villa Viko" /></Field>
          <div className="row">
            <Field label="Phone"><Input value={company.phone} onChange={(e) => saveCompany({ phone: e.target.value })} /></Field>
            <Field label="Email"><Input value={company.email} onChange={(e) => saveCompany({ email: e.target.value })} /></Field>
          </div>
          <Field label="Telegram"><Input value={company.telegram} onChange={(e) => saveCompany({ telegram: e.target.value })} /></Field>
          <Field label="Website"><Input value={company.website} onChange={(e) => saveCompany({ website: e.target.value })} /></Field>
        </Card>
      )}

      {panel === "lines" && (
        <>
          <p className="card__subtitle">Цены и себестоимость редактируются в «€». Здесь можно объединить несколько строк и задать клиентское название.</p>
          {canManageFinance && !restoredVersion && <Card>
            <div className="invoice-merge-toolbar">
              <div>
                <p className="card__title">Объединить позиции</p>
                <p className="card__subtitle">Выбрано: {selectedLines.length} · Ц {money(selectedPrice)} · СС {money(selectedCost)}</p>
              </div>
              <Button variant="secondary" disabled={selectedLines.length < 2} onClick={() => { setMergeOpen(true); if (!mergeName) setMergeName(selectedLines.map((line) => line.name).join(" + ")); }}>Объединить</Button>
            </div>
            {mergeOpen && <div className="invoice-merge-form">
              <Field label="Новое название для клиента"><Input autoFocus value={mergeName} onChange={(e) => setMergeName(e.target.value)} placeholder="Монтаж + доставка" /></Field>
              <p className="card__subtitle">Цена {money(selectedPrice)} и себестоимость {money(selectedCost)} уже сложены.</p>
              <div className="row">
                <Button block disabled={!mergeName.trim() || replaceEstimateLines.isPending} onClick={persistMergedLine}>{replaceEstimateLines.isPending ? "Сохраняем…" : "Сохранить объединение"}</Button>
                <Button block variant="ghost" onClick={() => setMergeOpen(false)}>Отмена</Button>
              </div>
            </div>}
          </Card>}
          {sections.map((sec) => (
            <Card key={sec.section}>
              <div className="row row--between">
                <p className="card__title">{sec.section}</p>
                <Chip label={money(sec.items.reduce((s, l) => s + l.price, 0))} tone="neutral" />
              </div>
              <div className="stack" style={{ marginTop: 10 }}>
                {sec.items.map((line) => (
                  <div className="row row--between" key={line.id} style={{ gap: 10, padding: "7px 0", borderBottom: "1px solid var(--bdr)" }}>
                    {canManageFinance && !restoredVersion && <input type="checkbox" checked={selectedLineIds.includes(line.id)} aria-label={`Выбрать ${line.name}`} onChange={(e) => setSelectedLineIds((ids) => e.target.checked ? [...ids, line.id] : ids.filter((id) => id !== line.id))} />}
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div>{line.name || "—"} · К {line.count}</div>
                      {line.comment && <div className="card__subtitle">{line.comment}</div>}
                    </div>
                    <div style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <div>Ц {money(line.price)}</div>
                      <div className="card__subtitle">СС {money(line.cost)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          ))}
        </>
      )}

      {panel === "summary" && (
        <>
          <Card>
            <div className="row row--between"><span className="card__subtitle">До общей скидки</span><span>{money(subtotal)}</span></div>
            {totalDiscountEUR > 0 && <div className="row row--between" style={{ marginTop: 4 }}><span className="card__subtitle">Общая скидка</span><span>−{money(totalDiscountEUR)}</span></div>}
            <div className="row row--between" style={{ marginTop: 8 }}><span className="card__title">Клиенту</span><span className="card__title">{money(total)}</span></div>
            <div className="row row--between" style={{ marginTop: 6 }}><span className="card__subtitle">Себестоимость</span><span>{money(costTotal)}</span></div>
            <div className="row row--between" style={{ marginTop: 2 }}><span className="card__subtitle">Маржа</span><span style={{ color: margin >= 0 ? "var(--ok)" : "var(--alert)" }}>{money(margin)}</span></div>
          </Card>
          <Card>
            <p className="card__title">Итоговые строки сметы</p>
            <div className="stack" style={{ marginTop: 8 }}>
              {sections.flatMap((section) => section.items).map((line) => (
                <div className="row row--between" key={line.id} style={{ gap: 12 }}>
                  <span style={{ minWidth: 0 }}>{line.name || "—"} · {line.count}</span>
                  <span style={{ whiteSpace: "nowrap" }}>{money(line.price)}</span>
                </div>
              ))}
            </div>
          </Card>
          <Field label="Примечание / условия"><Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Сроки оплаты, условия аренды и т.п." /></Field>
          {versions.length > 0 && (
            <Card>
              <p className="card__title">Версии</p>
              <div className="stack" style={{ marginTop: 8 }}>
                {versions.slice(0, 6).map((v) => (
                  <button key={v.id} className="invoice-version-row" onClick={() => restoreVersion(v)} type="button">
                    <span>{v.number || "Смета"} · {v.lang}</span>
                    <span>{money(v.totalEUR, "EUR")}</span>
                  </button>
                ))}
              </div>
            </Card>
          )}
        </>
      )}

      <div className="invoice-bottom-actions">
        <Button block variant="secondary" disabled={visibleLines.length === 0 || createVersion.isPending} onClick={() => void preview()}>Preview</Button>
        <Button block disabled={visibleLines.length === 0 || pdfBusy || fxRateToEUR === null} onClick={() => void exportPdf(telegramMiniApp ? "telegram" : "download")}>{pdfBusy ? "PDF…" : telegramMiniApp ? "PDF в Telegram" : "Скачать PDF"}</Button>
        {!telegramMiniApp && user?.telegramId && <Button block disabled={visibleLines.length === 0 || pdfBusy || fxRateToEUR === null} onClick={() => void exportPdf("telegram")}>В Telegram</Button>}
      </div>
    </div>
  );
}

const langOptions = [{ value: "EN", label: "EN" }, { value: "RU", label: "RU" }, { value: "RS", label: "RS" }];
const currencyOptions = [{ value: "EUR", label: "EUR" }, { value: "RSD", label: "RSD" }, { value: "RUB", label: "RUB" }];

function versionFromDTO(v: Finance.InvoiceVersionDTO): StoredInvoiceVersion {
  return {
    id: v.id,
    projectId: v.projectId,
    number: v.number,
    documentTitle: v.documentTitle,
    date: v.date,
    place: v.place,
    clientName: v.clientName,
    totalEUR: v.totalEUR,
    rateToEUR: v.rateToEUR,
    company: v.company,
    currency: v.currency,
    lang: v.lang,
    createdAt: v.createdAt,
    lines: v.lines.map((line) => ({
      id: line.id,
      source: "manual",
      sourceRefId: null,
      section: line.section,
      name: line.name,
      count: line.count,
      price: line.priceEUR,
      rawPrice: line.originalPriceEUR ?? line.priceEUR,
      // Older saved versions only retained the calculated EUR difference.
      // Keep that fallback while preserving the original input for new versions.
      discountType: line.discountType ?? "fixed_eur",
      discountValue: line.discountValue ?? Math.max(0, (line.originalPriceEUR ?? line.priceEUR) - line.priceEUR),
      cost: line.costEUR,
      comment: line.comment,
      hidden: false,
    })),
    totalDiscountType: v.totalDiscountType,
    totalDiscountValue: v.totalDiscountValue,
    note: v.note,
    rentalPeriodDays: v.rentalPeriodDays,
    templateId: v.templateId,
    templateVersion: v.templateVersion,
  };
}

function lineFromEstimate(line: Finance.ProjectEstimateLineDTO, rsdRateToEUR: number): Line {
  return {
    id: line.id,
    source: line.source,
    sourceRefId: line.sourceRefId,
    section: line.section,
    name: line.name,
    count: String(line.qty),
    price: amountAfterDiscountEUR(line.priceEUR, line.discountType, line.discountValue, rsdRateToEUR),
    rawPrice: line.priceEUR,
    discountType: line.discountType,
    discountValue: line.discountValue,
    cost: line.costEUR,
    comment: line.comment,
    hidden: line.hidden,
    clientExcluded: line.clientExcluded ?? false,
  };
}

function lineToEstimateInput(line: Line): Finance.SaveProjectEstimateLineInput {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(line.id);
  return {
    ...(isUuid ? { id: line.id } : {}),
    source: line.source,
    sourceRefId: line.sourceRefId,
    section: cleanText(line.section) || "Прочее",
    name: cleanText(line.name),
    qty: Number(line.count) > 0 ? Number(line.count) : 1,
    priceEUR: line.rawPrice,
    costEUR: line.cost,
    discountType: line.discountType,
    discountValue: line.discountValue,
    comment: line.comment.trim(),
    hidden: line.hidden,
    clientExcluded: line.clientExcluded ?? false,
  };
}

function groupLines(lines: Line[]) {
  const order: string[] = [];
  const map = new Map<string, Line[]>();
  for (const line of lines) {
    const key = line.section;
    if (!map.has(key)) { map.set(key, []); order.push(key); }
    map.get(key)!.push(line);
  }
  return order.map((section) => ({ section, items: map.get(section)! }));
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return <div><div className="card__subtitle">{label}</div><div className="card__title" style={{ color: tone }}>{value}</div></div>;
}

function InvoiceTopbar({ lang, currency, onLang, onCurrency, onBack, onPdf, pdfLabel, onTelegram, pdfBusy, canConvert }: { lang: InvoiceLang; currency: Currency; onLang: (v: InvoiceLang) => void; onCurrency: (v: Currency) => void; onBack: () => void; onPdf: () => void; pdfLabel: string; onTelegram?: () => void; pdfBusy: boolean; canConvert: boolean }) {
  return (
    <div className="row no-print invoice-preview-topbar">
      <button className="icon-btn" onClick={onBack} aria-label="Редактировать" title="Редактировать">✎</button>
      <Select value={lang} onChange={(e) => onLang(e.target.value as InvoiceLang)} options={langOptions} />
      <Select value={currency} onChange={(e) => onCurrency(e.target.value as Currency)} options={currencyOptions} />
      <Button onClick={onPdf} disabled={pdfBusy || !canConvert}>{pdfBusy ? "PDF…" : pdfLabel}</Button>
      {onTelegram && <Button onClick={onTelegram} disabled={pdfBusy || !canConvert}>В Telegram</Button>}
    </div>
  );
}

function PrintableInvoice({ labels, documentTitle, formattedDate, place, sections, convert, total, currency, rentalPeriodDays, company }: { labels: typeof DOC_LABELS[InvoiceLang]; documentTitle: string; formattedDate: string; place: string; sections: { section: string; items: Line[] }[]; convert: (valueEUR: number) => number; total: number; currency: Currency; rentalPeriodDays: number; company: Company }) {
  const allLines = sections.flatMap((section) => section.items);
  const beforeDiscountEUR = round2(allLines.reduce((sum, line) => sum + Math.max(line.rawPrice, line.price), 0));
  const discountEUR = round2(Math.max(0, beforeDiscountEUR - total));
  const hasDiscount = discountEUR > 0.004;
  return (
    <div className="invoice-doc">
      <header className="estimate-head">
        <div>
          <div className="estimate-brand">SEVER / TECHNICAL PRODUCTION</div>
          <div className="estimate-title">{documentTitle}</div>
          <div className="estimate-meta"><strong>{formattedDate}</strong><span>{place.trim() || "—"}</span></div>
        </div>
        <div className="estimate-logo">{company.logoDataUrl ? <img src={company.logoDataUrl} alt="SEVER" /> : <BrandLogo size={100} color="#fff" />}</div>
      </header>
      <table className={`estimate-table ${hasDiscount ? "estimate-table--discount" : ""}`}>
        <thead><tr>
          <th>{labels.equipment}</th><th className="num">{labels.count}</th>
          {hasDiscount ? <><th className="num">{labels.before}</th><th className="num">{labels.discount}</th><th className="num">{labels.final}</th></> : <th className="num">{labels.price}</th>}
          <th>{labels.comment}</th>
        </tr></thead>
        <tbody>{sections.map((sec) => <SectionBlock key={sec.section} section={sec.section} items={sec.items} convert={convert} hasDiscount={hasDiscount} />)}</tbody>
      </table>
      <div className={`estimate-totals ${hasDiscount ? "estimate-totals--discount" : ""}`}>
        {hasDiscount && <><div><small>{labels.beforeDiscount}</small><strong>{money(convert(beforeDiscountEUR), currency)}</strong></div><div><small>{labels.discount}</small><strong>−{money(convert(discountEUR), currency)}</strong></div></>}
        <div className="estimate-final-total"><small>{labels.finalTotal}</small><strong>{money(convert(total), currency)}</strong></div>
      </div>
      {rentalPeriodDays > 1 && <div className="estimate-period">{labels.rentalPeriod(rentalPeriodDays)}</div>}
      <footer className="estimate-contacts">
        <strong>{labels.contacts}</strong>
        <div className="estimate-contacts__grid">
          <span>{labels.phone}</span><span>{company.phone}</span><span>{labels.telegram}</span><span>{company.telegram}</span>
          <span>{labels.email}</span><span>{company.email}</span><span>{labels.website}</span><span>{company.website}</span>
        </div>
      </footer>
    </div>
  );
}

function lineDiscountLabel(line: Pick<Line, "discountType" | "discountValue" | "rawPrice" | "price">, convert: (valueEUR: number) => number): string {
  if (line.discountValue <= 0) return "—";
  if (line.discountType === "percent") return `−${amount(line.discountValue)}%`;
  if (line.discountType === "fixed_rsd") return `−${amount(line.discountValue)} RSD`;
  if (line.discountType === "fixed_eur") return `−${amount(line.discountValue)} EUR`;
  const discount = Math.max(0, line.rawPrice - line.price);
  return discount > 0.004 ? `−${amount(convert(discount))}` : "—";
}

function SectionBlock({ section, items, convert, hasDiscount }: { section: string; items: Line[]; convert: (valueEUR: number) => number; hasDiscount: boolean }) {
  return (
    <>
      <tr className="inv-section"><td colSpan={hasDiscount ? 6 : 4}>{section}</td></tr>
      {items.map((line) => {
        const discount = Math.max(0, line.rawPrice - line.price);
        return <tr key={line.id} className={discount > 0.004 ? "inv-line--discounted" : undefined}>
          <td>{line.name || "—"}</td><td className="num">{line.count}</td>
          {hasDiscount ? <><td className="num inv-before">{amount(convert(line.rawPrice))}</td><td className="num">{lineDiscountLabel(line, convert)}</td><td className="num inv-final">{amount(convert(line.price))}</td></> : <td className="num inv-final">{amount(convert(line.price))}</td>}
          <td className="muted">{line.comment || "—"}</td>
        </tr>;
      })}
    </>
  );
}
