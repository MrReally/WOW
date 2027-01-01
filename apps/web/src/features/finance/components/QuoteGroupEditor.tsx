import { useState } from "react";
import type { Finance } from "@sever/contracts";
import type { QuoteGroup, QuoteGroupIssue, QuoteGroupText } from "../quotePresentation.ts";
import "./quote-groups.css";

const EMPTY: QuoteGroupText = { name: "", section: "", comment: "" };
const euro = (value: number) => `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(value)} €`;

export function QuoteGroupEditor({ lines, groups, issues, disabled = false, onAdd, onConfirm, onUndo }: {
  /** Document lines before grouping. */
  lines: Finance.EstimatePdfLineDTO[];
  groups: QuoteGroup[];
  issues: QuoteGroupIssue[];
  disabled?: boolean;
  onAdd: (lineIds: string[], text: QuoteGroupText) => string;
  onConfirm: (id: string) => void;
  onUndo: (id: string) => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [text, setText] = useState(EMPTY);
  const [error, setError] = useState("");
  const grouped = new Set(groups.flatMap(group => group.lineIds));
  const free = lines.filter(line => !grouped.has(line.id));
  const selected = free.filter(line => picked.includes(line.id));
  const sum = (items: Finance.EstimatePdfLineDTO[]) => euro(items.reduce((total, line) => total + line.priceEUR, 0));
  const add = () => {
    const problem = onAdd(selected.map(line => line.id), text);
    setError(problem);
    if (problem) return;
    setPicked([]);
    setText(EMPTY);
  };
  return <fieldset className="quote-groups" disabled={disabled}>
    <legend>Группы строк в документе</legend>
    <p>Меняется только вид нового документа. Смета проекта, цены и затраты остаются прежними.</p>
    {groups.map(group => {
      const issue = issues.find(item => item.groupId === group.id);
      const members = lines.filter(line => group.lineIds.includes(line.id));
      return <div className="quote-groups__group" key={group.id} role="group" aria-label={`Группа: ${group.name}`}>
        <strong>{group.section} · {group.name} · {sum(members)}</strong>
        <span>{members.map(line => line.name).join(", ")}</span>
        {group.comment && <span>Для клиента: {group.comment}</span>}
        {issue && <p role="alert">{issue.message}</p>}
        <div className="quote-groups__actions">
          {issue?.kind === "changed" && <button type="button" onClick={() => onConfirm(group.id)}>Подтвердить заново</button>}
          <button type="button" onClick={() => onUndo(group.id)}>Разгруппировать</button>
        </div>
      </div>;
    })}
    {free.length > 1 && <>
      <div className="quote-groups__lines">{free.map(line => <label key={line.id}>
        <input type="checkbox" aria-label={`Выбрать ${line.name}`} checked={picked.includes(line.id)} onChange={event => { const { checked } = event.target; setPicked(current => checked ? [...current, line.id] : current.filter(id => id !== line.id)); }} />
        <span>{line.section} · {line.name} · {line.count} · {euro(line.priceEUR)}</span>
      </label>)}</div>
      {selected.length > 1 && <div className="quote-groups__form">
        <p>Выбрано: {selected.length} · {sum(selected)}. Комментарии этих строк в документ не войдут.</p>
        <label>Название группы для клиента<input value={text.name} onChange={event => setText({ ...text, name: event.target.value })} /></label>
        <label>Раздел группы<input value={text.section} onChange={event => setText({ ...text, section: event.target.value })} /></label>
        <label>Комментарий группы для клиента<textarea rows={2} value={text.comment} onChange={event => setText({ ...text, comment: event.target.value })} /></label>
        {error && <p role="alert">{error}</p>}
        <div className="quote-groups__actions"><button type="button" disabled={!text.name.trim() || !text.section.trim()} onClick={add}>Объединить в документе</button></div>
      </div>}
    </>}
  </fieldset>;
}
