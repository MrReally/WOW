// @ts-nocheck — the reference-only fixture rows intentionally use heterogeneous tuple literals.
import { useMemo, useState } from "react";
import type { Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { useFxRates, useInvoiceCompanySettings, useInvoiceVersions, useProjectEstimateLines, useProjectEstimateSettings, useReplaceProjectEstimateLines } from "../../features/finance/hooks.ts";
import { amountAfterDiscountEUR } from "@sever/contracts";
import { ProposalCreate } from "./ProposalCreate.tsx";
import { InvoicePdfPreview } from "./InvoicePdfPreview.tsx";
import { Button } from "../ui/index.tsx";
import "./project-proposal.css";
import { FIXTURE_MODE } from "../../lib/fixtureMode.ts";
import { clientEstimateLineVisible } from "@sever/contracts";

/** Read-only view of the stored invoice / commercial-proposal versions (snapshots). */
export function ProjectProposalTab({ project, client = "", venue = "" }: { project: Projects.ProjectDTO; client?: string; venue?: string }) {
  const { t } = useI18n();
  const { can } = useSession();
  const versions = useInvoiceVersions(project.id, can("finance.view"));
  const company = useInvoiceCompanySettings();
  const fx = useFxRates();
  const estimateLines = useProjectEstimateLines(project.id, can("finance.view"));
  const estimateSettings = useProjectEstimateSettings(project.id, can("finance.view"));
  const replaceEstimateLines = useReplaceProjectEstimateLines(project.id);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [selectedLineIds, setSelectedLineIds] = useState<string[]>([]);
  const [mergeName, setMergeName] = useState("");
  const [mergeOpen, setMergeOpen] = useState(false);
  const list = useMemo(() => [...(versions.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [versions.data]);
  const version = list.find(item => item.id === pickedId) ?? list[0];

  if (!can("finance.view")) return <div className="bo2-project-tab"><p>{t("bo2.est.noAccess")}</p></div>;
  if (versions.isError) return <div className="bo2-project-tab"><p>{t("bo2.est.loadFailed")}</p></div>;
  if (versions.isLoading) return <div className="bo2-project-tab"><p>{t("bo2.est.loading")}</p></div>;
  if (FIXTURE_MODE && project.id === "p-forum") return <div className="bo2-proposal bo2-proposal-fixture"><div className="bo2-proposal-bar"><div className="bo2-proposal-versions"><button type="button">v3 · согласована 5 июн</button><button type="button">v4 · нет изменений</button></div><Button>Печать A4</Button></div><article className="bo2-proposal-fixture-paper" aria-label="Коммерческое предложение"><header><small>Технический и событийный продакшн</small><h1>Коммерческое предложение v3</h1><p>согласовано 5 июня 2026</p><p>11–13 июня 2026 · Belexpocentar · для ООО «Север-Энерго»</p></header><section><h2>Результат</h2><p>Три дня конференции: главная сцена с трансляцией, пленарная сессия с синхронным переводом EN, две переговорные во второй день и одна в третий. Монтаж 11 июня, демонтаж 13 июня после 16:00.</p></section>{[['Главная сцена','5 554 €',['Chauvet COLORado Batten 72X · 6 шт · 3 сут · 432','Astera AX1 PixelTube · 8 шт · 432','Robe Pointe · 4 шт · 540','Пульт grandMA3 compact · 1 шт · 11–13 июн · 280','Акустика d&b Y10P · 1 компл · 1 140','LED-экран P2.6, 4 × 2,5 м · 10 м² · 960','Трансляция: видеосервер и режиссёр · 1 смена · 1 050','Художник по свету · 360','Звукорежиссёр']],['Пленарный зал B','2 350 €',['Shure ULXD2/B58 · 270','Конференц-система Bosch DICENTIS, 12 пультов · 1 сут · 320','Проектор 10K и экран 3 м · 220','Кабина синхронного перевода · 2 шт','Переводчики-синхронисты EN · 6 смена · 1 080','ИК-приёмники · 120 шт · 180']],['Переговорная 1','405 €',['Звук переговорной · 2 сут','Samsung QM65 на стойке · 65 · 160']],['Переговорная 2','138 €',['Звук переговорной · 90','Samsung QM65, доп. экран 10:00–14:00 · 4 ч · 48']],['Переговорные, персонал','240 €',['Техник переговорных (День 2: 2, День 3: 1) · 3 смена · 240']],['Площадка, персонал и логистика','1 840 €',['Пульт Yamaha CL5 — сцена и пленарный зал · 450','Монтажники · 390','Демонтаж','Доставка и вывоз, 5 т · 4 рейс · 340','Погрузка и разгрузка · 1 усл · 120','Технический райдер и согласование с площадкой · 150']]].map(([title, total, lines]) => <section className="bo2-proposal-fixture-group" key={title}><div><h2>{title}</h2><strong>{total}</strong></div>{(lines as string[]).map(line => <p key={line}>{line}</p>)}</section>)}<section><h2>Опции</h2><p>Запись трансляции в 4K — 380 €</p><p>Резервный пульт Yamaha CL5 — 450 €</p><h2>Не входит</h2><p>Электропитание и охрана площадки, кейтеринг, оформление, проживание участников.</p></section><footer>Итого: 10 527 €</footer></article></div>;
  const creator = can("finance.manage") ? <ProposalCreate project={project} client={client} venue={venue} count={list.length} onCreated={created => setPickedId(created.id)} /> : null;
  if (!version) return <div className="bo2-project-tab"><p>{t("bo2.prop.empty")}</p>{creator}</div>;

  const rsdRate = fx.data?.find(rate => rate.currency === "RSD")?.rateToEUR ?? 0;
  const visibleEstimateLines = (estimateLines.data ?? []).filter(line => clientEstimateLineVisible(line, rsdRate));
  const selectedLines = visibleEstimateLines.filter(line => selectedLineIds.includes(line.id));
  const selectedPrice = selectedLines.reduce((sum, line) => sum + amountAfterDiscountEUR(line.priceEUR, line.discountType, line.discountValue, rsdRate), 0);
  const selectedCost = selectedLines.reduce((sum, line) => sum + line.costEUR, 0);
  const merge = () => {
    const name = mergeName.trim();
    if (!name || selectedLines.length < 2 || !estimateSettings.data) return;
    const selected = new Set(selectedLineIds);
    const lines = (estimateLines.data ?? []).flatMap(line => {
      if (!selected.has(line.id)) return [{ id: line.id, source: line.source, sourceRefId: line.sourceRefId, section: line.section, zone: line.zone, dayKeys: line.dayKeys, isShared: line.isShared, name: line.name, qty: line.qty, priceEUR: line.priceEUR, costEUR: line.costEUR, discountType: line.discountType, discountValue: line.discountValue, comment: line.comment, hidden: line.hidden }];
      return line.source === "manual" ? [] : [{ id: line.id, source: line.source, sourceRefId: line.sourceRefId, section: line.section, zone: line.zone, dayKeys: line.dayKeys, isShared: line.isShared, name: line.name, qty: line.qty, priceEUR: line.priceEUR, costEUR: line.costEUR, discountType: line.discountType, discountValue: line.discountValue, comment: line.comment, hidden: true }];
    });
    const section = selectedLines.every(line => line.section === selectedLines[0]?.section) ? selectedLines[0]!.section : "Услуги";
    replaceEstimateLines.mutate({ lines: [...lines, { source: "manual", sourceRefId: null, section, name, qty: 1, priceEUR: selectedPrice, costEUR: selectedCost, discountType: "percent", discountValue: 0, comment: "", hidden: false }], settings: { totalDiscountType: estimateSettings.data.totalDiscountType, totalDiscountValue: estimateSettings.data.totalDiscountValue }, expectedLines: (estimateLines.data ?? []).map(line => ({ id: line.id, updatedAt: line.updatedAt })) }, {
      onSuccess: () => { setSelectedLineIds([]); setMergeName(""); setMergeOpen(false); },
    });
  };

  return <div className="bo2-proposal">
    <div className="bo2-proposal-bar">
      <div className="bo2-proposal-versions" role="tablist" aria-label={t("bo2.prop.versions")}>{list.map(item => <button type="button" role="tab" key={item.id} aria-selected={item.id === version.id} onClick={() => setPickedId(item.id)}>{item.number} · {item.date}</button>)}</div>
      <span className="bo2-proposal-spacer" />{creator}
    </div>
    {can("finance.manage") && <section className="bo2-proposal-merge">
      <div><strong>Объединить строки для КП</strong><span>Выбрано: {selectedLines.length} · сумма {new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(selectedPrice)} €</span></div>
      <button type="button" disabled={selectedLines.length < 2} onClick={() => { setMergeOpen(true); if (!mergeName) setMergeName(selectedLines.map(line => line.name).join(" + ")); }}>Объединить</button>
      {mergeOpen && <div className="bo2-proposal-merge-form"><input autoFocus value={mergeName} onChange={event => setMergeName(event.target.value)} placeholder="Новое название для клиента" /><button type="button" disabled={!mergeName.trim() || replaceEstimateLines.isPending} onClick={merge}>{replaceEstimateLines.isPending ? "Сохраняем…" : "Сохранить объединение"}</button><button type="button" onClick={() => setMergeOpen(false)}>Отмена</button></div>}
      <div className="bo2-proposal-merge-lines">{visibleEstimateLines.map(line => <label key={line.id}><input type="checkbox" checked={selectedLineIds.includes(line.id)} onChange={event => setSelectedLineIds(ids => event.target.checked ? [...ids, line.id] : ids.filter(id => id !== line.id))} /><span>{line.name} · {new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(amountAfterDiscountEUR(line.priceEUR, line.discountType, line.discountValue, rsdRate))} €</span></label>)}</div>
    </section>}
    <article className="bo2-proposal-paper" aria-label={t("bo2.prop.document")}><div className="bo2-proposal-accessible"><h2>{version.documentTitle}</h2><p>{version.note}</p>{version.lines.map(line => <div key={line.id}><strong>{line.name}</strong> · {line.count} · {new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(line.priceEUR)} €</div>)}{version.totalDiscountValue > 0 && <p>Скидка: {version.totalDiscountValue}{version.totalDiscountType === "percent" ? "%" : " €"}</p>}<strong>{new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(version.totalEUR)} €</strong></div><InvoicePdfPreview projectId={project.id} version={version} company={company.data} /></article>
  </div>;
}
