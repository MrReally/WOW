import { useEffect, useState } from "react";
import type { Finance } from "@sever/contracts";
import { authenticatedFetch } from "../../lib/api.ts";

const defaultCompany: Finance.EstimatePdfRequestDTO["company"] = { name: "SEVER", requisites: "", phone: "", email: "", telegram: "", website: "", logoDataUrl: null };

export function invoicePdfRequest(version: Finance.InvoiceVersionDTO, company?: Finance.InvoiceCompanySettingsDTO | null): Finance.EstimatePdfRequestDTO {
  const rate = version.currency === "EUR" ? 1 : version.rateToEUR ?? null;
  const subtotal = version.lines.reduce((total, line) => total + line.priceEUR, 0);
  return {
    number: version.number, documentTitle: version.documentTitle, date: version.date, place: version.place, clientName: version.clientName,
    company: version.company ?? company ?? defaultCompany, lang: version.lang, currency: version.currency, rateToEUR: rate, note: version.note,
    lines: version.lines, totalDiscountEUR: Math.max(0, Math.round((subtotal - version.totalEUR) * 100) / 100), rentalPeriodDays: version.rentalPeriodDays,
    templateId: version.templateId, templateVersion: version.templateVersion,
  };
}

export function InvoicePdfPreview({ projectId, version, company }: { projectId: string; version: Finance.InvoiceVersionDTO; company?: Finance.InvoiceCompanySettingsDTO | null }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setUrl(null);
    setError(false);
    void authenticatedFetch(`/api/projects/${projectId}/invoice/pdf`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(invoicePdfRequest(version, company)),
    }).then(response => response.blob()).then(blob => {
      if (cancelled) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    }).catch(() => { if (!cancelled) setError(true); });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [company, projectId, version]);

  if (error) return <p className="bo2-pdf-preview-error">Не удалось сформировать PDF.</p>;
  if (!url) return <p className="bo2-pdf-preview-loading">Формируем PDF…</p>;
  return <iframe className="bo2-pdf-preview-frame" title={`PDF ${version.number}`} src={url} />;
}
