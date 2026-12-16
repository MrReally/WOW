import { useRef, useState } from "react";
import type { Plans } from "@sever/contracts";
import { useCreatePlan } from "./hooks.ts";
import { downloadPlan, portablePlan, readPlan, template } from "./planFile.ts";
import "./plan-files.css";

export function PlanFiles({ projectId, plan }: { projectId: string; plan: Plans.PlanDTO | null }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<Plans.PlanFile>();
  const [error, setError] = useState("");
  const create = useCreatePlan(projectId);
  return <>
    <button type="button" className="plan-file-button" onClick={() => dialog.current?.showModal()}>Импорт / экспорт</button>
    <dialog className="plan-files" ref={dialog} aria-label="Файлы схемы"
      onCancel={event => { if (create.isPending) event.preventDefault(); }}
      onClose={() => { setFile(undefined); setError(""); }}>
      <strong>Схема · .sever.json</strong>
      <p>Импорт создаст новую текущую версию. Прежние версии сохранятся. Привязки к складу не переносятся.</p>
      <button type="button" className="plan-file-button" onClick={() => downloadPlan(template, "template")}>Скачать шаблон</button>
      {!!plan?.elements.length && <button type="button" className="plan-file-button" onClick={() => downloadPlan(portablePlan(plan), "stage")}>Экспорт схемы</button>}
      <input ref={input} hidden type="file" accept=".json,application/json" onChange={async event => {
        const selected = event.target.files?.[0];
        event.target.value = "";
        if (!selected) return;
        setFile(undefined);
        setError("");
        try { setFile(await readPlan(selected)); }
        catch (e) { setError(e instanceof SyntaxError ? "Некорректный JSON" : (e as Error).message); }
      }} />
      <button type="button" className="plan-file-button" disabled={create.isPending} onClick={() => input.current?.click()}>Выбрать файл</button>
      {file && <>
        <p>{file.name} · элементов {file.elements.length}</p>
        {file.elements.some(e => e?.kind === "fixture") && <p>
          Без адреса DMX · {file.elements.filter(e => e?.kind === "fixture" && !e.attrs?.dmxAddress).length}
          <br/>Без режима · {file.elements.filter(e => e?.kind === "fixture" && !e.attrs?.dmxMode && !e.attrs?.mode).length}
        </p>}
        <button type="button" className="plan-file-button primary" disabled={create.isPending}
          onClick={() => create.mutate({ file }, {
            onSuccess: () => dialog.current?.close(),
            onError: e => setError(e.message),
          })}>{create.isPending ? "Импорт…" : "Импортировать как новую версию"}</button>
      </>}
      {error && <p role="alert">{error}</p>}
      <button type="button" className="plan-file-button" disabled={create.isPending} onClick={() => dialog.current?.close()}>Закрыть</button>
    </dialog>
  </>;
}
