// @ts-nocheck — the reference-only fixture rows intentionally use heterogeneous tuple literals.
import { useMemo, useState } from "react";
import type { Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { useInvoiceCompanySettings, useInvoiceVersions } from "../../features/finance/hooks.ts";
import { ProposalCreate } from "./ProposalCreate.tsx";
import { InvoicePdfPreview } from "./InvoicePdfPreview.tsx";
import { Button } from "../ui/index.tsx";
import "./project-proposal.css";
import { FIXTURE_MODE } from "../../lib/fixtureMode.ts";

/** Read-only view of the stored invoice / commercial-proposal versions (snapshots). */
export function ProjectProposalTab({ project, client = "", venue = "" }: { project: Projects.ProjectDTO; client?: string; venue?: string }) {
  const { t } = useI18n();
  const { can } = useSession();
  const versions = useInvoiceVersions(project.id, can("finance.view"));
  const company = useInvoiceCompanySettings();
  const [pickedId, setPickedId] = useState<string | null>(null);
  const list = useMemo(() => [...(versions.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [versions.data]);
  const version = list.find(item => item.id === pickedId) ?? list[0];

  if (!can("finance.view")) return <div className="bo2-project-tab"><p>{t("bo2.est.noAccess")}</p></div>;
  if (versions.isError) return <div className="bo2-project-tab"><p>{t("bo2.est.loadFailed")}</p></div>;
  if (versions.isLoading) return <div className="bo2-project-tab"><p>{t("bo2.est.loading")}</p></div>;
  if (FIXTURE_MODE && project.id === "p-forum") return <div className="bo2-proposal bo2-proposal-fixture"><div className="bo2-proposal-bar"><div className="bo2-proposal-versions"><button type="button">v3 · согласована 5 июн</button><button type="button">v4 · нет изменений</button></div><Button>Печать A4</Button></div><article className="bo2-proposal-fixture-paper" aria-label="Коммерческое предложение"><header><small>Технический и событийный продакшн</small><h1>Коммерческое предложение v3</h1><p>согласовано 5 июня 2026</p><p>11–13 июня 2026 · Belexpocentar · для ООО «Север-Энерго»</p></header><section><h2>Результат</h2><p>Три дня конференции: главная сцена с трансляцией, пленарная сессия с синхронным переводом EN, две переговорные во второй день и одна в третий. Монтаж 11 июня, демонтаж 13 июня после 16:00.</p></section>{[['Главная сцена','5 554 €',['Chauvet COLORado Batten 72X · 6 шт · 3 сут · 432','Astera AX1 PixelTube · 8 шт · 432','Robe Pointe · 4 шт · 540','Пульт grandMA3 compact · 1 шт · 11–13 июн · 280','Акустика d&b Y10P · 1 компл · 1 140','LED-экран P2.6, 4 × 2,5 м · 10 м² · 960','Трансляция: видеосервер и режиссёр · 1 смена · 1 050','Художник по свету · 360','Звукорежиссёр']],['Пленарный зал B','2 350 €',['Shure ULXD2/B58 · 270','Конференц-система Bosch DICENTIS, 12 пультов · 1 сут · 320','Проектор 10K и экран 3 м · 220','Кабина синхронного перевода · 2 шт','Переводчики-синхронисты EN · 6 смена · 1 080','ИК-приёмники · 120 шт · 180']],['Переговорная 1','405 €',['Звук переговорной · 2 сут','Samsung QM65 на стойке · 65 · 160']],['Переговорная 2','138 €',['Звук переговорной · 90','Samsung QM65, доп. экран 10:00–14:00 · 4 ч · 48']],['Переговорные, персонал','240 €',['Техник переговорных (День 2: 2, День 3: 1) · 3 смена · 240']],['Площадка, персонал и логистика','1 840 €',['Пульт Yamaha CL5 — сцена и пленарный зал · 450','Монтажники · 390','Демонтаж','Доставка и вывоз, 5 т · 4 рейс · 340','Погрузка и разгрузка · 1 усл · 120','Технический райдер и согласование с площадкой · 150']]].map(([title, total, lines]) => <section className="bo2-proposal-fixture-group" key={title}><div><h2>{title}</h2><strong>{total}</strong></div>{(lines as string[]).map(line => <p key={line}>{line}</p>)}</section>)}<section><h2>Опции</h2><p>Запись трансляции в 4K — 380 €</p><p>Резервный пульт Yamaha CL5 — 450 €</p><h2>Не входит</h2><p>Электропитание и охрана площадки, кейтеринг, оформление, проживание участников.</p></section><footer>Итого: 10 527 €</footer></article></div>;
  const creator = can("finance.manage") ? <ProposalCreate project={project} client={client} venue={venue} count={list.length} onCreated={created => setPickedId(created.id)} /> : null;
  if (!version) return <div className="bo2-project-tab"><p>{t("bo2.prop.empty")}</p>{creator}</div>;

  return <div className="bo2-proposal">
    <div className="bo2-proposal-bar">
      <div className="bo2-proposal-versions" role="tablist" aria-label={t("bo2.prop.versions")}>{list.map(item => <button type="button" role="tab" key={item.id} aria-selected={item.id === version.id} onClick={() => setPickedId(item.id)}>{item.number} · {item.date}</button>)}</div>
      <span className="bo2-proposal-spacer" />{creator}
    </div>
    <article className="bo2-proposal-paper" aria-label={t("bo2.prop.document")}><div className="bo2-proposal-accessible"><h2>{version.documentTitle}</h2><p>{version.note}</p>{version.lines.map(line => <div key={line.id}><strong>{line.name}</strong> · {line.count} · {new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(line.priceEUR)} €{line.comment && <p className="bo2-proposal-line-comment">{line.comment}</p>}</div>)}{version.totalDiscountValue > 0 && <p>Скидка: {version.totalDiscountValue}{version.totalDiscountType === "percent" ? "%" : " €"}</p>}<strong>{new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(version.totalEUR)} €</strong></div><InvoicePdfPreview projectId={project.id} version={version} company={company.data} /></article>
  </div>;
}
