import { useState } from "react";
import type { Projects } from "@sever/contracts";
import { useSession } from "../../app/session.ts";
import { ConfiguredDateTimeInput } from "../../app/ConfiguredDateTimeInput.tsx";
import { TimingTimeline } from "../../features/projects/components/TimingTimeline.tsx";
import { TimingReminderPicker } from "../../features/projects/components/TimingReminderPicker.tsx";
import { useAddTiming, useAssignments, useCreateProjectReminder, useDeleteProjectReminder, useDeleteTiming, usePeople, useProjectReminders, useProjectRoles, useSetTimingAssignees, useSetTimingRoles, useTimings, useUpdateTiming } from "../../features/projects/hooks.ts";
import { dateTime } from "../../lib/labels.ts";
import { isoFromLocal, toLocalInput } from "../../lib/datetime.ts";
import { personName } from "../../lib/people.ts";
import { FIXTURE_MODE } from "../../lib/fixtureMode.ts";
import { Button } from "../ui/index.tsx";
import "./project-timing.css";

const REMINDER_OPTIONS = [
  { label: "В момент события", minutes: 0 }, { label: "За 5 минут", minutes: 5 }, { label: "За 15 минут", minutes: 15 },
  { label: "За 30 минут", minutes: 30 }, { label: "За 1 час", minutes: 60 }, { label: "За 2 часа", minutes: 120 }, { label: "За 1 день", minutes: 1440 },
];

/** Event range is valid when both ends are set and the end is strictly later. */
export const validTimingRange = (start: string, end: string) => !!start && !!end && end > start;

