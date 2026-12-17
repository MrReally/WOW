import { useRef, useState } from "react";
import type { Plans } from "@sever/contracts";
import { useCreatePlan, usePlanFiles } from "./hooks.ts";
import { downloadPlan, portablePlan, readPlan, template } from "./planFile.ts";
import "./plan-files.css";

export function PlanFiles({ projectId, plan }: { projectId: string; plan: Plans.PlanDTO | null }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<Plans.PlanFile>();
  const [error, setError] = useState("");
  const {catalog,preview,delivery,telegram}=usePlanFiles();
  const sending = telegram && delivery.isPending;
  function deliver(document: Plans.DocumentRequest) {
    if (telegram) {
      if (!sending) delivery.mutate(document);
      return;
    }
    if (document.kind === "catalog") {
      catalog.mutate(undefined,{onSuccess:data=>downloadPlan(data,"catalog")});
    } else if (document.kind === "template") {
      downloadPlan(template,"template");
    } else if (plan) {
      downloadPlan(portablePlan(plan),"stage");
    }
  }
  const create = useCreatePlan(projectId);
  return <>
    <button type="button" className="plan-file-button" onClick={() => { if (telegram && !sending) delivery.reset(); dialog.current?.showModal(); }}>Импорт / экспорт</button>
    <dialog className="plan-files" ref={dialog} aria-label="Файлы схемы"
      onCancel={event => { if (create.isPending) event.preventDefault(); }}
      onClose={() => { setFile(undefined); preview.reset(); setError(""); }}>
      <strong>Схема · .sever.json</strong>
      <p>Импорт создаст новую текущую версию. Прежние версии сохранятся. Модели сохраняются без инвентарных номеров. Брони не меняются.</p>
      <button type="button" className="plan-file-button" disabled={sending} onClick={() => deliver({kind:"template"})}>Скачать шаблон</button>
      <button type="button" className="plan-file-button" disabled={sending || catalog.isPending}
        onClick={()=>deliver({kind:"catalog"})}>Скачать каталог для схемы</button>
      {catalog.error && <p role="alert">{catalog.error.message}</p>}
      {!!plan?.elements.length && <button type="button" className="plan-file-button" disabled={sending} onClick={() => deliver({kind:"stage",projectId,planId:plan.id})}>Экспорт схемы</button>}
      {telegram && <p aria-live="polite" role={delivery.error ? "alert" : "status"}>
        {sending ? "Отправляем документ в личный чат…" : delivery.error ?
          ("status" in delivery.error ? delivery.error.message : "Не удалось подтвердить отправку. Проверьте личный чат с ботом.") :
          delivery.data ? delivery.data.filename + " отправлен в личный чат с ботом" :
          "Файлы придут в личный чат с ботом"}
      </p>}
      <input ref={input} hidden type="file" accept=".json,application/json" onChange={async event => {
        const selected = event.target.files?.[0];
        event.target.value = "";
        if (!selected) return;
        setFile(undefined);
        setError("");
        preview.reset();
        try { const parsed=await readPlan(selected); setFile(parsed); preview.mutate(parsed); }
        catch (e) { setError(e instanceof SyntaxError ? "Некорректный JSON" : (e as Error).message); }
      }} />
      <button type="button" className="plan-file-button" disabled={create.isPending} onClick={() => input.current?.click()}>Выбрать файл</button>
      {file && <>
        <p>{file.name} · элементов {file.elements.length}</p>
        {file.elements.some(e => e?.kind === "fixture") && <p>
          Без адреса DMX · {file.elements.filter(e => e?.kind === "fixture" && !e.attrs?.dmxAddress).length}
          <br/>Без режима · {file.elements.filter(e => e?.kind === "fixture" && !e.attrs?.dmxMode && !e.attrs?.mode).length}
        </p>}
        {preview.isPending && <p>Проверяем модели и режимы…</p>}
        {preview.error && <p role="alert">{preview.error.message}</p>}
        {preview.data && <>
          <p>Сопоставлено с каталогом · {preview.data.matched}</p>
          {preview.data.errors.map((msg,i)=><p role="alert" key={i}>{msg}</p>)}
          {!!preview.data.warnings.length && <details><summary>Предупреждения · {preview.data.warnings.length}</summary>
            {preview.data.warnings.map((msg,i)=><p key={i}>{msg}</p>)}</details>}
        </>}
        <button type="button" className="plan-file-button primary" disabled={create.isPending || !preview.data || !!preview.data.errors.length}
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
