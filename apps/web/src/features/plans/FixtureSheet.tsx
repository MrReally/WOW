import { useEffect, useRef, useState } from "react";
import type { Equipment, Plans } from "@sever/contracts";
import { useMountFixture } from "./hooks.ts";
import { resolveModel, universe } from "./drawing.tsx";

export function FixtureSheet({ plan, devices, models, initial, close, focus }: {
  plan: Plans.PlanDTO; devices: Plans.PlanElementDTO[]; models: Equipment.EquipmentModelDTO[];
  initial: string; close: () => void; focus: (id: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [id, setId] = useState(initial);
  const [filter, setFilter] = useState("");
  const mutation = useMountFixture(plan.projectId);
  useEffect(() => { ref.current?.showModal(); }, []);
  const e = devices.find(item => item.id === id);
  const model = e && resolveModel(e, models);
  const title = model?.name ?? String(e?.attrs?.modelName || e?.label || "Прибор");
  const mode = e?.attrs?.dmxMode || e?.attrs?.mode;
  const channels = e?.attrs?.dmxChannels;
  const address = e?.attrs?.dmxAddress;
  const number = (item: Plans.PlanElementDTO) => String(item.attrs?.fixtureId ?? devices.indexOf(item)+1);
  const select = (item: Plans.PlanElementDTO) => { setId(item.id); focus(item.id); mutation.reset(); };
  return <dialog className="fixture-sheet" ref={ref} onClose={close} aria-label="Монтаж приборов"
    onClick={event => { if (event.target === ref.current) ref.current.close(); }}>
    <section>
      <header>
        {e ? <button onClick={() => setId("")}>‹ Все приборы</button> : <strong>Приборы · {devices.length}</strong>}
        <button aria-label="Закрыть карточку" onClick={() => ref.current?.close()}>✕</button>
      </header>
      {e ? <>
        <div className="fixture-title">
          {model?.imageUrl && <img key={model.imageUrl} src={model.imageUrl} alt={title} onError={event => { event.currentTarget.hidden = true; }}/>}
          <div><small>№ {number(e)}{e.label && title !== e.label ? " · " + e.label : ""}</small>
            <h3>{title}</h3>
            {model && <small>{model.manufacturer}{!e.modelId && " · по названию"}</small>}
          </div>
        </div>
        {e.kind === "fixture" && <div className="fixture-data">
          <div>Universe<b>{universe(e) || "—"}</b></div>
          <div>Адрес<b>{address ? String(address).padStart(3,"0") : "—"}</b></div>
          <div>Режим<b>{mode ? String(mode) : "—"}</b>{e.attrs?.dmxUnverified === true && <small>Не проверен по каталогу</small>}{channels && <small>{channels} каналов</small>}</div>
        </div>}
        {e.attrs?.note && <p>{String(e.attrs.note)}</p>}
        {plan.canMount ? <button className="fixture-action" aria-pressed={!!e.mounted} disabled={mutation.isPending}
          onClick={() => mutation.mutate({ elementId: e.id, mounted: !e.mounted })}>
          {mutation.isPending ? "Сохранение…" : e.mounted ? "✓ Смонтирован · отменить" : "Отметить монтаж"}
        </button> : <small>{e.mounted ? "✓ Смонтирован" : "Не смонтирован"}</small>}
        {mutation.isError && <p role="alert">Не удалось сохранить отметку. Обновите схему.</p>}
      </> : <>
        <input type="search" placeholder="Название, номер или U1" aria-label="Поиск прибора" value={filter} onChange={event => setFilter(event.target.value)}/>
        <div className="fixture-list">
          {devices.filter(item => (number(item)+" "+item.label+" U"+universe(item)).toLowerCase().includes(filter.trim().toLowerCase())).map(item =>
            <button key={item.id} onClick={() => select(item)}>
              <span>{item.mounted ? "✓ " : ""}№ {number(item)} · {item.label || "Прибор"}</span>
              <small>{universe(item) ? "U"+universe(item) : ""} {item.attrs?.dmxAddress ?? ""} ›</small>
            </button>)}
        </div>
      </>}
    </section>
  </dialog>;
}