export function ProjectTimingTab({ project }: { project: Projects.ProjectDTO }) {
  const { can } = useSession();
  const canTiming = can("projects.timing.manage");
  const timings = useTimings(project.id);
  const assignments = useAssignments(project.id);
  const roles = useProjectRoles(project.id);
  const people = usePeople(can("people.view"));
  const reminders = useProjectReminders(project.id, canTiming);
  const add = useAddTiming();
  const update = useUpdateTiming();
  const remove = useDeleteTiming();
  const setAssignees = useSetTimingAssignees();
  const setRoles = useSetTimingRoles();
  const createReminder = useCreateProjectReminder(project.id);
  const deleteReminder = useDeleteProjectReminder(project.id);
  const [editingId, setEditingId] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const [editStart, setEditStart] = useState("");
  const [editEnd, setEditEnd] = useState("");
  const [title, setTitle] = useState("");
  const [start, setStart] = useState<string | null>(null);
  const [end, setEnd] = useState<string | null>(null);
  const userName = (id: string) => personName((people.data ?? []).find(user => user.id === id), "—");
  const list = timings.data ?? [];
  const newStart = start ?? toLocalInput(project.startsAt);
  const newEnd = end ?? toLocalInput(project.endsAt);
  const busy = createReminder.isPending || deleteReminder.isPending;

  const setOffsets = async (timing: Projects.TimingDTO, offsets: number[]) => {
    const existing = (reminders.data ?? []).filter(item => item.timingId === timing.id && !item.sentAt);
    await Promise.all(existing.map(item => deleteReminder.mutateAsync(item.id)));
    await Promise.all([...new Set(offsets)].map(offsetMinutes => createReminder.mutateAsync({ timingId: timing.id, offsetMinutes, recipientMode: "selected", userIds: timing.assigneeIds, title: timing.title, note: `${dateTime(timing.startsAt)} – ${dateTime(timing.endsAt)}` })));
  };

  if (timings.isLoading) return <div className="bo2-project-tab"><p>Загрузка…</p></div>;
  if (timings.isError) return <div className="bo2-project-tab"><p>Не удалось загрузить тайминг</p></div>;
  if (FIXTURE_MODE && project.id === "p-forum") return <div className="bo2-project-tab bo2-timing bo2-timing-fixture">
    <h2>Тайминг проекта</h2>
    <div className="bo2-timing-fixture-days"><span>День 1 · 11 июн</span><span>День 2 · 12 июн</span><span>День 3 · 13 июн</span></div>
    <div className="bo2-timing-fixture-table">{[['07:00–09:00','Разгрузка · въезд №3','Иван Котов · водитель','Монтажники × 6 · бригада'],['09:00–15:00','Монтаж Зала B и сцены','Илья Гордеев · тех. директор','Сергей Лукин · техник'],['16:00–17:00','Проверка','Илья Гордеев · тех. директор',''],['18:00–20:00','Репетиция','Анна Ремизова · продюсер','Звукорежиссёр · роль без человека']].map(([time, title, person, role]) => <div className="bo2-timing-fixture-row" key={title}><strong>{time}</strong><div><b>{title}</b><span>{person}</span>{role && <span>{role}</span>}</div><button type="button">Пинг</button></div>)}</div>
    <Button variant="primary">+ Событие</Button>
  </div>;
  return <div className="bo2-project-tab bo2-timing">
    <h2>Тайминг</h2>
    {list.length === 0 ? <p>{canTiming ? "Событий нет" : "Вас пока нет ни в одном событии"}</p> : <div className="bo2-timing-chart"><TimingTimeline timings={list} userName={userName} /></div>}
    {canTiming && list.map(timing => {
      const onProject = (assignments.data ?? []).filter(item => item.status === "added" || item.status === "accepted").map(item => item.userId);
      const peopleOptions = [...new Set(onProject)].filter(id => !timing.assigneeIds.includes(id));
      const roleOptions = (roles.data ?? []).filter(role => !timing.roleIds.includes(role.id));
      const roleRecipients = (assignments.data ?? []).filter(item => timing.roleIds.includes(item.roleId ?? "") && (item.status === "added" || item.status === "accepted")).map(item => item.userId);
      const recipients = new Set([...timing.assigneeIds, ...roleRecipients]).size;
      const offsets = (reminders.data ?? []).filter(item => item.timingId === timing.id && !item.sentAt).map(item => item.offsetMinutes);
      return <article key={timing.id} className="bo2-timing-row">
        {editingId === timing.id ? <div className="bo2-timing-edit">
          <input aria-label="Название события" value={editTitle} onChange={event => setEditTitle(event.target.value)} />
          <ConfiguredDateTimeInput value={editStart} onChange={setEditStart} />
          <ConfiguredDateTimeInput value={editEnd} onChange={setEditEnd} />
          <Button variant="primary" disabled={!editTitle.trim() || !validTimingRange(editStart, editEnd) || update.isPending} onClick={() => update.mutate({ id: timing.id, input: { title: editTitle.trim(), startsAt: isoFromLocal(editStart), endsAt: isoFromLocal(editEnd) } }, { onSuccess: () => setEditingId("") })}>Сохранить</Button>
          <Button variant="ghost" onClick={() => setEditingId("")}>Отмена</Button>
        </div> : <>
          <div className="bo2-timing-head"><div><strong>{timing.title}</strong><span>{dateTime(timing.startsAt)} – {dateTime(timing.endsAt)}</span></div>
            <div><Button variant="ghost" onClick={() => { setEditingId(timing.id); setEditTitle(timing.title); setEditStart(toLocalInput(timing.startsAt)); setEditEnd(toLocalInput(timing.endsAt)); }}>Изменить</Button>
              <Button variant="danger" disabled={remove.isPending} onClick={() => { if (confirm(`Удалить событие «${timing.title}»?`)) remove.mutate(timing.id); }}>Удалить</Button></div></div>
          <div className="bo2-timing-chips">
            {timing.assigneeIds.length === 0 && timing.roleIds.length === 0 && <span>Никого и ни одной роли не назначено</span>}
            {timing.roleIds.map(id => <button type="button" key={id} title="Убрать роль из события" onClick={() => setRoles.mutate({ timingId: timing.id, roleIds: timing.roleIds.filter(item => item !== id) })}>Роль: {(roles.data ?? []).find(role => role.id === id)?.title ?? id} ✕</button>)}
            {timing.assigneeIds.map(id => <button type="button" key={id} title="Убрать из события" onClick={() => setAssignees.mutate({ timingId: timing.id, userIds: timing.assigneeIds.filter(item => item !== id) })}>{userName(id)} ✕</button>)}
          </div>
          <div className="bo2-timing-pickers">
            {peopleOptions.length > 0 && <select aria-label="Добавить человека в событие" value="" onChange={event => event.target.value && setAssignees.mutate({ timingId: timing.id, userIds: [...timing.assigneeIds, event.target.value] })}><option value="">+ человек в событие</option>{peopleOptions.map(id => <option key={id} value={id}>{userName(id)}</option>)}</select>}
            {roleOptions.length > 0 && <select aria-label="Добавить роль в событие" value="" onChange={event => event.target.value && setRoles.mutate({ timingId: timing.id, roleIds: [...timing.roleIds, event.target.value] })}><option value="">+ роль в событие</option>{roleOptions.map(role => <option key={role.id} value={role.id}>{role.title}</option>)}</select>}
          </div>
          <div className="bo2-timing-remind">
            <label><input type="checkbox" checked={offsets.length > 0} disabled={recipients === 0 || busy} onChange={event => void setOffsets(timing, event.target.checked ? [60] : [])} />Пинг в Telegram</label>
            {offsets.length > 0 && <TimingReminderPicker options={REMINDER_OPTIONS} value={offsets} disabled={busy} onSave={value => setOffsets(timing, value)} />}
          </div>
        </>}
      </article>;
    })}
    {canTiming && <section className="bo2-timing-add" aria-label="Добавить событие">
      <h3>Добавить событие</h3>
      <input aria-label="Название нового события" placeholder="Доставка / монтаж / демонтаж…" value={title} onChange={event => setTitle(event.target.value)} />
      <div className="bo2-timing-dates"><ConfiguredDateTimeInput value={newStart} onChange={setStart} /><ConfiguredDateTimeInput value={newEnd} onChange={setEnd} /></div>
      {!validTimingRange(newStart, newEnd) && <p className="bo2-timing-bad">Конец должен быть позже начала</p>}
      <Button variant="primary" disabled={!title.trim() || !validTimingRange(newStart, newEnd) || add.isPending} onClick={() => add.mutate({ projectId: project.id, title: title.trim(), startsAt: isoFromLocal(newStart), endsAt: isoFromLocal(newEnd) }, { onSuccess: () => { setTitle(""); setStart(null); setEnd(null); } })}>Добавить событие</Button>
    </section>}
  </div>;
}
