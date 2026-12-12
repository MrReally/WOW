import { useMemo, useState } from "react";
import type { Finance, Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { useSession } from "../../app/session.ts";
import { useProjectEstimateLines, useUpdateEstimateLineSchedule } from "../../features/finance/hooks.ts";
import { useTimings } from "../../features/projects/hooks.ts";
import { dayList, effectiveDays } from "../hooks/estimateMath.ts";
import { Button, Segmented } from "../ui/index.tsx";
import { FIXTURE_MODE } from "../../lib/fixtureMode.ts";
import "./project-days-zones.css";

const WHOLE = "";
const shortDate = (day: string) => `${day.slice(8)}.${day.slice(5, 7)}`;
const timeOf = (iso: string) => new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Belgrade" }).format(new Date(iso));
const dayOf = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Belgrade" }).format(new Date(iso));

export function ProjectDaysZonesTab({ project }: { project: Projects.ProjectDTO }) {
  const { t } = useI18n();
  const { can } = useSession();
  const canManage = can("finance.manage");
  const lines = useProjectEstimateLines(project.id, can("finance.view"));
  const timings = useTimings(project.id);
  const patch = useUpdateEstimateLineSchedule(project.id);
  const days = useMemo(() => dayList(project.startsAt, project.endsAt), [project.startsAt, project.endsAt]);
  const [dayFilter, setDayFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [selected, setSelected] = useState<{ zone: string; day: string } | null>(null);

  const all = (lines.data ?? []).filter(line => !line.hidden);
  const categories = [...new Set(all.map(line => line.section))];
  const filtered = all.filter(line => categoryFilter === "all" || line.section === categoryFilter);
  const shared = filtered.filter(line => line.isShared);
  const regular = filtered.filter(line => !line.isShared);
  const zones = [...new Set(regular.map(line => line.zone ?? WHOLE))].sort((a, b) => a === WHOLE ? 1 : b === WHOLE ? -1 : a.localeCompare(b, "ru"));
  const shownDays = dayFilter === "all" ? days : days.filter(day => day === dayFilter);
  const cellLines = (zone: string, day: string) => regular.filter(line => (line.zone ?? WHOLE) === zone && effectiveDays(line.dayKeys, days).includes(day));
  const zoneLabel = (zone: string) => zone === WHOLE ? t("bo2.dz.noZone") : zone;
  const chainDay = dayFilter === "all" ? days[0] : dayFilter;
  const chain = (timings.data ?? []).filter(item => chainDay && dayOf(item.startsAt) === chainDay).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const panelLines = selected ? cellLines(selected.zone, selected.day) : [];
  const knownZones = zones.filter(Boolean);

  const save = (line: Finance.ProjectEstimateLineDTO, input: { zone?: string | null; dayKeys?: string[] | null; isShared?: boolean }) => patch.mutate({ lineId: line.id, ...input });
  const toggleDay = (line: Finance.ProjectEstimateLineDTO, day: string) => {
    const current = effectiveDays(line.dayKeys, days);
    const next = current.includes(day) ? current.filter(item => item !== day) : [...current, day].sort();
    if (next.length > 0) save(line, { dayKeys: next.length === days.length ? null : next });
  };
  const copyTo = (target: string) => panelLines.forEach(line => { const current = effectiveDays(line.dayKeys, days); if (!current.includes(target)) save(line, { dayKeys: [...current, target].sort() }); });

  if (!can("finance.view")) return <div className="bo2-project-tab"><p>{t("bo2.est.noAccess")}</p></div>;
  if (lines.isError) return <div className="bo2-project-tab"><p>{t("bo2.est.loadFailed")}</p></div>;
  if (lines.isLoading) return <div className="bo2-project-tab"><p>{t("bo2.est.loading")}</p></div>;
  if (FIXTURE_MODE && project.id === "p-forum") return <div className="bo2-dz bo2-dz-fixture"><div className="bo2-dz-main"><section><h2>Цепочка на 11 июн</h2><div className="bo2-dz-chain"><article><strong>Разгрузка</strong><span>07:00–09:00 · не подтверждено</span></article><article><strong>Монтаж</strong><span>09:00–15:00</span></article><article><strong>Проверка</strong><span>16:00–17:00 · чек-лист не начат</span></article><article><strong>Репетиция</strong><span>18:00–20:00</span></article></div></section><div className="bo2-dz-filters"><h2>Дни × зоны</h2><Segmented label="Дни" value="all" onChange={() => {}} options={[{value:"all",label:"Все дни"},{value:"d1",label:"День 1"},{value:"d2",label:"День 2"},{value:"d3",label:"День 3"}]} /><Segmented label="Категория" value="all" onChange={() => {}} options={[{value:"all",label:"Все"},{value:"light",label:"Свет"},{value:"sound",label:"Звук"},{value:"video",label:"Видео"},{value:"translation",label:"Перевод"}]} /></div><div className="bo2-dz-fixture-grid"><strong>ЗОНА</strong><strong>ДЕНЬ 1 · ЧТ 11 ИЮН</strong><strong>ДЕНЬ 2 · ПТ 12 ИЮН</strong><strong>ДЕНЬ 3 · СБ 13 ИЮН</strong><span>Главная сцена</span><span>09–15 Монтаж сцены<br/>Свет: Batten ×6, PixelTube ×8, Pointe ×4<br/>18–20 Репетиция, трансляция</span><span>10–16 Закрытие форума, трансляция</span><span>16–23:30 Демонтаж</span><span>Пленарный зал B</span><span>15–19 Монтаж зала<br/>Пульт CL5 — общий</span><span>10–18 Пленарная сессия<br/>10–17 Синхрон EN, 2 кабины</span><span>16–20 Демонтаж</span><span>Переговорная 1</span><span>Не используется</span><span>10–17 Сессии, звук комплект<br/>10–17 Экран QM65</span><span>10–15 Сессии, звук комплект</span></div></div><aside className="bo2-dz-panel"><h3>ПЕРЕГОВОРНАЯ 1 · ДЕНЬ 2</h3><p>Сессии, звук комплект · Сергей Лукин · 10–17</p><p>Экран QM65 · Синхрон EN, 1 кабина</p><p>Синхрон-Сервис</p><strong>РЕСУРСЫ ЯЧЕЙКИ</strong><p>Звук переговорной × 1 · на дни 2–3</p><p>Samsung QM65 на стойке × 1 · только этот день</p><Button>Копировать набор в День 3</Button></aside></div>;

  return <div className="bo2-dz">
    <div className="bo2-dz-main">
      {chain.length > 0 && <section><h2>{t("bo2.dz.chain")} {chainDay ? shortDate(chainDay) : ""}</h2>
        <div className="bo2-dz-chain">{chain.map(item => <article key={item.id} title={item.title}><strong>{item.title}</strong><span>{timeOf(item.startsAt)}–{timeOf(item.endsAt)}</span></article>)}</div></section>}
      <div className="bo2-dz-filters"><h2>{t("bo2.dz.title")}</h2>
        <Segmented label={t("bo2.dz.allDays")} value={dayFilter} onChange={setDayFilter} options={[{ value: "all", label: t("bo2.dz.allDays") }, ...days.map((day, index) => ({ value: day, label: `${t("bo2.dz.day")} ${index + 1}` }))]} />
        <Segmented label={t("bo2.est.col.category")} value={categoryFilter} onChange={setCategoryFilter} options={[{ value: "all", label: t("bo2.dz.all") }, ...categories.map(category => ({ value: category, label: category }))]} />
      </div>
      {all.length === 0 ? <p className="bo2-dz-empty">{t("bo2.dz.empty")}</p> : <>
        {shared.length > 0 && <div className="bo2-dz-shared"><span>{t("bo2.dz.shared")}</span>{shared.map(line => <div key={line.id}><strong>{line.name} × {line.qty}</strong> <em>{line.dayKeys?.length ? line.dayKeys.map(shortDate).join(", ") : t("bo2.est.allDays")}</em></div>)}</div>}
        <div className="bo2-dz-grid" style={{ gridTemplateColumns: `140px repeat(${Math.max(1, shownDays.length)}, minmax(150px, 1fr))` }}>
          <span />{shownDays.map(day => <span key={day} className="bo2-dz-head">{`${t("bo2.dz.day")} ${days.indexOf(day) + 1} · ${shortDate(day)}`}</span>)}
          {zones.map(zone => [<strong key={`z-${zone}`} className="bo2-dz-zone">{zoneLabel(zone)}</strong>,
            ...shownDays.map(day => {
              const items = cellLines(zone, day);
              const active = selected?.zone === zone && selected.day === day;
              return <button type="button" key={`${zone}-${day}`} className={`bo2-dz-cell${active ? " is-active" : ""}`} aria-pressed={active} onClick={() => setSelected({ zone, day })}>
                {items.length === 0 ? <span className="bo2-dz-unused">{t("bo2.dz.unused")}</span> : items.slice(0, 5).map(line => <span key={line.id}><i />{line.name}{line.qty > 1 ? ` ×${line.qty}` : ""}</span>)}
                {items.length > 5 && <span className="bo2-dz-unused">+{items.length - 5}</span>}
              </button>;
            })])}
        </div></>}
    </div>
    <aside className="bo2-dz-panel">{selected ? <>
      <h3>{zoneLabel(selected.zone)} · {t("bo2.dz.day")} {days.indexOf(selected.day) + 1}</h3>
      {panelLines.length === 0 ? <p className="bo2-dz-unused">{t("bo2.dz.unused")}</p> : panelLines.map(line => <div key={line.id} className="bo2-dz-line">
        <div><strong>{line.name}</strong><span>{line.section} · ×{line.qty}</span></div>
        {canManage && <div className="bo2-dz-edit">
          <input list="bo2-dz-zones" aria-label={t("bo2.dz.setZone")} placeholder={t("bo2.dz.noZone")} defaultValue={line.zone ?? ""} key={`${line.id}-${line.zone}`} onBlur={event => { const next = event.target.value.trim() || null; if (next !== (line.zone ?? null)) save(line, { zone: next }); }} />
          <div className="bo2-dz-days">{days.map((day, index) => <button type="button" key={day} aria-pressed={effectiveDays(line.dayKeys, days).includes(day)} title={shortDate(day)} onClick={() => toggleDay(line, day)}>{index + 1}</button>)}</div>
          <label><input type="checkbox" checked={line.isShared ?? false} onChange={event => save(line, { isShared: event.target.checked })} /> {t("bo2.dz.makeShared")}</label>
        </div>}
      </div>)}
      <datalist id="bo2-dz-zones">{knownZones.map(zone => <option key={zone} value={zone} />)}</datalist>
      {canManage && panelLines.length > 0 && <div className="bo2-dz-copy">{days.filter(day => day !== selected.day && panelLines.some(line => !effectiveDays(line.dayKeys, days).includes(day))).map(day => <Button small key={day} disabled={patch.isPending} onClick={() => copyTo(day)}>{`${t("bo2.dz.copyDay")} ${days.indexOf(day) + 1}`}</Button>)}</div>}
      {patch.isError && <p className="bo2-dz-error" role="alert">{t("bo2.dz.failed")}</p>}
    </> : <p className="bo2-dz-unused">{t("bo2.dz.cell")}</p>}</aside>
  </div>;
}
